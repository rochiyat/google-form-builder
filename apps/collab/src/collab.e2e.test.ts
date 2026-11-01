// Uji ujung ke ujung terhadap API Go (AUTH_MODE=dev) dan layanan collab yang sedang berjalan.
// Jalankan: COLLAB_E2E=1 pnpm --filter collab test
// (opsional API_URL=http://localhost:8080, COLLAB_URL=ws://localhost:1234)
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import * as Y from "yjs";
import { applyDoc, readDoc, type FormDoc } from "@formbuilder/form-collab";

const API = process.env.API_URL ?? "http://localhost:8080";
const COLLAB = process.env.COLLAB_URL ?? "ws://localhost:1234";
const skip = process.env.COLLAB_E2E !== "1" && "set COLLAB_E2E=1 (butuh API dev + collab berjalan)";

const providers: HocuspocusProvider[] = [];
after(() => providers.forEach((p) => p.destroy()));

async function login(email: string) {
  const res = await fetch(`${API}/api/auth/dev/login?email=${encodeURIComponent(email)}`, { redirect: "manual" });
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  assert.match(cookie, /fb_session=/, `login ${email}`);
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const r = await fetch(`${API}/api${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: cookie, ...init.headers },
    });
    const body = r.status === 204 ? undefined : await r.json();
    if (!r.ok) throw Object.assign(new Error(`${init.method ?? "GET"} ${path}: ${r.status} ${JSON.stringify(body)}`), { status: r.status });
    return body as T;
  };
  return { cookie, call };
}

type Session = Awaited<ReturnType<typeof login>>;

function connect(s: Session, name: string) {
  const document = new Y.Doc();
  const events: { stateless: string[]; denied: string[]; scope?: string } = { stateless: [], denied: [] };
  const Polyfill = class extends WebSocket {
    constructor(url: string | URL) {
      // WebSocket Node (undici) menerima header tambahan; browser mengirim cookie sendiri.
      super(url, { headers: { Cookie: s.cookie } } as unknown as string[]);
    }
  };
  const websocketProvider = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: Polyfill });
  let provider!: HocuspocusProvider;
  const synced = new Promise<void>((resolve, reject) => {
    provider = new HocuspocusProvider({
      websocketProvider,
      name,
      document,
      onSynced: () => resolve(),
      onAuthenticated: ({ scope }) => void (events.scope = scope),
      onAuthenticationFailed: ({ reason }) => {
        events.denied.push(reason);
        reject(new Error(reason));
      },
      onStateless: ({ payload }) => void events.stateless.push(payload),
    });
  });
  if (!provider.isAttached) provider.attach();
  providers.push(provider);
  return { document, events, synced, provider };
}

const until = async (what: string, cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

const edit = (doc: Y.Doc, fn: (f: FormDoc) => FormDoc) => {
  const prev = readDoc(doc);
  applyDoc(doc, prev, fn(structuredClone(prev)));
};

test("dua editor, pelihat read-only, dan epoch usang", { skip }, async () => {
  const uniq = Date.now().toString(36);
  const owner = await login(`owner.${uniq}@example.test`);
  const editor = await login(`editor.${uniq}@example.test`);
  const viewer = await login(`viewer.${uniq}@example.test`);

  const { id } = await owner.call<{ id: string }>("/forms", { method: "POST", body: JSON.stringify({ title: "Uji collab" }) });
  await owner.call(`/forms/${id}/collaborators`, { method: "POST", body: JSON.stringify({ email: `editor.${uniq}@example.test`, role: "editor" }) });
  await owner.call(`/forms/${id}/collaborators`, { method: "POST", body: JSON.stringify({ email: `viewer.${uniq}@example.test`, role: "viewer" }) });
  const form = await owner.call<{ collabEpoch: number; revision: number }>(`/forms/${id}`);
  const name = `form:${id}:${form.collabEpoch}`;

  const a = connect(owner, name);
  const b = connect(editor, name);
  await Promise.all([a.synced, b.synced]);
  assert.equal(readDoc(a.document).title, "Uji collab");

  // Perubahan bersamaan di bagian berbeda: keduanya bertahan di kedua sisi.
  edit(a.document, (f) => ({ ...f, title: "Judul dari pemilik" }));
  edit(b.document, (f) => {
    f.settings.isQuiz = true;
    f.schema.sections[0].items.push({ id: `q${uniq}`, type: "short_answer", title: "Pertanyaan editor", required: false });
    return f;
  });
  await until("perubahan bersamaan", () => readDoc(a.document).settings.isQuiz && readDoc(b.document).title === "Judul dari pemilik");
  assert.deepEqual(readDoc(a.document), readDoc(b.document));

  // Flush (dipakai sebelum publikasi) menyimpan draft JSON ke API.
  a.provider.sendStateless(JSON.stringify({ type: "flush", id: 1 }));
  await until("flush", () => a.events.stateless.some((p) => p.includes('"flushed"')));
  assert.ok(a.events.stateless.some((p) => JSON.parse(p).type === "flushed" && JSON.parse(p).ok));
  const saved = await owner.call<{ title: string; settings: { isQuiz: boolean }; schema: FormDoc["schema"] }>(`/forms/${id}`);
  assert.equal(saved.title, "Judul dari pemilik");
  assert.equal(saved.settings.isQuiz, true);
  assert.equal(saved.schema.sections[0].items.at(-1)?.title, "Pertanyaan editor");

  // Pelihat menerima dokumen tetapi perubahannya tidak diterapkan server.
  const v = connect(viewer, name);
  await v.synced;
  assert.equal(v.events.scope, "readonly");
  edit(v.document, (f) => ({ ...f, title: "Diubah pelihat" }));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(readDoc(a.document).title, "Judul dari pemilik");

  // Draft diubah lewat PATCH biasa -> epoch naik; dokumen lama ditolak sebagai "stale".
  const cur = await owner.call<{ revision: number }>(`/forms/${id}`);
  await owner.call(`/forms/${id}`, { method: "PATCH", body: JSON.stringify({ revision: cur.revision, title: "Diubah di luar" }) });
  edit(a.document, (f) => ({ ...f, description: "memicu simpan" }));
  await until("stale", () => a.events.stateless.some((p) => p.includes('"stale"')), 8000);
  const late = connect(editor, name);
  await assert.rejects(late.synced, /stale/);

  // Epoch baru memuat draft terbaru.
  const fresh = await owner.call<{ collabEpoch: number }>(`/forms/${id}`);
  assert.equal(fresh.collabEpoch, form.collabEpoch + 1);
  const n = connect(editor, `form:${id}:${fresh.collabEpoch}`);
  await n.synced;
  assert.equal(readDoc(n.document).title, "Diubah di luar");
});

test("tanpa sesi ditolak", { skip }, async () => {
  const anon = connect({ cookie: "", call: async () => undefined as never }, "form:00000000-0000-0000-0000-000000000000:1");
  await assert.rejects(anon.synced, /unauthorized|forbidden/);
});
