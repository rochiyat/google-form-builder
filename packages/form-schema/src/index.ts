// Kontrak skema form yang dipakai bersama oleh web (TypeScript) dan api (Go).
// Padanan Go: apps/api/internal/formschema/types.go. Sumber kebenaran: ../schema.json.
// Setiap perubahan di sini WAJIB diikuti perubahan di schema.json dan types.go.

import { respondentText, type Language } from "./i18n";

export * from "./i18n";
export * from "./shuffle";

export const QUESTION_TYPES = [
  "short_answer",
  "paragraph",
  "multiple_choice",
  "checkboxes",
  "dropdown",
  "file_upload",
  "linear_scale",
  "rating",
  "mc_grid",
  "checkbox_grid",
  "date",
  "time",
] as const;

export const DISPLAY_TYPES = ["title", "image", "video"] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];
export type DisplayType = (typeof DISPLAY_TYPES)[number];
export type ItemType = QuestionType | DisplayType;

/** Nilai khusus untuk Section.next / Option.goTo. */
export const SUBMIT = "submit";
/** ID pilihan untuk opsi "Other…". */
export const OTHER = "__other__";

export interface Option {
  id: string;
  label: string;
  /** Percabangan: ID section tujuan, atau "submit". Hanya untuk multiple_choice & dropdown. */
  goTo?: string;
}

export interface Scale {
  min: number; // linear_scale: 0 atau 1; rating: selalu 1
  max: number; // linear_scale: 2..10; rating: 3..10
  minLabel?: string;
  maxLabel?: string;
}

export interface Grid {
  rows: Option[];
  columns: Option[];
}

export type Validation =
  | { kind: "number"; min?: number; max?: number; integer?: boolean; message?: string }
  | { kind: "length"; min?: number; max?: number; message?: string }
  | { kind: "regex"; pattern: string; message?: string }
  | { kind: "email"; message?: string }
  | { kind: "url"; message?: string }
  | { kind: "count"; min?: number; max?: number; message?: string };

export interface Quiz {
  points: number;
  /** ID opsi yang benar (pilihan) atau teks jawaban yang diterima (short_answer). */
  correct: string[];
  feedbackCorrect?: string;
  feedbackIncorrect?: string;
}

export interface Item {
  id: string;
  type: ItemType;
  title: string;
  description?: string;
  required?: boolean;
  options?: Option[];
  hasOther?: boolean;
  shuffle?: boolean;
  validation?: Validation;
  scale?: Scale;
  grid?: Grid;
  quiz?: Quiz;
  /** image / video */
  mediaUrl?: string;
  /** file_upload */
  file?: { maxFiles: number; maxSizeMb: number; accept?: string[] };
}

export interface Section {
  id: string;
  title: string;
  description?: string;
  /** Kosong = lanjut ke section berikutnya; "submit"; atau ID section. */
  next?: string;
  items: Item[];
}

export interface FormSchema {
  sections: Section[];
}

export interface FormSettings {
  acceptingResponses: boolean;
  collectEmail: boolean;
  limitOneResponse: boolean;
  allowEditAfterSubmit: boolean;
  showProgress: boolean;
  shuffleQuestions: boolean;
  isQuiz: boolean;
  confirmationMessage: string;
  /** Email ringkasan respons baru ke pemilik form (dikirim worker). */
  notifyOnResponse?: boolean;
  /** "manual" = skor kuis dirilis pemilik setelah ditinjau; default langsung setelah submit. */
  releaseScore?: "immediate" | "manual";
  /** Bahasa halaman responden ("id" bawaan). */
  language?: Language;
}

export interface FormTheme {
  color: string;
  background: string;
  font: "sans" | "serif" | "mono";
  headerImageUrl?: string;
}

/** Jawaban satu pertanyaan. Hanya field yang relevan dengan tipe pertanyaan yang diisi. */
export interface Answer {
  text?: string; // short_answer, paragraph, date (YYYY-MM-DD), time (HH:MM)
  number?: number; // linear_scale, rating
  choices?: string[]; // multiple_choice, dropdown (1 item), checkboxes
  other?: string; // teks bila choices berisi OTHER
  grid?: Record<string, string[]>; // rowId -> columnIds
  files?: string[]; // object key S3 hasil presigned upload
}

