"use client";

// Kolaborasi real-time di editor: dokumen Yjs yang disinkronkan layanan collab (Hocuspocus),
// diikat ke store editor (zustand) sehingga komponen tetap membaca/menulis snapshot JSON biasa.
import { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider";
import * as Y from "yjs";
import { create } from "zustand";
import { applyDoc, readDoc, rootOf, share } from "@formbuilder/form-collab";
import type { User } from "./api";
import { useEditor, type Snapshot } from "./editor-store";

/**
 * URL WebSocket layanan collab: absolut (ws://localhost:1234) atau path di origin yang sama
 * (/collab, diproksikan Caddy). Kosong = kolaborasi nonaktif (editor memakai autosave PATCH).
 */
export const COLLAB_URL = process.env.NEXT_PUBLIC_COLLAB_URL ?? "";

function collabUrl() {
  if (!COLLAB_URL.startsWith("/")) return COLLAB_URL;
  const { protocol, host } = window.location;
  return `${protocol === "https:" ? "wss:" : "ws:"}//${host}${COLLAB_URL}`;
}

const LOCAL = Symbol("local-edit");

export interface Peer {
  clientId: number;
  name: string;
  email: string;
  avatarUrl: string;
  color: string;
  /** Kartu (pertanyaan/bagian) yang sedang dibuka. */
  activeId: string | null;
}

/** Kolaborator lain yang sedang membuka editor ini (tanpa diri sendiri, satu entri per orang). */
export const usePeers = create<{ peers: Peer[] }>(() => ({ peers: [] }));

const COLORS = ["#1a73e8", "#d93025", "#188038", "#e37400", "#9334e6", "#007b83", "#c5221f", "#b06000"];

function colorFor(key: string) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

export interface Collab {
  /** Minta server menyimpan draft sekarang; selesai setelah tersimpan. */
  flush: () => Promise<void>;
  setActive: (id: string | null) => void;
  destroy: () => void;
}

type Options = {
  formId: string;
  epoch: number;
  revision: number;
  readOnly: boolean;
  me: User | null;
  /** Dokumen usang (draft diubah di luar editor kolaboratif): halaman perlu dimuat ulang. */
  onStale: () => void;
  onError: (message: string) => void;
};

export function connectCollab(o: Options): Collab {
  const ydoc = new Y.Doc();
  let undo: Y.UndoManager | null = null;
  let flushSeq = 0;
  const flushes = new Map<number, (ok: boolean) => void>();
  let lastStatus: WebSocketStatus = WebSocketStatus.Connecting;

  const editor = () => useEditor.getState();

  const status = () => {
    if (editor().status === "conflict") return;
    if (lastStatus !== WebSocketStatus.Connected) editor().setStatus("offline");
    else if (provider.hasUnsyncedChanges) editor().setStatus("saving");
  };

  const provider = new HocuspocusProvider({
    url: collabUrl(),
    name: `form:${o.formId}:${o.epoch}`,
    document: ydoc,
    onSynced() {
      if (editor().sync) return; // sinkron ulang setelah tersambung kembali
      const root = rootOf(ydoc);
      undo = new Y.UndoManager(root, { trackedOrigins: new Set([LOCAL]), captureTimeout: 600 });
      const history = () => editor().setHistory(undo!.canUndo(), undo!.canRedo());
      undo.on("stack-item-added", history);
      undo.on("stack-item-popped", history);
      editor().load(readDoc(ydoc) as Snapshot, o.revision, {
        apply: (prev, next) => applyDoc(ydoc, prev, next, LOCAL),
        undo: () => undo?.undo(),
        redo: () => undo?.redo(),
      });
      root.observeDeep((_events, tx) => {
        if (tx.origin === LOCAL) return;
        const s = editor();
        if (s.doc) s.remote(share(s.doc, readDoc(ydoc) as Snapshot));
      });
    },
    onStatus({ status: s }) {
      lastStatus = s;
      status();
      if (s === WebSocketStatus.Connected && editor().status === "offline") editor().setStatus(provider.hasUnsyncedChanges ? "saving" : "saved");
    },
    onUnsyncedChanges() {
      status();
    },
    onAuthenticationFailed({ reason }) {
      if (reason === "stale") o.onStale();
      else o.onError("Tidak bisa tersambung ke kolaborasi real-time.");
    },
    onStateless({ payload }) {
      let msg: { type: string; revision?: number; message?: string; id?: number; ok?: boolean };
      try {
        msg = JSON.parse(payload);
      } catch {
        return;
      }
      if (msg.type === "saved") {
        if (!provider.hasUnsyncedChanges) editor().markSaved(msg.revision ?? editor().revision, editor().change);
      } else if (msg.type === "error") {
        editor().setStatus("error");
        o.onError(msg.message ?? "Gagal menyimpan");
      } else if (msg.type === "stale") {
        o.onStale();
      } else if (msg.type === "flushed" && typeof msg.id === "number") {
        flushes.get(msg.id)?.(!!msg.ok);
      }
    },
  });

  // Kehadiran: siapa saja yang membuka editor dan kartu mana yang sedang mereka sunting.
  const awareness = provider.awareness!;
  if (o.me) {
    awareness.setLocalStateField("user", {
      name: o.me.name || o.me.email,
      email: o.me.email,
      avatarUrl: o.me.avatarUrl,
      color: colorFor(o.me.email),
    });
  }
  const onAwareness = () => {
    const seen = new Map<string, Peer>();
    awareness.getStates().forEach((st, clientId) => {
      const u = st.user as Omit<Peer, "clientId" | "activeId"> | undefined;
      if (clientId === ydoc.clientID || !u || u.email === o.me?.email) return;
      const prev = seen.get(u.email);
      // Orang yang sama di beberapa tab: utamakan tab yang sedang membuka kartu.
      if (!prev || (!prev.activeId && st.activeId)) seen.set(u.email, { ...u, clientId, activeId: (st.activeId as string) ?? null });
    });
    usePeers.setState({ peers: [...seen.values()] });
  };
  awareness.on("change", onAwareness);

  return {
    flush: () =>
      new Promise<void>((resolve, reject) => {
        if (o.readOnly) return resolve();
        const id = ++flushSeq;
        const timer = setTimeout(() => {
          flushes.delete(id);
          reject(new Error("Server kolaborasi tidak merespons"));
        }, 10_000);
        flushes.set(id, (ok) => {
          clearTimeout(timer);
          flushes.delete(id);
          if (ok) resolve();
          else reject(new Error("Draft gagal disimpan"));
        });
        provider.sendStateless(JSON.stringify({ type: "flush", id }));
      }),
    setActive: (id) => awareness.setLocalStateField("activeId", id),
    destroy: () => {
      awareness.off("change", onAwareness);
      usePeers.setState({ peers: [] });
      undo?.destroy();
      provider.destroy();
      ydoc.destroy();
    },
  };
}
