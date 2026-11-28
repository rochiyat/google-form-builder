"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, EllipsisVertical, FileText, RotateCcw, Trash2 } from "lucide-react";
import { api, type TrashedForm } from "@/lib/api";
import { UserMenu } from "@/components/auth/UserMenu";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { Menu } from "@/components/ui/Menu";
import { Snackbar } from "@/components/ui/Snackbar";

const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" });
const DAY = 86_400_000;

/** Sampah: formulir yang dihapus pemiliknya, bisa dipulihkan. */
export default function TrashPage() {
  const [forms, setForms] = useState<TrashedForm[] | null>(null);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);
  // "all" = kosongkan Sampah; selain itu formulir yang akan dihapus permanen.
  const [toPurge, setToPurge] = useState<TrashedForm | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    api<{ forms: TrashedForm[]; retentionDays: number }>("/forms/trash")
      .then((r) => {
        setForms(r.forms);
        setRetentionDays(r.retentionDays);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function restore(f: TrashedForm) {
    setBusy(f.id);
    try {
      await api(`/forms/${f.id}/restore`, { method: "POST" });
      setForms((fs) => fs?.filter((x) => x.id !== f.id) ?? null);
      setToast(`"${f.title || "Formulir tanpa judul"}" dipulihkan`);
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function purge(target: TrashedForm | "all") {
    try {
      if (target === "all") {
        const { deleted } = await api<{ deleted: number }>("/forms/trash", { method: "DELETE" });
        setForms([]);
        setToast(`${deleted} formulir dihapus permanen`);
      } else {
        await api(`/forms/${target.id}/permanent`, { method: "DELETE" });
        setForms((fs) => fs?.filter((x) => x.id !== target.id) ?? null);
        setToast(`"${target.title || "Formulir tanpa judul"}" dihapus permanen`);
      }
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  const purgeDate = (f: TrashedForm) =>
    retentionDays === null ? null : dayFmt.format(new Date(new Date(f.deletedAt).getTime() + retentionDays * DAY));

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-white">
        <div className="flex h-16 items-center gap-2 px-2 sm:gap-4 sm:px-4">
          <Link href="/forms" className="icon-btn" aria-label="Kembali ke Formulir saya" title="Kembali">
            <ArrowLeft size={22} />
          </Link>
          <h1 className="flex flex-1 items-center gap-2 text-[22px]">
            <Trash2 size={22} className="text-[var(--muted)]" /> Sampah
          </h1>
          <UserMenu />
        </div>
      </header>

      <main className="mx-auto max-w-[880px] px-4 py-5 sm:py-6">
        <div className="mb-4 flex flex-wrap items-start gap-3">
          <p className="min-w-0 flex-1 basis-64 text-sm text-[var(--muted)]">
            Formulir di Sampah tidak menerima respons
            {retentionDays !== null && <> dan dihapus permanen otomatis setelah {retentionDays} hari</>}. Memulihkannya
            mengembalikan link publik, respons, dan kolaborator seperti sebelum dihapus.
          </p>
          {!!forms?.length && (
            <button className="btn btn-text shrink-0 text-[var(--danger)]" onClick={() => setToPurge("all")}>
              Kosongkan Sampah
            </button>
          )}
        </div>

        {error && <p className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {!forms && !error && (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded bg-gray-100" />
            ))}
          </div>
        )}
        {forms?.length === 0 && (
          <div className="flex flex-col items-center py-16 text-center text-[var(--muted)]">
            <Trash2 size={56} strokeWidth={1.2} className="text-gray-300" />
            <p className="mt-4">Sampah kosong.</p>
          </div>
        )}
        {forms && forms.length > 0 && (
          <ul className="divide-y divide-[var(--line)]">
            {forms.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-2 py-3">
                <FileText size={20} className="shrink-0 text-[var(--muted)]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{f.title || "Formulir tanpa judul"}</span>
                  <span className="block text-xs text-[var(--muted)]">
                    Dihapus {dateFmt.format(new Date(f.deletedAt))} · {f.responseCount} respons
                    {purgeDate(f) && <> · terhapus permanen {purgeDate(f)}</>}
                  </span>
                </span>
                <button className="btn btn-outline h-9 shrink-0" onClick={() => restore(f)} disabled={busy === f.id}>
                  <RotateCcw size={16} /> Pulihkan
                </button>
                <Menu
                  align="right"
                  trigger={({ toggle }) => (
                    <button className="icon-btn h-9 w-9 shrink-0" onClick={toggle} aria-label={`Opsi untuk ${f.title}`}>
                      <EllipsisVertical size={18} />
                    </button>
                  )}
                >
                  {(close) => (
                    <button className="menu-item" onClick={() => (close(), setToPurge(f))}>
                      <Trash2 size={18} className="text-[var(--muted)]" /> Hapus permanen
                    </button>
                  )}
                </Menu>
              </li>
            ))}
          </ul>
        )}
      </main>
      <ConfirmDialog
        open={!!toPurge}
        title={toPurge === "all" ? "Kosongkan Sampah?" : "Hapus permanen?"}
        message={
          toPurge === "all"
            ? `${forms?.length ?? 0} formulir di Sampah beserta semua respons dan file yang diunggah akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.`
            : `"${toPurge?.title || "Formulir tanpa judul"}" beserta ${toPurge?.responseCount ?? 0} respons dan file yang diunggah akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.`
        }
        confirmLabel="Hapus permanen"
        onConfirm={() => toPurge && purge(toPurge)}
        onClose={() => setToPurge(null)}
      />
      <Snackbar message={toast} onClose={closeToast} />
    </div>
  );
}
