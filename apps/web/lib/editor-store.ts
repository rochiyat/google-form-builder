"use client";

import { create } from "zustand";
import { produce, type Draft } from "immer";
import type { FormSchema, FormSettings, FormTheme, Item } from "@formbuilder/form-schema";

export interface Snapshot {
  title: string;
  description: string;
  schema: FormSchema;
  settings: FormSettings;
  theme: FormTheme;
}

export type SaveStatus = "idle" | "saving" | "saved" | "conflict" | "error" | "offline";

/**
 * Pengikat ke dokumen kolaborasi (Yjs). Bila terpasang, perubahan lokal diteruskan ke dokumen
 * dan riwayat urungkan dikelola dokumen (hanya perubahan sendiri yang diurungkan).
 */
export interface DocSync {
  apply: (prev: Snapshot, next: Snapshot) => void;
  undo: () => void;
  redo: () => void;
}

interface EditorState {
  doc: Snapshot | null;
  revision: number;
  /** Bertambah setiap ada perubahan; dipakai autosave untuk tahu apakah ada edit baru. */
  change: number;
  savedChange: number;
  status: SaveStatus;
  activeId: string | null;
  past: Snapshot[];
  future: Snapshot[];
  canUndo: boolean;
  canRedo: boolean;
  sync: DocSync | null;
  load: (doc: Snapshot, revision: number, sync?: DocSync | null) => void;
  /** Perubahan dari kolaborator lain (atau urungkan lewat dokumen): tidak masuk riwayat lokal. */
  remote: (doc: Snapshot) => void;
  setHistory: (canUndo: boolean, canRedo: boolean) => void;
  update: (fn: (d: Draft<Snapshot>) => void) => void;
  undo: () => void;
  redo: () => void;
  setActive: (id: string | null) => void;
  setStatus: (s: SaveStatus) => void;
  markSaved: (revision: number, change: number) => void;
}

const HISTORY_LIMIT = 100;

export const useEditor = create<EditorState>((set, get) => ({
  doc: null,
  revision: 0,
  change: 0,
  savedChange: 0,
  status: "idle",
  activeId: null,
  past: [],
  future: [],
  canUndo: false,
  canRedo: false,
  sync: null,

  load: (doc, revision, sync = null) =>
    set({ doc, revision, sync, change: 0, savedChange: 0, status: "idle", past: [], future: [], canUndo: false, canRedo: false }),

  remote: (doc) => set({ doc }),
  setHistory: (canUndo, canRedo) => set({ canUndo, canRedo }),

  update: (fn) => {
    const { doc, past, change, sync } = get();
    if (!doc) return;
    const next = produce(doc, fn);
    if (next === doc) return;
    if (sync) {
      sync.apply(doc, next);
      set({ doc: next, change: change + 1 });
      return;
    }
    const p = [...past, doc].slice(-HISTORY_LIMIT);
    set({ doc: next, past: p, future: [], change: change + 1, canUndo: true, canRedo: false });
  },

  undo: () => {
    const { doc, past, future, change, sync } = get();
    if (sync) return sync.undo();
    const prev = past.at(-1);
    if (!doc || !prev) return;
    set({ doc: prev, past: past.slice(0, -1), future: [doc, ...future], change: change + 1, canUndo: past.length > 1, canRedo: true });
  },

  redo: () => {
    const { doc, past, future, change, sync } = get();
    if (sync) return sync.redo();
    const next = future[0];
    if (!doc || !next) return;
    set({ doc: next, past: [...past, doc], future: future.slice(1), change: change + 1, canUndo: true, canRedo: future.length > 1 });
  },

  setActive: (activeId) => set({ activeId }),
  setStatus: (status) => set({ status }),
  markSaved: (revision, change) => set({ revision, savedChange: change, status: "saved" }),
}));

/** Cari item (pertanyaan) di semua section, untuk dipakai di dalam update(). */
export function findItem(d: Draft<Snapshot>, id: string): Draft<Item> | undefined {
  for (const s of d.schema.sections) {
    const it = s.items.find((i) => i.id === id);
    if (it) return it;
  }
}
