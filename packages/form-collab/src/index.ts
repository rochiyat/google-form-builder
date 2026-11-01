// Pemetaan snapshot editor (JSON) <-> dokumen Yjs, dipakai editor web dan layanan collab.
//
// Struktur dokumen (root Y.Map "form"):
//   title, description         string
//   settings, theme            Y.Map berisi nilai JSON per field
//   sections                   Y.Array<Y.Map>; tiap section menyimpan field JSON-nya dan
//                              items: Y.Array<Y.Map> (satu Y.Map per pertanyaan, nilai JSON per field)
//
// Granularitas penggabungan adalah per field: dua orang yang mengubah pertanyaan berbeda (atau
// field berbeda dari pertanyaan yang sama) tidak saling menimpa; field yang sama = penulis terakhir menang.
import * as Y from "yjs";
import type { FormSchema, FormSettings, FormTheme, Item, Section } from "@formbuilder/form-schema";

export interface FormDoc {
  title: string;
  description: string;
  schema: FormSchema;
  settings: FormSettings;
  theme: FormTheme;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = Record<string, unknown>;

export const ROOT = "form";

export function rootOf(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap(ROOT);
}

/** true bila dokumen sudah berisi form (sudah diinisialisasi atau sudah tersinkron). */
export function hasForm(doc: Y.Doc): boolean {
  return rootOf(doc).has("sections");
}

/** Isi dokumen kosong dari snapshot JSON. */
export function initDoc(doc: Y.Doc, f: FormDoc, origin?: unknown): void {
  doc.transact(() => {
    const root = rootOf(doc);
    root.set("title", f.title);
    root.set("description", f.description);
    root.set("settings", jsonMap(f.settings as unknown as Obj));
    root.set("theme", jsonMap(f.theme as unknown as Obj));
    const sections = new Y.Array<Y.Map<unknown>>();
    sections.push(f.schema.sections.map(sectionMap));
    root.set("sections", sections);
  }, origin);
}

/** Baca dokumen menjadi snapshot JSON. */
export function readDoc(doc: Y.Doc): FormDoc {
  const root = rootOf(doc);
  const sections = (root.get("sections") as Y.Array<Y.Map<unknown>> | undefined)?.toArray() ?? [];
  return {
    title: (root.get("title") as string) ?? "",
    description: (root.get("description") as string) ?? "",
    settings: (root.get("settings") as Y.Map<unknown>).toJSON() as FormSettings,
    theme: (root.get("theme") as Y.Map<unknown>).toJSON() as FormTheme,
    schema: {
      sections: sections.map((s) => {
        const { items, ...rest } = s.toJSON() as Obj;
        void items;
        const yItems = s.get("items") as Y.Array<Y.Map<unknown>>;
        return { ...rest, items: yItems.toArray().map((m) => m.toJSON() as Item) } as Section;
      }),
    },
  };
}

/**
 * Terapkan perubahan lokal (prev -> next) ke dokumen. prev hanya dipakai sebagai jalan pintas
 * (bagian yang referensinya sama dilewati); pembandingan sebenarnya terhadap isi dokumen.
 */
export function applyDoc(doc: Y.Doc, prev: FormDoc | null, next: FormDoc, origin?: unknown): void {
  doc.transact(() => {
    const root = rootOf(doc);
    for (const k of ["title", "description"] as const) {
      if (root.get(k) !== next[k]) root.set(k, next[k]);
    }
    if (next.settings !== prev?.settings) patchMap(root.get("settings") as Y.Map<unknown>, next.settings as unknown as Obj);
    if (next.theme !== prev?.theme) patchMap(root.get("theme") as Y.Map<unknown>, next.theme as unknown as Obj);
    if (next.schema !== prev?.schema) {
      reconcile(root.get("sections") as Y.Array<Y.Map<unknown>>, next.schema.sections as unknown as Obj[], sectionMap, (m, s) =>
        patchMap(m, s, { items: (arr, v) => reconcile(arr as Y.Array<Y.Map<unknown>>, v as Obj[], itemMap, (im, it) => patchMap(im, it)) }),
      );
    }
  }, origin);
}

/**
 * Ganti nilai yang isinya sama dengan referensi dari prev, sehingga komponen React yang
 * dimemoisasi tidak dirender ulang ketika perubahan jarak jauh menyentuh bagian lain.
 */
export function share<T>(prev: T, next: T): T {
  if (prev === next) return prev;
  if (typeof prev !== "object" || typeof next !== "object" || prev === null || next === null) return next;
  if (Array.isArray(prev) !== Array.isArray(next)) return next;
  if (Array.isArray(next)) {
    const p = prev as unknown[];
    const out = next.map((v, i) => (i < p.length ? share(p[i], v) : v));
    return (out.length === p.length && out.every((v, i) => v === p[i]) ? prev : out) as T;
  }
  const p = prev as Obj;
  const n = next as Obj;
  const out: Obj = {};
  let same = Object.keys(p).length === Object.keys(n).length;
  for (const k of Object.keys(n)) {
    out[k] = k in p ? share(p[k], n[k]) : n[k];
    if (out[k] !== p[k]) same = false;
  }
  return (same ? prev : out) as T;
}

// --- internal ---------------------------------------------------------------------------

function jsonMap(o: Obj): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(o)) if (v !== undefined) m.set(k, v);
  return m;
}