export type Answers = Record<string, Answer>;

export const isQuestion = (t: ItemType): t is QuestionType =>
  (QUESTION_TYPES as readonly string[]).includes(t);

export const isChoice = (t: ItemType) =>
  t === "multiple_choice" || t === "checkboxes" || t === "dropdown";

/**
 * Menentukan section berikutnya. Logika ini HARUS identik dengan
 * formschema.NextSection di Go agar navigasi client sama dengan validasi server.
 * Mengembalikan index section berikutnya, atau -1 untuk submit.
 */
export function nextSectionIndex(form: FormSchema, current: number, answers: Answers): number {
  const section = form.sections[current];
  if (!section) return -1;
  let target: string | undefined;
  for (const item of section.items) {
    if (item.type !== "multiple_choice" && item.type !== "dropdown") continue;
    const chosen = answers[item.id]?.choices?.[0];
    const opt = item.options?.find((o) => o.id === chosen);
    if (opt?.goTo) {
      target = opt.goTo;
      break;
    }
  }
  target ??= section.next;
  if (!target) return current + 1 < form.sections.length ? current + 1 : -1;
  if (target === SUBMIT) return -1;
  const idx = form.sections.findIndex((s) => s.id === target);
  return idx === -1 ? -1 : idx;
}

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export function newId(size = 10): string {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export const defaultSettings = (): FormSettings => ({
  acceptingResponses: true,
  collectEmail: false,
  limitOneResponse: false,
  allowEditAfterSubmit: false,
  showProgress: false,
  shuffleQuestions: false,
  isQuiz: false,
  confirmationMessage: "Respons Anda telah direkam.",
});

export const defaultTheme = (): FormTheme => ({
  color: "#673ab7",
  background: "#f0ebf8",
  font: "sans",
});

export function newItem(type: ItemType): Item {
  const base: Item = { id: newId(), type, title: "", required: false };
  switch (type) {
    case "multiple_choice":
    case "checkboxes":
    case "dropdown":
      return { ...base, title: "Pertanyaan", options: [{ id: newId(), label: "Opsi 1" }] };
    case "linear_scale":
      return { ...base, title: "Pertanyaan", scale: { min: 1, max: 5 } };
    case "rating":
      return { ...base, title: "Pertanyaan", scale: { min: 1, max: 5 } };
    case "mc_grid":
    case "checkbox_grid":
      return {
        ...base,
        title: "Pertanyaan",
        grid: {
          rows: [{ id: newId(), label: "Baris 1" }],
          columns: [{ id: newId(), label: "Kolom 1" }],
        },
      };
    case "file_upload":
      return { ...base, title: "Pertanyaan", file: { maxFiles: 1, maxSizeMb: 10 } };
    case "title":
    case "image":
    case "video":
      return { ...base, title: "" };
    default:
      return { ...base, title: "Pertanyaan" };
  }
}

export function emptyForm(): FormSchema {
  return {
    sections: [{ id: newId(), title: "", items: [newItem("multiple_choice")] }],
  };
}

/**
 * Pesan error validasi respons untuk jawaban yang sudah terisi ("" = lolos).
 * Cermin dari validateText / cek "count" di validate.go; server tetap memvalidasi ulang.
 */
export function validationMessage(item: Item, a: Answer, lang?: string): string {
  const v = item.validation;
  if (!v) return "";
  const t = respondentText(lang);
  const msg = (def: string) => v.message || def;
  const out = (n: number, min?: number, max?: number) => (min !== undefined && n < min) || (max !== undefined && n > max);
  if (v.kind === "count") {
    if (item.type !== "checkboxes") return "";
    return out(a.choices?.length ?? 0, v.min, v.max) ? msg(t.countMismatch) : "";
  }
  if (item.type !== "short_answer" && item.type !== "paragraph") return "";
  const s = a.text ?? "";
  switch (v.kind) {
    case "number": {
      const raw = s.trim();
      const n = Number(raw);
      if (!raw || !Number.isFinite(n)) return msg(t.mustBeNumber);
      return (v.integer && !Number.isInteger(n)) || out(n, v.min, v.max) ? msg(t.numberRange) : "";
    }
    case "length":
      return out([...s].length, v.min, v.max) ? msg(t.lengthMismatch) : "";
    case "regex": {
      let re: RegExp;
      try {
        re = new RegExp(v.pattern, "u");
      } catch {
        return ""; // sintaks RE2 yang tidak dikenal JS: serahkan ke server
      }
      return re.test(s) ? "" : msg(t.formatMismatch);
    }
    case "email":
      return /^[^\s@<>]+@[^\s@<>]+$/.test(s.trim()) ? "" : msg(t.invalidEmail);
    case "url":
      try {
        const u = new URL(s);
        return u.protocol === "http:" || u.protocol === "https:" ? "" : msg(t.invalidUrl);
      } catch {
        return msg(t.invalidUrl);
      }
  }
}

// ---------- link isian otomatis ----------
// Format: ?p.<idPertanyaan>=<nilai>. Pilihan memakai label opsi (mudah dibaca & diedit manual),
// diulang untuk kotak centang; "Lainnya" memakai p.<id>.other; petak memakai p.<id>.<idBaris>=<label kolom>.

const PREFILL = "p.";

export function prefillParams(schema: FormSchema, answers: Answers): URLSearchParams {
  const out = new URLSearchParams();
  for (const it of schema.sections.flatMap((s) => s.items)) {
    const a = answers[it.id];
    if (!a || !isQuestion(it.type) || it.type === "file_upload") continue;
    const key = PREFILL + it.id;
    if (a.text) out.append(key, a.text);
    if (a.number !== undefined) out.append(key, String(a.number));
    for (const c of a.choices ?? []) {
      if (c === OTHER) out.append(`${key}.other`, a.other ?? "");
      else {
        const label = it.options?.find((o) => o.id === c)?.label;
        if (label !== undefined) out.append(key, label);
      }
    }
    for (const [row, cols] of Object.entries(a.grid ?? {})) {
      for (const c of cols) {
        const label = it.grid?.columns.find((o) => o.id === c)?.label;
        if (label !== undefined) out.append(`${key}.${row}`, label);
      }
    }
  }
  return out;
}

/** Kebalikan prefillParams; nilai yang tidak cocok dengan skema diabaikan. */
export function answersFromParams(schema: FormSchema, params: URLSearchParams): Answers {
  const out: Answers = {};
  for (const it of schema.sections.flatMap((s) => s.items)) {
    const key = PREFILL + it.id;
    const vals = params.getAll(key);
    let a: Answer | undefined;
    switch (it.type) {
      case "short_answer":
      case "paragraph":
      case "date":
      case "time":
        if (vals[0]) a = { text: vals[0] };
        break;
      case "linear_scale":
      case "rating": {
        const n = Number(vals[0]);
        const min = it.type === "rating" ? 1 : (it.scale?.min ?? 1);
        if (vals[0] && Number.isInteger(n) && n >= min && n <= (it.scale?.max ?? 5)) a = { number: n };
        break;
      }
      case "multiple_choice":
      case "dropdown":
      case "checkboxes": {
        const ids = vals.map((v) => it.options?.find((o) => o.label === v)?.id).filter((x): x is string => !!x);
        const other = params.get(`${key}.other`);
        if (other !== null && it.hasOther && it.type !== "dropdown") ids.push(OTHER);
        const choices = it.type === "checkboxes" ? [...new Set(ids)] : ids.slice(0, 1);
        if (choices.length) a = { choices, ...(choices.includes(OTHER) ? { other: other ?? "" } : {}) };
        break;
      }
      case "mc_grid":
      case "checkbox_grid": {
        const grid: Record<string, string[]> = {};
        for (const row of it.grid?.rows ?? []) {
          const cols = params
            .getAll(`${key}.${row.id}`)
            .map((v) => it.grid?.columns.find((c) => c.label === v)?.id)
            .filter((x): x is string => !!x);
          if (cols.length) grid[row.id] = it.type === "mc_grid" ? cols.slice(0, 1) : [...new Set(cols)];
        }
        if (Object.keys(grid).length) a = { grid };
        break;
      }
    }
    if (a) out[it.id] = a;
  }
  return out;
}
