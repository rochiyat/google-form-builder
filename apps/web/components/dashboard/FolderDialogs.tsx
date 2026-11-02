"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Folder as FolderIcon, FolderPlus, Home } from "lucide-react";
import type { Folder, FormSummary } from "@/lib/api";
import { Dialog } from "@/components/ui/Dialog";

export const FOLDER_NAME_MAX = 100;

/** Dialog nama folder: membuat folder baru atau mengganti nama. */
export function FolderNameDialog({
  open,
  title,
  initial = "",
  confirmLabel,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  initial?: string;
  confirmLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initial);
    setError(null);
  }, [open, initial]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Nama folder wajib diisi.");
    setBusy(true);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <form onSubmit={submit}>
        <input
          autoFocus
          className="select w-full text-base"
          aria-label="Nama folder"
          placeholder="Folder tanpa judul"
          maxLength={FOLDER_NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
        />
        {error && <p className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="btn btn-text" onClick={onClose}>
            Batal
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim()}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** "Pindahkan ke": pilih folder tujuan, keluarkan dari folder, atau buat folder baru. */
export function MoveDialog({
  form,
  folders,
  onMove,
  onNewFolder,
  onClose,
}: {
  form: FormSummary | null;
  folders: Folder[];
  onMove: (form: FormSummary, folderId: string | null) => void;
  onNewFolder: () => void;
  onClose: () => void;
}) {
  const current = form?.folderId ?? null;
  const option = (id: string | null, label: string, icon: React.ReactNode) => (
    <li key={id ?? "root"}>
      <button
        className="flex w-full items-center gap-3 rounded px-3 py-2.5 text-left text-sm text-[var(--text)] hover:bg-[#f1f3f4] disabled:opacity-50"
        disabled={id === current}
        onClick={() => {
          if (form) onMove(form, id);
          onClose();
        }}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {id === current && <span className="text-xs text-[var(--muted)]">Lokasi saat ini</span>}
      </button>
    </li>
  );

  return (
    <Dialog
      open={!!form}
      title={`Pindahkan "${form?.title || "Formulir tanpa judul"}"`}
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-text mr-auto" onClick={onNewFolder}>
            <FolderPlus size={18} /> Folder baru
          </button>
          <button className="btn btn-text" onClick={onClose}>
            Batal
          </button>
        </>
      }
    >
      <ul className="-mx-3 max-h-72 overflow-y-auto">
        {option(null, "Formulir saya (tanpa folder)", <Home size={20} className="shrink-0 text-[var(--muted)]" />)}
        {folders.map((f) => option(f.id, f.name, <FolderIcon size={20} className="shrink-0 text-[var(--muted)]" />))}
      </ul>
      {!folders.length && <p className="mt-2">Belum ada folder. Buat folder baru untuk mengelompokkan formulir.</p>}
    </Dialog>
  );
}
