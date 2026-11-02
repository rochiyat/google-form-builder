// Load test endpoint publik responden: membuka formulir (GET) dan mengirim respons (POST).
//
//   docker run --rm -i -e BASE_URL=http://host.docker.internal:8080 -e SLUG=<slug> \
//     grafana/k6:1.3.0 run - < loadtest/submit.js
//
// Env:
//   BASE_URL        alamat API (default http://localhost:8080). Uji langsung ke API, bukan lewat Caddy:
//                   Caddy menimpa X-Forwarded-For sehingga semua VU dianggap satu IP dan kena rate limit.
//   SLUG            slug formulir terbit khusus uji beban (wajib). Jangan pakai formulir sungguhan:
//                   setiap iterasi menyimpan respons. Captcha (Turnstile) harus nonaktif di target.
//   VIEW_RATE       GET formulir per detik (default 50)
//   SUBMIT_RATE     puncak submit per detik (default 20)
//   DURATION        lama fase puncak (default 2m)
//   RESPECT_LIMITS  "1" = jangan acak IP; semua request dari satu IP sehingga rate limit teruji (429).
//
// Jawaban dibuat otomatis dari skema: pertanyaan dengan validasi regex atau upload file yang wajib
// diisi tidak didukung (setup gagal dengan pesan jelas).
import http from "k6/http";
import { check, fail } from "k6";
import { Counter } from "k6/metrics";

const BASE = (__ENV.BASE_URL || "http://localhost:8080").replace(/\/$/, "");
const SLUG = __ENV.SLUG;
const VIEW_RATE = Number(__ENV.VIEW_RATE || 50);
const SUBMIT_RATE = Number(__ENV.SUBMIT_RATE || 20);
const DURATION = __ENV.DURATION || "2m";
const RESPECT_LIMITS = __ENV.RESPECT_LIMITS === "1";

const rateLimited = new Counter("rate_limited");

export const options = {
  scenarios: {
    view: {
      executor: "constant-arrival-rate",
      exec: "view",
      rate: VIEW_RATE,
      timeUnit: "1s",
      duration: DURATION,
      preAllocatedVUs: 20,
      maxVUs: 200,
    },
    submit: {
      executor: "ramping-arrival-rate",
      exec: "submit",
      startRate: 1,
      timeUnit: "1s",
      preAllocatedVUs: 20,
      maxVUs: 300,
      stages: [
        { target: SUBMIT_RATE, duration: "30s" },
        { target: SUBMIT_RATE, duration: DURATION },
        { target: 0, duration: "10s" },
      ],
    },
  },
  thresholds: {
    "http_req_failed{scenario:view}": ["rate<0.01"],
    "http_req_failed{scenario:submit}": RESPECT_LIMITS ? [] : ["rate<0.01"],
    "http_req_duration{scenario:view}": ["p(95)<300"],
    "http_req_duration{scenario:submit}": ["p(95)<800"],
  },
};

const formUrl = () => `${BASE}/api/public/forms/${encodeURIComponent(SLUG)}`;

export function setup() {
  if (!SLUG) fail("SLUG wajib diisi: slug formulir terbit khusus uji beban");
  const res = http.get(formUrl());
  if (res.status !== 200) fail(`GET formulir gagal: ${res.status} ${res.body}`);
  const form = res.json();
  if (form.captchaSiteKey) fail("Captcha aktif di target; nonaktifkan Turnstile untuk uji beban");
  // Pastikan jawaban contoh lolos validasi server sebelum beban dimulai.
  const probe = post(form, 0);
  if (probe.status !== 201) fail(`Submit contoh ditolak: ${probe.status} ${probe.body}`);
  return form;
}

export function view() {
  const res = http.get(formUrl(), { headers: headers(), tags: { name: "GET /public/forms/:slug" } });
  check(res, { "view 200": (r) => r.status === 200 });
}

export function submit(form) {
  const res = post(form, __VU * 100000 + __ITER);
  if (res.status === 429) rateLimited.add(1);
  check(res, { "submit 201": (r) => r.status === 201 || (RESPECT_LIMITS && r.status === 429) });
}

function post(form, n) {
  const body = { versionId: form.versionId, answers: answers(form), captchaToken: "" };
  if (form.settings && form.settings.collectEmail) body.email = `k6+${n}@example.test`;
  return http.post(`${formUrl()}/responses`, JSON.stringify(body), {
    headers: { "Content-Type": "application/json", ...headers() },
    tags: { name: "POST /public/forms/:slug/responses" },
  });
}

// IP acak dari ruang CGNAT (100.64.0.0/10) agar rate limit per IP tidak membatasi throughput.
// API hanya mempercayai X-Forwarded-For dari proxy tepercaya (localhost/jaringan privat).
function headers() {
  if (RESPECT_LIMITS) return {};
  const r = () => Math.floor(Math.random() * 254) + 1;
  return { "X-Forwarded-For": `100.${64 + Math.floor(Math.random() * 64)}.${r()}.${r()}` };
}

function answers(form) {
  const out = {};
  for (const section of form.schema.sections) {
    for (const it of section.items) {
      const a = answer(it);
      if (a) out[it.id] = a;
      else if (it.required) fail(`Pertanyaan wajib "${it.title}" (${it.type}) tidak bisa diisi otomatis`);
    }
  }
  return out;
}

function answer(it) {
  const v = it.validation || {};
  const opts = it.options || [];
  switch (it.type) {
    case "short_answer":
    case "paragraph":
      if (v.kind === "regex") return null;
      if (v.kind === "email") return { text: "k6@example.test" };
      if (v.kind === "url") return { text: "https://example.test" };
      if (v.kind === "number") return { text: String(v.min ?? (v.max !== undefined ? Math.min(v.max, 1) : 1)) };
      if (v.kind === "length") return { text: "k".repeat(Math.max(v.min || 0, 3)).slice(0, v.max || 1000) };
      return { text: "Jawaban uji beban" };
    case "multiple_choice":
    case "dropdown":
      return opts.length ? { choices: [opts[Math.floor(Math.random() * opts.length)].id] } : null;
    case "checkboxes": {
      const n = Math.max(1, v.kind === "count" ? v.min || 1 : 1);
      return opts.length >= n ? { choices: opts.slice(0, n).map((o) => o.id) } : null;
    }
    case "linear_scale":
    case "rating":
      return it.scale ? { number: it.scale.min + Math.floor(Math.random() * (it.scale.max - it.scale.min + 1)) } : null;
    case "mc_grid":
    case "checkbox_grid": {
      if (!it.grid || !it.grid.columns.length) return null;
      const grid = {};
      for (const row of it.grid.rows) grid[row.id] = [it.grid.columns[0].id];
      return { grid };
    }
    case "date":
      return { text: "2026-01-15" };
    case "time":
      return { text: "08:30" };
    default:
      return null; // file_upload, judul, gambar, video
  }
}
