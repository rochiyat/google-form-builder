"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Eye, Inbox, Search } from "lucide-react";
import { isQuestion, type Item } from "@formbuilder/form-schema";
import { api, type EditableForm, type ResponseRow } from "@/lib/api";
import { themeStyle } from "@/lib/theme";
import { EditorHeader } from "./EditorHeader";
import { FileLinks, formatAnswer } from "./answers";

const timeFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "short", timeStyle: "short" });
const PAGE = 200; // batas per permintaan di API
const MAX_ROWS = 5000; // pengaman memori browser; lebih dari ini pakai export Excel

type Column = {
  key: string;
  label: string;
  /** Teks untuk pencarian dan pengurutan. */
  text: (r: ResponseRow) => string;
  /** Nilai urut bila bukan teks biasa (waktu, angka). */
  sortValue?: (r: ResponseRow) => number;
  question?: Item;
};

/** Tampilan spreadsheet: semua respons sebagai tabel, satu baris per respons, satu kolom per pertanyaan. */
export function ResponseSheet({ id }: { id: string }) {
  const [form, setForm] = useState<EditableForm | null>(null);
  const [rows, setRows] = useState<ResponseRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "time", desc: false });

  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      const all: ResponseRow[] = [];
      let count = 0;
      do {
        const r = await api<{ responses: ResponseRow[]; total: number }>(
          `/forms/${id}/responses?limit=${PAGE}&offset=${all.length}`,
        );
        count = r.total;
        all.push(...r.responses);
        if (!r.responses.length) break;
      } while (all.length < count && all.length < MAX_ROWS);
      if (!cancelled) {
        setRows(all);
        setTotal(count);
      }
    }
    Promise.all([api<EditableForm>(`/forms/${id}`).then((f) => !cancelled && setForm(f)), loadAll()]).catch(
      (e) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Label dari draft terbaru, sama dengan tab Respons dan export.
  const columns = useMemo<Column[]>(() => {
    if (!form || !rows) return [];
    const cols: Column[] = [
      {
        key: "time",
        label: "Waktu",
        text: (r) => timeFmt.format(new Date(r.submittedAt)),
        sortValue: (r) => new Date(r.submittedAt).getTime(),
      },
    ];
    if (rows.some((r) => r.email)) cols.push({ key: "email", label: "Email", text: (r) => r.email ?? "" });
    if (rows.some((r) => r.maxScore !== null))
      cols.push({
        key: "score",
        label: "Skor",
        text: (r) => (r.maxScore === null ? "" : `${r.score} / ${r.maxScore}`),
        sortValue: (r) => r.score ?? -1,
      });
    for (const q of form.schema.sections.flatMap((s) => s.items).filter((i) => isQuestion(i.type))) {
      cols.push({ key: q.id, label: q.title || "Pertanyaan tanpa judul", text: (r) => formatAnswer(q, r.answers[q.id]), question: q });
    }
    return cols;
  }, [form, rows]);

  const visible = useMemo(() => {
    if (!rows) return [];
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? rows.filter((r) => columns.some((c) => c.text(r).toLowerCase().includes(needle)))
      : rows.slice();
    const col = columns.find((c) => c.key === sort.key);
    if (col) {
      const collator = new Intl.Collator("id", { numeric: true, sensitivity: "base" });
      filtered.sort((a, b) => {
        const d = col.sortValue ? col.sortValue(a) - col.sortValue(b) : collator.compare(col.text(a), col.text(b));
        return sort.desc ? -d : d;
      });
    }
    return filtered;
  }, [rows, columns, query, sort]);

  if (error) return <p className="p-8 text-red-600">{error}</p>;
  if (!form || !rows)
    return (
      <div className="min-h-screen">
        <div className="h-[100px] bg-white shadow-sm" />
        <div className="m-4 h-64 animate-pulse rounded-lg bg-white" />
      </div>
    );

  const toggleSort = (key: string) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: false }));

  return (
    <div className="flex h-dvh flex-col" style={themeStyle(form.theme)}>
      <EditorHeader
        id={id}
        title={form.title}
        tab="sheet"
        responseCount={total}
        actions={
          form.status === "published" && (
            <a className="icon-btn" href={`/f/${form.slug}`} target="_blank" rel="noreferrer" aria-label="Pratinjau" title="Pratinjau">
              <Eye size={20} />
            </a>
          )
        }
      />

      {total === 0 ? (
        <div className="m-3 card flex flex-col items-center py-12 text-center sm:mx-auto sm:mt-6 sm:w-[770px]">
          <Inbox size={48} strokeWidth={1.2} className="text-gray-300" />
          <p className="mt-4">Belum ada respons</p>
          <p className="mt-1 text-sm text-[var(--muted)]">Respons akan muncul di sini sebagai tabel.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] bg-white px-3 py-2 sm:px-4">
            <label className="relative w-full max-w-xs">
              <Search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
              <input
                type="search"
                className="select w-full pl-8"
                placeholder="Cari di semua kolom"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Cari respons"
              />
            </label>
            <span className="text-sm text-[var(--muted)]" aria-live="polite">
              {query ? `${visible.length} dari ${rows.length} respons` : `${rows.length} respons`}
              {total > rows.length && ` (ditampilkan ${rows.length} dari ${total}; unduh Excel untuk semuanya)`}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-auto bg-white">
            <table className="border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 top-0 z-20 w-12 border-b border-r border-[var(--line)] bg-[#f8f9fa] px-2 py-2 text-right font-normal text-[var(--muted)]">
                    #
                  </th>
                  {columns.map((c) => {
                    const active = sort.key === c.key;
                    return (
                      <th
                        key={c.key}
                        scope="col"
                        aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}
                        className="sticky top-0 z-10 min-w-40 max-w-80 border-b border-r border-[var(--line)] bg-[#f8f9fa] p-0 text-left align-bottom font-medium"
                      >
                        <button
                          className="flex w-full items-start gap-1 px-3 py-2 text-left hover:bg-black/5"
                          onClick={() => toggleSort(c.key)}
                          title={`Urutkan menurut ${c.label}`}
                        >
                          <span className="line-clamp-2 flex-1">{c.label}</span>
                          {active &&
                            (sort.desc ? <ArrowDown size={14} className="mt-0.5 shrink-0" /> : <ArrowUp size={14} className="mt-0.5 shrink-0" />)}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visible.map((r, i) => (
                  <tr key={r.id} className="group">
                    <th scope="row" className="sticky left-0 z-10 border-b border-r border-[var(--line)] bg-[#f8f9fa] px-2 py-2 text-right align-top font-normal text-[var(--muted)]">
                      {i + 1}
                    </th>
                    {columns.map((c) => {
                      const files = c.question ? r.answers[c.key]?.files : undefined;
                      const text = c.text(r);
                      return (
                        <td key={c.key} className="max-w-80 border-b border-r border-[var(--line)] px-3 py-2 align-top group-hover:bg-[color-mix(in_srgb,var(--brand)_4%,white)]">
                          {files?.length ? (
                            <FileLinks formId={id} keys={files} />
                          ) : (
                            <span className="line-clamp-3 whitespace-pre-line break-words" title={text.length > 60 ? text : undefined}>
                              {text}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length === 0 && <p className="p-6 text-sm text-[var(--muted)]">Tidak ada respons yang cocok dengan &ldquo;{query}&rdquo;.</p>}
          </div>
        </>
      )}
    </div>
  );
}
