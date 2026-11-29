"use client";

import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { UserPlus } from "lucide-react";
import { Snackbar } from "@/components/ui/Snackbar";
import { CollaboratorsDialog } from "./CollaboratorsDialog";
import { UserMenu } from "@/components/auth/UserMenu";
import { AppLogo } from "@/components/ui/AppLogo";

export type EditorTab = "questions" | "responses" | "settings" | "sheet";

type Props = {
  id: string;
  title: string;
  tab: EditorTab;
  /** Indikator status simpan, tampil di samping judul. */
  status?: ReactNode;
  /** Tombol aksi di kanan atas (sebelum avatar). */
  actions?: ReactNode;
  responseCount?: number;
};

export function EditorHeader({ id, title, tab, status, actions, responseCount }: Props) {
  const [sharing, setSharing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const tabs: { key: EditorTab; label: string; href: string }[] = [
    { key: "questions", label: "Pertanyaan", href: `/forms/${id}/edit` },
    { key: "responses", label: "Respons", href: `/forms/${id}/responses` },
    { key: "settings", label: "Setelan", href: `/forms/${id}/edit?tab=settings` },
    { key: "sheet", label: "Spreadsheet", href: `/forms/${id}/sheet` },
  ];

  return (
    <header className="sticky top-0 z-20 bg-white shadow-[0_1px_2px_rgba(60,64,67,.15)]">
      <div className="flex h-14 items-center gap-1 px-1 sm:h-16 sm:gap-2 sm:px-3">
        <Link href="/forms" className="icon-btn h-11 w-11" aria-label="Kembali ke daftar formulir" title="Beranda Formbuilder">
          <AppLogo size={30} />
        </Link>
        <h1 className="min-w-0 truncate text-base sm:text-lg">{title || "Formulir tanpa judul"}</h1>
        {status}
        <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          <button className="icon-btn" onClick={() => setSharing(true)} aria-label="Kolaborator" title="Tambahkan kolaborator">
            <UserPlus size={20} />
          </button>
          {actions}
          <span className="ml-1">
            <UserMenu />
          </span>
        </div>
      </div>
      <nav className="flex justify-center text-sm font-medium" aria-label="Bagian editor">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <Link
              key={t.key}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`relative px-3 pb-2.5 pt-1 transition-colors sm:px-5 ${
                active
                  ? "text-[var(--brand)] after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:rounded-t-full after:bg-[var(--brand)]"
                  : "text-[var(--muted)] hover:text-[var(--text)]"
              }`}
            >
              {t.label}
              {t.key === "responses" && responseCount !== undefined && responseCount > 0 && (
                <span className="ml-1.5 rounded-full bg-[var(--brand)] px-1.5 py-0.5 text-[11px] text-white">
                  {responseCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <CollaboratorsDialog formId={id} open={sharing} onClose={() => setSharing(false)} notify={setToast} />
      <Snackbar message={toast} onClose={closeToast} />
    </header>
  );
}