function sectionMap(s: Obj | Section): Y.Map<unknown> {
  const { items, ...rest } = s as Section;
  const m = jsonMap(rest as unknown as Obj);
  const arr = new Y.Array<Y.Map<unknown>>();
  arr.push((items ?? []).map((it) => itemMap(it as unknown as Obj)));
  m.set("items", arr);
  return m;
}

function itemMap(it: Obj): Y.Map<unknown> {
  return jsonMap(it);
}

type Nested = Record<string, (child: unknown, value: unknown) => void>;

function patchMap(m: Y.Map<unknown>, o: Obj, nested: Nested = {}): void {
  for (const [k, v] of Object.entries(o)) {
    if (nested[k]) {
      nested[k](m.get(k), v);
      continue;
    }
    if (v === undefined) {
      if (m.has(k)) m.delete(k);
    } else if (!equal(m.get(k) as Json, v as Json)) {
      m.set(k, v);
    }
  }
  for (const k of Array.from(m.keys())) if (!(k in o) && !nested[k]) m.delete(k);
}

/**
 * Samakan Y.Array berisi Y.Map ber-id dengan daftar target. Elemen yang posisinya tetap
 * (subsekuens naik terpanjang terhadap urutan target) diperbarui di tempat; sisanya
 * dihapus lalu dibuat ulang di posisi barunya. Memindahkan satu kartu = satu elemen dibuat ulang.
 */
function reconcile(arr: Y.Array<Y.Map<unknown>>, target: Obj[], build: (o: Obj) => Y.Map<unknown>, patch: (m: Y.Map<unknown>, o: Obj) => void): void {
  const want = new Map(target.map((o, i) => [o.id as string, i]));
  const cur = arr.toArray().map((m) => m.get("id") as string);
  const pos = cur.map((id) => want.get(id) ?? -1);
  const keep = lis(pos);
  // Hapus dari belakang agar indeks yang belum diproses tidak bergeser.
  for (let i = cur.length - 1; i >= 0; i--) if (!keep.has(i)) arr.delete(i, 1);
  for (let i = 0; i < target.length; i++) {
    const m = i < arr.length ? arr.get(i) : undefined;
    if (m && m.get("id") === target[i].id) patch(m, target[i]);
    else arr.insert(i, [build(target[i])]);
  }
}

/** Indeks elemen pembentuk subsekuens naik terpanjang (mengabaikan nilai negatif). */
function lis(a: number[]): Set<number> {
  const tails: number[] = []; // indeks di a
  const prev = new Array<number>(a.length).fill(-1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] < 0) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[tails[mid]] < a[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.add(i);
  return out;
}

function equal(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as Json[];
    return a.length === bb.length && a.every((v, i) => equal(v, bb[i]));
  }
  const ao = a as Record<string, Json>;
  const bo = b as Record<string, Json>;
  const ak = Object.keys(ao).filter((k) => ao[k] !== undefined);
  const bk = Object.keys(bo).filter((k) => bo[k] !== undefined);
  return ak.length === bk.length && ak.every((k) => equal(ao[k], bo[k]));
}
