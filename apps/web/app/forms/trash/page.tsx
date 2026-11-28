"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, FileText, RotateCcw, Trash2 } from "lucide-react";
import { api, type TrashedForm } from "@/lib/api";
import { UserMenu } from "@/components/auth/UserMenu";
import { Snackbar } from "@/components/ui/Snackbar";

const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Sampah: formulir yang dihapus pemiliknya, bisa dipulihkan. */
export default function TrashPage() {
  const [forms, setForms] = useState<TrashedForm[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    api<{ forms: TrashedForm[] }>("/forms/trash")
      .then((r) => setForms(r.forms))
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
        <p className="mb-4 text-sm text-[var(--muted)]">
          Formulir di Sampah tidak menerima respons. Memulihkannya mengembalikan link publik, respons, dan kolaborator
          seperti sebelum dihapus.
        </p>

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
                  </span>
                </span>
                <button className="btn btn-outline h-9 shrink-0" onClick={() => restore(f)} disabled={busy === f.id}>
                  <RotateCcw size={16} /> Pulihkan
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
      <Snackbar message={toast} onClose={closeToast} />
    </div>
  );
}
