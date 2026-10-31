"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  EllipsisVertical,
  ExternalLink,
  FileText,
  LayoutGrid,
  List,
  MessageSquareText,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { defaultSettings, defaultTheme, emptyForm } from "@formbuilder/form-schema";
import { api, type FormSummary } from "@/lib/api";
import { UserMenu } from "@/components/auth/UserMenu";
import { AppLogo } from "@/components/ui/AppLogo";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { Menu } from "@/components/ui/Menu";
import { Snackbar } from "@/components/ui/Snackbar";

type View = "grid" | "list";
const VIEW_KEY = "fb.forms.view";

const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" });

export default function FormsPage() {
  const router = useRouter();
  const [forms, setForms] = useState<FormSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("grid");
  const [toDelete, setToDelete] = useState<FormSummary | null>(null);

  useEffect(() => {
    api<{ forms: FormSummary[] }>("/forms")
      .then((r) => setForms(r.forms))
      .catch((e) => setError(e.message));
    try {
      if (localStorage.getItem(VIEW_KEY) === "list") setView("list");
    } catch {
      // Penyimpanan browser tidak tersedia; pakai tampilan bawaan.
    }
  }, []);

  function changeView(v: View) {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Abaikan: preferensi tampilan hanya kenyamanan.
    }
  }

  async function create() {
    setCreating(true);
    try {
      const { id } = await api<{ id: string }>("/forms", {
        method: "POST",
        body: JSON.stringify({
          title: "Formulir tanpa judul",
          schema: emptyForm(),
          settings: defaultSettings(),
          theme: defaultTheme(),
        }),
      });
      router.push(`/forms/${id}/edit`);
    } catch (e) {
      setToast((e as Error).message);
      setCreating(false);
    }
  }

  async function remove(f: FormSummary) {
    try {
      await api(`/forms/${f.id}`, { method: "DELETE" });
      setForms((fs) => fs?.filter((x) => x.id !== f.id) ?? null);
      setToast(`"${f.title}" dipindahkan ke sampah`);
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? forms?.filter((f) => f.title.toLowerCase().includes(q)) : forms;
  }, [forms, query]);

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-white">
        <div className="flex h-16 items-center gap-2 px-2 sm:gap-4 sm:px-4">
          <Link href="/forms" className="flex shrink-0 items-center gap-2 rounded-full px-2 py-1">
            <AppLogo size={36} />
            <span className="hidden text-[22px] text-[var(--muted)] sm:inline">Formbuilder</span>
          </Link>
          <label className="mx-auto flex h-12 min-w-0 flex-1 items-center gap-2 rounded-lg bg-[#f1f3f4] px-3 transition focus-within:bg-white focus-within:shadow-md md:max-w-2xl">
            <Search size={20} className="shrink-0 text-[var(--muted)]" />
            <span className="sr-only">Telusuri formulir</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Telusuri"
              className="min-w-0 flex-1 bg-transparent text-base outline-none"
            />
            {query && (
              <button className="icon-btn h-8 w-8" onClick={() => setQuery("")} aria-label="Hapus penelusuran">
                <X size={18} />
              </button>
            )}
          </label>
          <UserMenu />
        </div>
      </header>

      {!query && (
        <section className="bg-[#f1f3f4] py-5 sm:py-6">
          <div className="mx-auto max-w-[880px] px-4">
            <h2 className="mb-3 text-base text-[var(--text)]">Mulai formulir baru</h2>
            <button
              onClick={create}
              disabled={creating}
              className="group w-32 text-left disabled:opacity-60 sm:w-40"
              aria-label="Buat formulir kosong"
            >
              <span className="flex aspect-[4/3] items-center justify-center rounded border border-[var(--line)] bg-white transition group-hover:border-[var(--brand)]">
                <Plus size={56} strokeWidth={1.5} className="text-[var(--brand)]" />
              </span>
              <span className="mt-2 block text-sm font-medium">{creating ? "Membuat…" : "Formulir kosong"}</span>
            </button>
          </div>
        </section>
      )}

      <main className="mx-auto max-w-[880px] px-4 py-5 sm:py-6">
        <div className="mb-3 flex items-center">
          <h2 className="flex-1 text-base font-medium">
            {query ? `Hasil untuk "${query}"` : "Formulir terbaru"}
          </h2>
          <button
            className="icon-btn"
            onClick={() => changeView(view === "grid" ? "list" : "grid")}
            aria-label={view === "grid" ? "Tampilan daftar" : "Tampilan petak"}
            title={view === "grid" ? "Tampilan daftar" : "Tampilan petak"}
          >
            {view === "grid" ? <List size={20} /> : <LayoutGrid size={20} />}
          </button>
        </div>

        {error && <p className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {!forms && !error && <Skeleton view={view} />}
        {shown?.length === 0 && (
          <div className="flex flex-col items-center py-16 text-center text-[var(--muted)]">
            <FileText size={56} strokeWidth={1.2} className="text-gray-300" />
            <p className="mt-4">{query ? "Tidak ada formulir yang cocok." : "Belum ada formulir."}</p>
            {!query && <p className="mt-1 text-sm">Klik &quot;Formulir kosong&quot; di atas untuk memulai.</p>}
          </div>
        )}

        {shown && shown.length > 0 && view === "grid" && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4">
            {shown.map((f) => (
              <li
                key={f.id}
                className="relative rounded-md border border-[var(--line)] bg-white transition hover:border-[var(--brand)]"
              >
                <Link href={`/forms/${f.id}/edit`} className="block overflow-hidden rounded-t-md" aria-label={`Buka ${f.title}`}>
                  <Thumbnail />
                </Link>
                <div className="border-t border-[var(--line)] py-2 pl-3 pr-1">
                  <Link href={`/forms/${f.id}/edit`} className="block truncate pr-2 text-sm font-medium">
                    {f.title || "Formulir tanpa judul"}
                  </Link>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--muted)]">
                    <FileText size={16} className="shrink-0 text-[#7248b9]" />
                    <span className="min-w-0 flex-1 truncate">{dateFmt.format(new Date(f.updatedAt))}</span>
                    <FormMenu form={f} onDelete={() => setToDelete(f)} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {shown && shown.length > 0 && view === "list" && (
          <ul className="divide-y divide-[var(--line)]">
            <li className="hidden grid-cols-[1fr_8rem_7rem_8rem_2.5rem] items-center gap-4 px-2 pb-2 text-sm font-medium text-[var(--muted)] md:grid">
              <span>Judul</span>
              <span>Status</span>
              <span>Respons</span>
              <span>Diubah</span>
              <span />
            </li>
            {shown.map((f) => (
              <li
                key={f.id}
                className="grid grid-cols-[1fr_2.5rem] items-center gap-x-4 rounded px-2 py-2 hover:bg-[#f1f3f4] md:grid-cols-[1fr_8rem_7rem_8rem_2.5rem]"
              >
                <Link href={`/forms/${f.id}/edit`} className="flex min-w-0 items-center gap-3">
                  <FileText size={20} className="shrink-0 text-[#7248b9]" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{f.title || "Formulir tanpa judul"}</span>
                    <span className="block text-xs text-[var(--muted)] md:hidden">
                      {statusLabel(f)} · {f.responseCount} respons · {dateFmt.format(new Date(f.updatedAt))}
                    </span>
                  </span>
                </Link>
                <span className="hidden text-sm text-[var(--muted)] md:block">{statusLabel(f)}</span>
                <span className="hidden text-sm text-[var(--muted)] md:block">{f.responseCount}</span>
                <span className="hidden text-sm text-[var(--muted)] md:block">{dateFmt.format(new Date(f.updatedAt))}</span>
                <FormMenu form={f} onDelete={() => setToDelete(f)} />
              </li>
            ))}
          </ul>
        )}
      </main>

      <ConfirmDialog
        open={!!toDelete}
        title="Pindahkan ke sampah?"
        message={<>&quot;{toDelete?.title}&quot; akan dipindahkan ke sampah dan tidak lagi menerima respons.</>}
        confirmLabel="Pindahkan"
        onConfirm={() => toDelete && remove(toDelete)}
        onClose={() => setToDelete(null)}
      />
      <Snackbar message={toast} onClose={() => setToast(null)} />
    </div>
  );
}

const statusLabel = (f: FormSummary) => (f.status === "published" ? "Dipublikasikan" : "Draf");

function FormMenu({ form, onDelete }: { form: FormSummary; onDelete: () => void }) {
  return (
    <Menu
      trigger={({ toggle }) => (
        <button className="icon-btn h-9 w-9" onClick={toggle} aria-label={`Opsi untuk ${form.title}`}>
          <EllipsisVertical size={18} />
        </button>
      )}
    >
      {(close) => (
        <>
          <Link href={`/forms/${form.id}/responses`} className="menu-item" onClick={close}>
            <MessageSquareText size={18} className="text-[var(--muted)]" />
            Lihat respons ({form.responseCount})
          </Link>
          {form.status === "published" && (
            <a href={`/f/${form.slug}`} target="_blank" rel="noreferrer" className="menu-item" onClick={close}>
              <ExternalLink size={18} className="text-[var(--muted)]" />
              Buka formulir publik
            </a>
          )}
          <button
            className="menu-item"
            onClick={() => {
              close();
              onDelete();
            }}
          >
            <Trash2 size={18} className="text-[var(--muted)]" />
            Hapus
          </button>
        </>
      )}
    </Menu>
  );
}

/** Miniatur formulir: kartu judul dan dua kartu pertanyaan. */
function Thumbnail() {
  return (
    <div className="flex aspect-[4/3] flex-col gap-1.5 bg-[var(--brand-bg)] px-[18%] pt-4" aria-hidden="true">
      <div className="rounded-sm border-t-4 border-[var(--brand)] bg-white p-1.5">
        <div className="h-1.5 w-2/3 rounded bg-gray-300" />
        <div className="mt-1 h-1 w-1/2 rounded bg-gray-200" />
      </div>
      {[0, 1].map((i) => (
        <div key={i} className="rounded-sm bg-white p-1.5">
          <div className="h-1 w-3/4 rounded bg-gray-300" />
          <div className="mt-1.5 flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full border border-gray-300" />
            <span className="h-1 w-1/3 rounded bg-gray-200" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Skeleton({ view }: { view: View }) {
  if (view === "list")
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-12 animate-pulse rounded bg-gray-100" />
        ))}
      </div>
    );
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="aspect-[4/5] animate-pulse rounded-md bg-gray-100" />
      ))}
    </div>
  );
}
