"use client";

import { FileText } from "lucide-react";
import { OTHER, type Answer, type Item } from "@formbuilder/form-schema";
import { fileNameOf } from "@/lib/upload";

/** Jawaban sebagai teks (label opsi, baris grid, nama file), dipakai tabel, CSV, dan tampilan individual. */
export function formatAnswer(q: Item, a?: Answer): string {
  if (!a) return "";
  if (a.text) return a.text;
  if (a.number !== undefined) return String(a.number);
  if (a.choices) {
    return a.choices
      .map((c) => (c === OTHER ? a.other ?? "" : q.options?.find((o) => o.id === c)?.label ?? c))
      .join(", ");
  }
  if (a.grid) {
    return Object.entries(a.grid)
      .map(([r, cs]) => {
        const row = q.grid?.rows.find((x) => x.id === r)?.label ?? r;
        const cols = cs.map((c) => q.grid?.columns.find((x) => x.id === c)?.label ?? c).join("/");
        return `${row}: ${cols}`;
      })
      .join("; ");
  }
  return a.files?.map(fileNameOf).join(", ") ?? "";
}

/** Link unduh file jawaban (hanya pemilik/kolaborator; API mengalihkan ke URL bertanda tangan). */
export function FileLinks({ formId, keys }: { formId: string; keys: string[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {keys.map((key) => (
        <a
          key={key}
          href={`/api/forms/${formId}/files?key=${encodeURIComponent(key)}`}
          className="inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--line)] bg-white px-3 py-1.5 text-sm hover:bg-gray-50"
        >
          <FileText size={16} className="shrink-0 text-[var(--brand)]" />
          <span className="truncate">{fileNameOf(key)}</span>
        </a>
      ))}
    </div>
  );
}
