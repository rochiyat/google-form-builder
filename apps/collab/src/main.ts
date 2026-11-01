// Layanan kolaborasi real-time: server Hocuspocus (Yjs) untuk editor form.
//
// - Nama dokumen: "form:<id>:<epoch>". Epoch dari GET /api/forms/:id; bila draft diubah di luar
//   layanan ini (PATCH biasa), epoch naik dan klien lama ditolak dengan alasan "stale".
// - Autentikasi memakai cookie sesi yang ikut pada upgrade WebSocket, diperiksa ke API Go.
//   Pelihat tersambung read-only: menerima perubahan langsung tetapi tidak bisa mengirim.
// - Dokumen dimuat dari dan disimpan ke API Go lewat /internal/collab (dijaga COLLAB_SECRET);
//   API menyimpan draft JSON (dipakai publikasi, respons, dsb.) dan state Yjs dalam satu transaksi.
import { Server, type Document } from "@hocuspocus/server";
import * as Y from "yjs";
import { initDoc, readDoc, type FormDoc } from "@formbuilder/form-collab";

const PORT = Number(process.env.PORT ?? 1234);
const API = (process.env.API_INTERNAL_URL ?? "http://localhost:8080").replace(/\/$/, "");
const SECRET = process.env.COLLAB_SECRET ?? "";
const WEB_ORIGIN = (process.env.WEB_ORIGIN ?? "http://localhost:3000").replace(/\/$/, "");

if (SECRET.length < 16) {
  console.error("COLLAB_SECRET wajib diisi (minimal 16 karakter) dan sama dengan milik API.");
  process.exit(1);
}

type Context = { formId: string; epoch: number; role: string };

/** Pesan stateless server -> klien. */
export type ServerMessage =
  | { type: "saved"; revision: number }
  | { type: "error"; message: string }
  | { type: "stale" }
  | { type: "flushed"; id: number; ok: boolean };

const NAME = /^form:([0-9a-f-]{36}):(\d+)$/;

function parseName(name: string) {
  const m = NAME.exec(name);
  if (!m) throw denied("invalid-document");
  return { formId: m[1], epoch: Number(m[2]) };
}

function denied(reason: string) {
  return Object.assign(new Error(reason), { reason });
}

async function internal(path: string, init: RequestInit = {}) {
  return fetch(`${API}/internal/collab${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "X-Collab-Secret": SECRET, ...init.headers },
  });
}

// Penyimpanan berurutan per dokumen: simpan debounce dan "flush" dari tombol Publikasikan
// tidak boleh saling mendahului.
const queues = new Map<string, Promise<unknown>>();

function store(name: string, document: Document): Promise<boolean> {
  const run = async () => {
    const { formId, epoch } = parseName(name);
    const f: FormDoc = readDoc(document);
    const res = await internal(`/forms/${formId}`, {
      method: "PUT",
      body: JSON.stringify({ epoch, ...f, state: Buffer.from(Y.encodeStateAsUpdate(document)).toString("base64") }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      broadcast(document, { type: "saved", revision: body.revision });
      return true;
    }
    if (res.status === 409 || res.status === 404) {
      // Draft diubah di luar collab (atau form dihapus): dokumen ini usang.
      broadcast(document, { type: "stale" });
      server.hocuspocus.closeConnections(name);
      return false;
    }
    const fields = body.fields ? ` (${Object.values(body.fields).join("; ")})` : "";
    console.error(`simpan ${name} gagal: ${res.status} ${body.error ?? ""}${fields}`);
    broadcast(document, { type: "error", message: `${body.error ?? "Gagal menyimpan"}${fields}` });
    return false;
  };
  const next = (queues.get(name) ?? Promise.resolve()).then(run, run);
  const tracked = next.catch((e) => {
    console.error(`simpan ${name} gagal:`, e);
    broadcast(document, { type: "error", message: "Gagal menyimpan" });
    return false;
  });
  queues.set(name, tracked);
  void tracked.finally(() => {
    if (queues.get(name) === tracked) queues.delete(name);
  });
  return tracked;
}

function broadcast(document: Document, msg: ServerMessage) {
  document.broadcastStateless(JSON.stringify(msg));
}

const server = new Server<Context>({
  port: PORT,
  quiet: true,
  debounce: 1500,
  maxDebounce: 10_000,
  websocketOptions: { maxPayload: 4 * 1024 * 1024 },

  async onConnect({ requestHeaders }) {
    // Pertahanan tambahan terhadap cross-site WebSocket hijacking (cookie sesi sudah SameSite=Lax).
    const origin = requestHeaders.get("origin");
    if (origin && origin.replace(/\/$/, "") !== WEB_ORIGIN) throw denied("origin");
  },

  async onAuthenticate({ documentName, requestHeaders, connectionConfig }) {
    const { formId, epoch } = parseName(documentName);
    const res = await fetch(`${API}/api/forms/${formId}`, {
      headers: { Cookie: requestHeaders.get("cookie") ?? "" },
    });
    if (!res.ok) throw denied(res.status === 401 ? "unauthorized" : "forbidden");
    const form = (await res.json()) as { role: string; collabEpoch: number };
    if (form.collabEpoch !== epoch) throw denied("stale");
    connectionConfig.readOnly = form.role === "viewer";
    return { formId, epoch, role: form.role } satisfies Context;
  },

  async onLoadDocument({ documentName, document }) {
    const { formId, epoch } = parseName(documentName);
    const res = await internal(`/forms/${formId}`);
    if (!res.ok) throw new Error(`muat ${documentName} gagal: ${res.status}`);
    const d = (await res.json()) as FormDoc & { epoch: number; state: string | null };
    if (d.epoch !== epoch) throw denied("stale");
    if (d.state) Y.applyUpdate(document, Buffer.from(d.state, "base64"));
    else initDoc(document, d);
    return document;
  },

  async onStoreDocument({ documentName, document }) {
    await store(documentName, document);
  },

  async onStateless({ connection, documentName, document, payload }) {
    // Klien meminta draft disimpan sekarang (sebelum publikasi). Pesan diproses berurutan per
    // koneksi, jadi semua update klien itu sudah masuk ke dokumen.
    let msg: { type?: string; id?: number };
    try {
      msg = JSON.parse(payload);
    } catch {
      return;
    }
    if (msg.type !== "flush" || typeof msg.id !== "number" || connection.readOnly) return;
    const ok = await store(documentName, document);
    connection.sendStateless(JSON.stringify({ type: "flushed", id: msg.id, ok } satisfies ServerMessage));
  },
});

await server.listen();
console.log(`collab mendengarkan di :${PORT}, API ${API}`);
