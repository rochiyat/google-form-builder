"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  EllipsisVertical,
  Eye,
  FileSpreadsheet,
  FileText,
  Inbox,
  LoaderCircle,
  Mail,
  Sheet,
  Trash2,
} from "lucide-react";
import { OTHER, isQuestion, type Answer, type Item } from "@formbuilder/form-schema";
import { api, ApiError, type EditableForm, type ExportJob, type ResponseRow, type Stat } from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { Menu } from "@/components/ui/Menu";
import { Snackbar } from "@/components/ui/Snackbar";
import { fileNameOf } from "@/lib/upload";
import { themeStyle } from "@/lib/theme";
import { EditorHeader } from "./EditorHeader";

const timeFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" });

export function Responses({ id }: { id: string }) {
  const [form, setForm] = useState<EditableForm | null>(null);
  const [rows, setRows] = useState<ResponseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Stat[]>([]);
  const [tab, setTab] = useState<"summary" | "individual">("summary");
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  // "all" = hapus semua respons; selain itu ID satu respons.
  const [toDelete, setToDelete] = useState<string | null>(null);

  const loadResponses = useCallback(
    () =>
      Promise.all([
        api<{ responses: ResponseRow[]; total: number }>(`/forms/${id}/responses?limit=200`),
        api<{ stats: Stat[] }>(`/forms/${id}/summary`),
      ]).then(([r, s]) => {
        setRows(r.responses);
        setTotal(r.total);
        setStats(s.stats);
      }),
    [id],
  );

  useEffect(() => {
    Promise.all([api<EditableForm>(`/forms/${id}`).then(setForm), loadResponses()]).catch((e) => setError(e.message));
  }, [id, loadResponses]);

  async function removeResponses(target: string) {
    try {
      const path = target === "all" ? `/forms/${id}/responses` : `/forms/${id}/responses/${target}`;
      const { deleted } = await api<{ deleted: number }>(path, { method: "DELETE" });
      await loadResponses();
      setIndex((i) => Math.max(0, Math.min(i, rows.length - deleted - 1)));
      setToast(deleted === 1 ? "Respons dihapus" : `${deleted} respons dihapus`);
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  // Catatan: label diambil dari draft terbaru. Untuk akurasi penuh, ambil skema per version_id.
  const questions = useMemo(
    () => form?.schema.sections.flatMap((s) => s.items).filter((i) => isQuestion(i.type)) ?? [],
    [form],
  );
  const count = (q: string, o: string) => stats.find((s) => s.questionId === q && s.optionId === o)?.count ?? 0;

  function exportCsv() {
    const head = ["Waktu", "Email", ...questions.map((q) => q.title)];
    const body = rows.map((r) => [
      new Date(r.submittedAt).toLocaleString("id-ID"),
      r.email ?? "",
      ...questions.map((q) => formatAnswer(q, r.answers[q.id])),
    ]);
    const csv = [head, ...body].map((l) => l.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: `${form?.title ?? "respons"}.csv` }).click();
    URL.revokeObjectURL(url);
  }

  // Export XLSX dibuat worker di latar; tunggu sampai selesai lalu unduh.
  async function exportXlsx() {
    setExporting(true);
    try {
      let job = await api<ExportJob>(`/forms/${id}/exports`, { method: "POST" });
      const deadline = Date.now() + 120_000;
      while (job.status === "pending") {
        if (Date.now() > deadline) throw new Error("Export masih diproses. Coba lagi beberapa saat lagi.");
        await new Promise((r) => setTimeout(r, 1500));
        job = await api<ExportJob>(`/forms/${id}/exports/${job.id}`);
      }
      if (job.status === "failed") throw new Error(job.error ?? "Export gagal.");
      window.location.href = `/api/forms/${id}/exports/${job.id}/file`;
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const patchRow = (rid: string, patch: Partial<ResponseRow>) =>
    setRows((rs) => rs.map((r) => (r.id === rid ? { ...r, ...patch } : r)));

  async function saveGrade(r: ResponseRow, qid: string, points: number) {
    if (r.grades[qid] === points) return;
    try {
      const { score } = await api<{ score: number }>(`/forms/${id}/responses/${r.id}/grades`, {
        method: "PATCH",
        body: JSON.stringify({ grades: { [qid]: points } }),
      });
      patchRow(r.id, { score, grades: { ...r.grades, [qid]: points } });
    } catch (e) {
      setToast(e instanceof ApiError && e.fields ? Object.values(e.fields).join("; ") : (e as Error).message);
    }
  }

  /** Rilis nilai ke email responden; ids kosong = semua yang belum dirilis. */
  async function release(ids: string[]) {
    try {
      const { released } = await api<{ released: number }>(`/forms/${id}/scores/release`, {
        method: "POST",
        body: JSON.stringify({ responseIds: ids }),
      });
      const now = new Date().toISOString();
      setRows((rs) =>
        rs.map((r) => ((!ids.length || ids.includes(r.id)) && r.email && r.score !== null && !r.scoreReleasedAt ? { ...r, scoreReleasedAt: now } : r)),
      );
      setToast(released ? `Nilai dirilis ke ${released} responden` : "Tidak ada nilai baru untuk dirilis");
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  if (error) return <p className="p-8 text-red-600">{error}</p>;
  if (!form)
    return (
      <div className="min-h-screen">
        <div className="h-[100px] bg-white shadow-sm" />
        <div className="mx-auto mt-6 max-w-[770px] space-y-3 px-2 sm:px-4">
          <div className="h-32 animate-pulse rounded-lg bg-white" />
          <div className="h-48 animate-pulse rounded-lg bg-white" />
        </div>
      </div>
    );

  const row = rows[index];
  const canGrade = form.role !== "viewer";
  const unreleased = rows.filter((r) => r.email && r.score !== null && !r.scoreReleasedAt).length;

  return (
    <div className="min-h-screen" style={themeStyle(form.theme)}>
      <EditorHeader
        id={id}
        title={form.title}
        tab="responses"
        responseCount={total}
        actions={
          form.status === "published" && (
            <a className="icon-btn" href={`/f/${form.slug}`} target="_blank" rel="noreferrer" aria-label="Pratinjau" title="Pratinjau">
              <Eye size={20} />
            </a>
          )
        }
      />

      <main className="mx-auto max-w-[770px] space-y-3 px-2 py-3 sm:px-4 sm:py-6">
        <div className="card pb-0 sm:pb-0">
          <div className="flex items-center gap-2">
            <h2 className="flex-1 text-2xl sm:text-[28px]">{total} respons</h2>
            <Menu
              align="right"
              trigger={({ toggle }) => (
                <button className="icon-btn" onClick={toggle} disabled={!rows.length || exporting} aria-label="Unduh respons" title="Unduh respons">
                  {exporting ? <LoaderCircle size={20} className="animate-spin" /> : <Download size={20} />}
                </button>
              )}
            >
              {(close) => (
                <>
                  <button className="menu-item" onClick={() => (close(), void exportXlsx())}>
                    <FileSpreadsheet size={18} className="text-[var(--muted)]" /> Excel (.xlsx)
                  </button>
                  <button className="menu-item" onClick={() => (close(), exportCsv())}>
                    <Sheet size={18} className="text-[var(--muted)]" /> CSV
                  </button>
                </>
              )}
            </Menu>
            {canGrade && (
              <Menu
                align="right"
                trigger={({ toggle }) => (
                  <button className="icon-btn" onClick={toggle} disabled={!rows.length} aria-label="Opsi respons lainnya" title="Lainnya">
                    <EllipsisVertical size={20} />
                  </button>
                )}
              >
                {(close) => (
                  <button className="menu-item" onClick={() => (close(), setToDelete("all"))}>
                    <Trash2 size={18} className="text-[var(--muted)]" /> Hapus semua respons
                  </button>
                )}
              </Menu>
            )}
          </div>
          {canGrade && form.settings.isQuiz && form.settings.releaseScore === "manual" && unreleased > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-[color-mix(in_srgb,var(--brand)_8%,white)] px-3 py-2 text-sm">
              <span className="flex-1">{unreleased} nilai belum dirilis.</span>
              <button className="btn btn-primary h-8" onClick={() => release([])}>
                <Mail size={16} /> Rilis semua nilai
              </button>
            </div>
          )}
          <nav className="mt-4 flex justify-center text-sm font-medium" aria-label="Tampilan respons">
            {(["summary", "individual"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t}
                className={`relative px-4 pb-3 pt-1 sm:px-6 ${tab === t
                  ? "text-[var(--brand)] after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:rounded-t-full after:bg-[var(--brand)]"
                  : "text-[var(--muted)] hover:text-[var(--text)]"}`}>
                {t === "summary" ? "Ringkasan" : "Individual"}
              </button>
            ))}
          </nav>
        </div>

        {total === 0 && (
          <div className="card flex flex-col items-center py-12 text-center">
            <Inbox size={48} strokeWidth={1.2} className="text-gray-300" />
            <p className="mt-4">Menunggu respons</p>
            <p className="mt-1 text-sm text-[var(--muted)]">
              {form.status === "published" ? "Bagikan link formulir untuk mulai mengumpulkan respons." : "Publikasikan formulir terlebih dahulu."}
            </p>
          </div>
        )}

        {total > 0 && tab === "summary" &&
          questions.map((q) => {
            const answered = count(q.id, "");
            const opts = [...(q.options ?? []), ...(q.hasOther ? [{ id: OTHER, label: "Lainnya" }] : [])];
            const scale = q.scale
              ? Array.from({ length: q.scale.max - (q.type === "rating" ? 1 : q.scale.min) + 1 }, (_, i) => {
                  const n = String((q.type === "rating" ? 1 : q.scale!.min) + i);
                  return { id: n, label: n };
                })
              : [];
            const bars = opts.length ? opts : scale;
            return (
              <section key={q.id} className="card">
                <h3 className="text-base">{q.title}</h3>
                <p className="mb-5 text-xs text-[var(--muted)]">{answered} jawaban</p>
                {bars.length ? (
                  <div className="space-y-3">
                    {bars.map((o) => {
                      const c = count(q.id, o.id);
                      const pct = answered ? Math.round((c / answered) * 100) : 0;
                      return (
                        <div key={o.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[10rem_1fr_5rem]">
                          <span className="truncate" title={o.label}>{o.label}</span>
                          <span className="text-right text-[var(--muted)] sm:order-last">{c} ({pct}%)</span>
                          <div className="col-span-2 h-6 overflow-hidden rounded bg-black/5 sm:col-span-1">
                            <div className="h-full rounded bg-[var(--brand)] transition-[width]" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <ul className="max-h-72 space-y-1.5 overflow-auto text-sm">
                    {rows.filter((r) => r.answers[q.id]).slice(0, 50).map((r) => (
                      <li key={r.id} className="rounded bg-[#f8f9fa] px-3 py-2 break-words">
                        {r.answers[q.id].files ? <FileLinks formId={id} keys={r.answers[q.id].files!} /> : formatAnswer(q, r.answers[q.id])}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}

        {total > 0 && tab === "individual" && row && (
          <>
            <div className="card flex items-center gap-2 py-2 sm:py-2">
              <span className="flex-1" />
              <button className="icon-btn" onClick={() => setIndex((i) => i - 1)} disabled={index === 0} aria-label="Respons sebelumnya">
                <ChevronLeft size={20} />
              </button>
              <span className="text-sm">
                {index + 1} dari {rows.length}
              </span>
              <button className="icon-btn" onClick={() => setIndex((i) => i + 1)} disabled={index >= rows.length - 1} aria-label="Respons berikutnya">
                <ChevronRight size={20} />
              </button>
              <span className="flex flex-1 justify-end">
                {canGrade && (
                  <button className="icon-btn" onClick={() => setToDelete(row.id)} aria-label="Hapus respons ini" title="Hapus respons">
                    <Trash2 size={20} />
                  </button>
                )}
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-[var(--line)] bg-white">
              <div className="h-2.5 bg-[var(--brand)]" />
              <div className="p-4 sm:p-6">
                <p className="text-xl">{form.title}</p>
                <p className="mt-2 text-sm text-[var(--muted)]">
                  Dikirim {timeFmt.format(new Date(row.submittedAt))}
                  {row.updatedAt && <> · diedit {timeFmt.format(new Date(row.updatedAt))}</>}
                  {row.email && <> · {row.email}</>}
                </p>
                {row.maxScore !== null && (
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <p className="text-sm font-medium">Skor: {row.score} / {row.maxScore}</p>
                    {row.scoreReleasedAt ? (
                      <span className="text-xs text-[var(--muted)]">Nilai sudah dirilis</span>
                    ) : (
                      row.email && canGrade && (
                        <button className="btn btn-outline h-8" onClick={() => release([row.id])}>
                          <Mail size={16} /> Rilis nilai
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            </div>
            {questions.map((q) => {
              const a = formatAnswer(q, row.answers[q.id]);
              const files = row.answers[q.id]?.files;
              return (
                <div key={q.id} className="card">
                  <div className="flex items-start gap-3">
                    <p className="min-w-0 flex-1 text-base">{q.title}</p>
                    {row.maxScore !== null && q.quiz && row.answers[q.id] && !canGrade && (
                      <span className="shrink-0 text-sm text-[var(--muted)]">
                        {row.grades?.[q.id] ?? 0} / {q.quiz.points}
                      </span>
                    )}
                    {row.maxScore !== null && q.quiz && row.answers[q.id] && canGrade && (
                      <GradeInput
                        key={`${row.id}-${q.id}`}
                        value={row.grades?.[q.id] ?? 0}
                        max={q.quiz.points}
                        onCommit={(p) => saveGrade(row, q.id, p)}
                      />
                    )}
                  </div>
                  {files?.length ? (
                    <div className="mt-3"><FileLinks formId={id} keys={files} /></div>
                  ) : (
                    <p className={`mt-3 border-b border-dotted border-gray-300 pb-2 text-sm break-words ${a ? "" : "text-[var(--muted)]"}`}>
                      {a || "Tidak dijawab"}
                    </p>
                  )}
                </div>
              );
            })}
          </>
        )}
      </main>
      <ConfirmDialog
        open={!!toDelete}
        title={toDelete === "all" ? "Hapus semua respons?" : "Hapus respons ini?"}
        message={
          toDelete === "all"
            ? `${total} respons beserta file yang diunggah responden akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.`
            : "Respons ini beserta file yang diunggah akan dihapus permanen. Tindakan ini tidak bisa dibatalkan."
        }
        confirmLabel="Hapus"
        onConfirm={() => toDelete && removeResponses(toDelete)}
        onClose={() => setToDelete(null)}
      />
      <Snackbar message={toast} onClose={closeToast} />
    </div>
  );
}

function formatAnswer(q: Item, a?: Answer): string {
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

/** Poin satu jawaban; disimpan saat fokus keluar atau Enter. */
function GradeInput({ value, max, onCommit }: { value: number; max: number; onCommit: (p: number) => void }) {
  const [v, setV] = useState(String(value));
  const commit = () => {
    const n = Math.trunc(Number(v));
    if (v.trim() === "" || !Number.isFinite(n) || n < 0 || n > max) return setV(String(value));
    onCommit(n);
  };
  return (
    <label className="flex shrink-0 items-center gap-1 text-sm text-[var(--muted)]">
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        className={`field w-14 text-center ${value === max ? "text-green-700" : "text-[var(--text)]"}`}
        value={v}
        aria-label="Poin"
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      / {max}
    </label>
  );
}

function FileLinks({ formId, keys }: { formId: string; keys: string[] }) {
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
