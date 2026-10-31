"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, X } from "lucide-react";
import { api, ApiError, getMe, type Collaborator, type Collaborators } from "@/lib/api";
import { Dialog } from "@/components/ui/Dialog";

const ROLE_LABEL: Record<Collaborator["role"], string> = { owner: "Pemilik", editor: "Editor", viewer: "Pelihat" };

type Props = { formId: string; open: boolean; onClose: () => void; notify: (msg: string) => void };

/** "Tambahkan kolaborator": undang lewat email, ubah peran, atau cabut akses. */
export function CollaboratorsDialog({ formId, open, onClose, notify }: Props) {
  const router = useRouter();
  const [data, setData] = useState<Collaborators | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    getMe().then((u) => setMe(u?.id ?? null));
    api<Collaborators>(`/forms/${formId}/collaborators`)
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, [open, formId]);

  const reload = () => api<Collaborators>(`/forms/${formId}/collaborators`).then(setData);

  async function invite(e: FormEvent) {
    e.preventDefault();
    if (!email.includes("@")) return setError("Masukkan alamat email yang valid.");
    setBusy(true);
    setError(null);
    try {
      await api(`/forms/${formId}/collaborators`, { method: "POST", body: JSON.stringify({ email, role }) });
      setEmail("");
      await reload();
      notify("Akses diberikan. Undangan dikirim lewat email.");
    } catch (err) {
      setError(err instanceof ApiError && err.status === 400 ? "Email tidak valid atau sudah menjadi pemilik." : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(p: Collaborator, next: string) {
    try {
      await api(`/forms/${formId}/collaborators/${p.userId}`, { method: "PATCH", body: JSON.stringify({ role: next }) });
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(p: Collaborator) {
    try {
      await api(`/forms/${formId}/collaborators/${p.userId}`, { method: "DELETE" });
      if (p.userId === me) {
        onClose();
        router.push("/forms"); // akses sendiri sudah dicabut
        return;
      }
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const manage = !!data?.canManage;

  return (
    <Dialog
      open={open}
      title="Kolaborator"
      onClose={onClose}
      actions={
        <button className="btn btn-primary" onClick={onClose}>
          Selesai
        </button>
      }
    >
      {manage && (
        <form onSubmit={invite} className="mb-4 flex flex-col gap-2 sm:flex-row">
          <input
            type="email"
            className="field min-w-0 flex-1"
            placeholder="Tambahkan email"
            aria-label="Email kolaborator"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <div className="flex gap-2">
            <select className="select" aria-label="Peran" value={role} onChange={(e) => setRole(e.target.value as "editor" | "viewer")}>
              <option value="editor">Editor</option>
              <option value="viewer">Pelihat</option>
            </select>
            <button className="btn btn-primary" disabled={busy || !email}>
              {busy ? <LoaderCircle size={18} className="animate-spin" /> : "Kirim"}
            </button>
          </div>
        </form>
      )}
      {error && <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">{error}</p>}
      {!data && !error && <p className="text-sm text-[var(--muted)]">Memuat…</p>}
      <ul className="-mx-2 max-h-72 overflow-y-auto">
        {data?.people.map((p) => (
          <li key={p.userId} className="flex items-center gap-3 rounded px-2 py-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--brand)] text-sm font-medium uppercase text-white">
              {p.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.avatarUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                (p.name || p.email)[0]
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">
                {p.name || p.email}
                {p.userId === me && <span className="text-[var(--muted)]"> (Anda)</span>}
              </span>
              {p.name && <span className="block truncate text-xs text-[var(--muted)]">{p.email}</span>}
            </span>
            {p.role === "owner" || !manage ? (
              <span className="text-sm text-[var(--muted)]">{ROLE_LABEL[p.role]}</span>
            ) : (
              <select className="select py-1" aria-label={`Peran ${p.email}`} value={p.role} onChange={(e) => changeRole(p, e.target.value)}>
                <option value="editor">Editor</option>
                <option value="viewer">Pelihat</option>
              </select>
            )}
            {p.role !== "owner" && (manage || p.userId === me) && (
              <button
                className="icon-btn h-9 w-9 shrink-0"
                onClick={() => remove(p)}
                aria-label={p.userId === me ? "Keluar dari formulir ini" : `Cabut akses ${p.email}`}
                title={p.userId === me ? "Keluar dari formulir ini" : "Cabut akses"}
              >
                <X size={18} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-[var(--muted)]">
        Editor dapat mengubah pertanyaan, setelan, dan menilai respons. Pelihat hanya dapat melihat formulir dan respons. Hanya pemilik yang
        dapat mengatur akses dan menghapus formulir.
      </p>
    </Dialog>
  );
}
