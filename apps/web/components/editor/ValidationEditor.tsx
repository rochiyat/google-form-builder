"use client";

import { useState } from "react";
import { X } from "lucide-react";
import type { Item, Validation } from "@formbuilder/form-schema";

/** Tipe pertanyaan yang punya menu "Validasi respons", beserta aturan awalnya. */
export const VALIDATION_DEFAULTS: Partial<Record<Item["type"], Validation>> = {
  short_answer: { kind: "number" },
  paragraph: { kind: "length" },
  checkboxes: { kind: "count" },
};

type Category = "number" | "text" | "length" | "regex" | "count";

const CATEGORY_LABEL: Record<Category, string> = {
  number: "Angka",
  text: "Teks",
  length: "Panjang",
  regex: "Ekspresi reguler",
  count: "Jumlah pilihan",
};

const CATEGORIES: Partial<Record<Item["type"], Category[]>> = {
  short_answer: ["number", "text", "length", "regex"],
  paragraph: ["length", "regex"],
  checkboxes: ["count"],
};

const OPERATORS: Record<Category, { value: string; label: string }[]> = {
  number: [
    { value: "gte", label: "Lebih dari atau sama dengan" },
    { value: "lte", label: "Kurang dari atau sama dengan" },
    { value: "between", label: "Di antara" },
    { value: "integer", label: "Bilangan bulat" },
    { value: "any", label: "Angka apa saja" },
  ],
  text: [
    { value: "email", label: "Alamat email" },
    { value: "url", label: "URL" },
  ],
  length: [
    { value: "max", label: "Jumlah karakter maksimum" },
    { value: "min", label: "Jumlah karakter minimum" },
  ],
  regex: [{ value: "matches", label: "Cocok dengan pola" }],
  count: [
    { value: "min", label: "Pilih minimal" },
    { value: "max", label: "Pilih maksimal" },
    { value: "exact", label: "Pilih tepat" },
  ],
};

const categoryOf = (v: Validation): Category => (v.kind === "email" || v.kind === "url" ? "text" : v.kind);

function operatorOf(v: Validation): string {
  switch (v.kind) {
    case "number":
      if (v.integer) return "integer";
      if (v.min !== undefined && v.max !== undefined) return "between";
      if (v.min !== undefined) return "gte";
      return v.max !== undefined ? "lte" : "gte";
    case "length":
      return v.min !== undefined && v.max === undefined ? "min" : "max";
    case "count":
      if (v.min !== undefined && v.min === v.max) return "exact";
      return v.max !== undefined && v.min === undefined ? "max" : "min";
    case "email":
    case "url":
      return v.kind;
    case "regex":
      return "matches";
  }
}

/** Aturan kosong untuk kategori + operator; pesan error kustom dipertahankan. */
function fresh(cat: Category, op: string, message?: string): Validation {
  switch (cat) {
    case "number":
      return op === "integer" ? { kind: "number", integer: true, message } : { kind: "number", message };
    case "text":
      return { kind: op === "url" ? "url" : "email", message };
    case "regex":
      return { kind: "regex", pattern: "", message };
    default:
      return { kind: cat, message };
  }
}

const num = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? undefined : Number(s));

type Props = { item: Item; edit: (fn: (it: Item) => void) => void };

export function ValidationEditor({ item, edit }: Props) {
  const v = item.validation!;
  const cat = categoryOf(v);
  // Operator disimpan lokal: "Di antara" dengan batas yang belum diisi tidak bisa ditebak dari data.
  const [op, setOp] = useState(() => operatorOf(v));
  const set = (next: Validation) => edit((it) => void (it.validation = next));
  const patch = (p: Record<string, unknown>) => set({ ...v, ...p } as Validation);

  let regexError = "";
  if (v.kind === "regex" && v.pattern) {
    try {
      new RegExp(v.pattern, "u");
    } catch {
      regexError = "Pola tidak valid";
    }
  }

  const changeCategory = (c: Category) => {
    const o = OPERATORS[c][0].value;
    setOp(o);
    set(fresh(c, o, v.message));
  };
  const changeOperator = (o: string) => {
    setOp(o);
    set(fresh(cat, o, v.message));
  };

  const bound = (label: string, value: number | undefined, onChange: (n: number | undefined) => void) => (
    <input
      type="number"
      inputMode="decimal"
      className="field w-full text-sm sm:w-28"
      placeholder={label}
      aria-label={label}
      value={value ?? ""}
      onChange={(e) => onChange(num(e.target.value))}
    />
  );

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-[var(--line)] pt-4 sm:flex-row sm:flex-wrap sm:items-end" onClick={(e) => e.stopPropagation()}>
      {(CATEGORIES[item.type]?.length ?? 0) > 1 && (
        <select className="select w-full sm:w-auto" aria-label="Jenis validasi" value={cat} onChange={(e) => changeCategory(e.target.value as Category)}>
          {CATEGORIES[item.type]!.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
          ))}
        </select>
      )}
      {OPERATORS[cat].length > 1 && (
        <select className="select w-full sm:w-auto" aria-label="Aturan validasi" value={op} onChange={(e) => changeOperator(e.target.value)}>
          {OPERATORS[cat].map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      )}

      {v.kind === "number" && op === "gte" && bound("Angka", v.min, (n) => patch({ min: n }))}
      {v.kind === "number" && op === "lte" && bound("Angka", v.max, (n) => patch({ max: n }))}
      {v.kind === "number" && op === "between" && (
        <div className="flex items-end gap-2">
          {bound("Angka", v.min, (n) => patch({ min: n }))}
          <span className="pb-2 text-sm text-[var(--muted)]">dan</span>
          {bound("Angka", v.max, (n) => patch({ max: n }))}
        </div>
      )}
      {v.kind === "length" && bound("Jumlah", op === "min" ? v.min : v.max, (n) => patch(op === "min" ? { min: n } : { max: n }))}
      {v.kind === "count" &&
        bound("Jumlah", op === "max" ? v.max : v.min, (n) =>
          patch(op === "exact" ? { min: n, max: n } : op === "max" ? { max: n } : { min: n }),
        )}
      {v.kind === "regex" && (
        <div className="min-w-40 flex-1">
          <input
            className={`field font-mono text-sm ${regexError ? "border-[var(--danger)]" : ""}`}
            placeholder="Pola, mis. ^[0-9]{10,13}$"
            aria-label="Pola ekspresi reguler"
            aria-invalid={!!regexError}
            value={v.pattern}
            onChange={(e) => patch({ pattern: e.target.value })}
          />
          {regexError && <p className="mt-1 text-xs text-[var(--danger)]">{regexError}</p>}
        </div>
      )}

      <div className="flex min-w-48 flex-1 items-end gap-1">
        <input
          className="field text-sm"
          placeholder="Teks error kustom"
          aria-label="Teks error kustom"
          value={v.message ?? ""}
          onChange={(e) => patch({ message: e.target.value || undefined })}
        />
        <button
          type="button"
          className="icon-btn h-9 w-9 shrink-0"
          aria-label="Hapus validasi"
          title="Hapus validasi"
          onClick={() => edit((it) => void delete it.validation)}
        >
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
