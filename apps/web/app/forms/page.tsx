"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  Copy,
  EllipsisVertical,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  Pencil,
  ExternalLink,
  FileText,
  LayoutGrid,
  List,
  MessageSquareText,
  Plus,
  Search,
  Trash2,
  X,
  LogOut,
  Users,
} from "lucide-react";
import { api, getMe, type Folder, type FormSummary } from "@/lib/api";
import { TEMPLATES, type Template } from "@/lib/templates";
import { UserMenu } from "@/components/auth/UserMenu";
import { FolderNameDialog, MoveDialog } from "@/components/dashboard/FolderDialogs";
import { AppLogo } from "@/components/ui/AppLogo";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { Menu } from "@/components/ui/Menu";
import { Snackbar } from "@/components/ui/Snackbar";

type View = "grid" | "list";
const VIEW_KEY = "fb.forms.view";

const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" });

export default function FormsPage() {
  // ?folder= dibaca lewat useSearchParams, yang butuh batas Suspense.
  return (
    <Suspense>
      <Dashboard />
    </Suspense>
  );
}

type FolderDialog = { mode: "create"; moveForm?: FormSummary } | { mode: "rename"; folder: Folder };

function Dashboard() {
  const router = useRouter();
  const folderParam = useSearchParams().get("folder");
  const [forms, setForms] = useState<FormSummary[] | null>(null);
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [folderDialog, setFolderDialog] = useState<FolderDialog | null>(null);
  const [toMove, setToMove] = useState<FormSummary | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<Folder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [toastAction, setToastAction] = useState<{ label: string; onClick: () => void } | undefined>();
  const closeToast = useCallback(() => {
    setToast(null);
    setToastAction(undefined);
  }, []);
  const showToast = (message: string | null, action?: { label: string; onClick: () => void }) => {
    setToast(message);
    setToastAction(action);
  };
  const [creating, setCreating] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("grid");
  const [toDelete, setToDelete] = useState<FormSummary | null>(null);

  useEffect(() => {
    api<{ forms: FormSummary[] }>("/forms")
      .then((r) => setForms(r.forms))
      .catch((e) => setError(e.message));
    api<{ folders: Folder[] }>("/folders")
      .then((r) => setFolders(r.folders))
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

  // Folder yang sedang dibuka; folder yang tidak dikenal (dihapus, bukan milik user) = tampilan utama.
  const folder = folderParam ? (folders?.find((f) => f.id === folderParam) ?? null) : null;
  const openFolder = (id: string | null) => router.push(id ? `/forms?folder=${id}` : "/forms");

  const reloadForms = () =>
    api<{ forms: FormSummary[] }>("/forms")
      .then((r) => setForms(r.forms))
      .catch((e) => showToast((e as Error).message));

  const reloadFolders = () =>
    api<{ folders: Folder[] }>("/folders")
      .then((r) => setFolders(r.folders))
      .catch((e) => showToast((e as Error).message));

  async function create(t: Template) {
    setCreating(t.id);
    try {
      const { id } = await api<{ id: string }>("/forms", {
        method: "POST",
        body: JSON.stringify({ ...t.build(), folderId: folder?.id }),
      });
      router.push(`/forms/${id}/edit`);
    } catch (e) {
      showToast((e as Error).message);
      setCreating(null);
    }
  }

  // Kolaborator menghapus form dari daftarnya dengan mencabut aksesnya sendiri.
  async function leave(f: FormSummary) {
    try {
      const me = await getMe();
      if (!me) return;
      await api(`/forms/${f.id}/collaborators/${me.id}`, { method: "DELETE" });
      setForms((fs) => fs?.filter((x) => x.id !== f.id) ?? null);
      showToast(`Anda keluar dari "${f.title}"`);
    } catch (e) {
      showToast((e as Error).message);
    }
  }

  async function move(f: FormSummary, folderId: string | null) {
    try {
      await api(`/forms/${f.id}/folder`, { method: "PUT", body: JSON.stringify({ folderId }) });
      setForms((fs) => fs?.map((x) => (x.id === f.id ? { ...x, folderId } : x)) ?? null);
      const name = folderId ? folders?.find((d) => d.id === folderId)?.name : "Formulir saya";
      showToast(`"${f.title || "Formulir tanpa judul"}" dipindahkan ke ${name}`);
      void reloadFolders();
    } catch (e) {
      showToast((e as Error).message);
    }
  }

  async function saveFolder(name: string) {
    const d = folderDialog;
    if (d?.mode === "rename") {
      await api(`/folders/${d.folder.id}`, { method: "PATCH", body: JSON.stringify({ name }) });
      setFolders((fs) => fs?.map((x) => (x.id === d.folder.id ? { ...x, name } : x)) ?? null);
      return;
    }
    const created = await api<Folder>("/folders", { method: "POST", body: JSON.stringify({ name }) });
    setFolders((fs) => [...(fs ?? []), created].sort((a, b) => a.name.localeCompare(b.name, "id")));
    if (d?.moveForm) await move(d.moveForm, created.id);
    else showToast(`Folder "${name}" dibuat`);
  }

  async function removeFolder(d: Folder) {
    try {
      await api(`/folders/${d.id}`, { method: "DELETE" });
      setFolders((fs) => fs?.filter((x) => x.id !== d.id) ?? null);
      setForms((fs) => fs?.map((x) => (x.folderId === d.id ? { ...x, folderId: null } : x)) ?? null);
      showToast(`Folder "${d.name}" dihapus; formulir di dalamnya kembali ke Formulir saya`);
      if (folder?.id === d.id) openFolder(null);
    } catch (e) {
      showToast((e as Error).message);
    }
  }

  async function remove(f: FormSummary) {
    try {
      await api(`/forms/${f.id}`, { method: "DELETE" });
      setForms((fs) => fs?.filter((x) => x.id !== f.id) ?? null);
      showToast(`"${f.title}" dipindahkan ke sampah`, { label: "Urungkan", onClick: () => void restore(f) });
      void reloadFolders();
    } catch (e) {
      showToast((e as Error).message);
    }
  }

  async function restore(f: FormSummary) {
    try {
      await api(`/forms/${f.id}/restore`, { method: "POST" });
      await Promise.all([reloadForms(), reloadFolders()]);
      showToast(`"${f.title}" dipulihkan`);
    } catch (e) {
      showToast((e as Error).message);
    }
  }

  // Salinan dibuat di folder yang sama (milik pengguna ini) dan muncul di atas daftar.
  async function copy(f: FormSummary) {
    try {
      await api<{ id: string }>(`/forms/${f.id}/copy`, { method: "POST" });
      await Promise.all([reloadForms(), reloadFolders()]);
      showToast(`Salinan "${f.title || "Formulir tanpa judul"}" dibuat`);
    } catch (e) {
      showToast((e as Error).message);
    }
  }

  // Penelusuran mencakup semua formulir; tanpa penelusuran hanya isi folder yang dibuka
  // (atau formulir tanpa folder di tampilan utama).
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) return forms?.filter((f) => f.title.toLowerCase().includes(q));
    if (!folders) return null;
    return forms?.filter((f) => (f.folderId ?? null) === (folder?.id ?? null) || (!folder && !folders.some((d) => d.id === f.folderId)));
  }, [forms, folders, folder, query]);
  const folderName = (f: FormSummary) => folders?.find((d) => d.id === f.folderId)?.name;
  const menu = (f: FormSummary) => (
    <FormMenu
      form={f}
      onDelete={() => setToDelete(f)}
      onLeave={() => leave(f)}
      onMove={() => setToMove(f)}
      onCopy={() => copy(f)}
    />
  );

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
            <h2 className="mb-3 truncate text-base text-[var(--text)]">
              Mulai formulir baru{folder && <> di <b className="font-medium">{folder.name}</b></>}
            </h2>
            {/* Geser ke samping di layar sempit, seperti galeri template Google Forms. */}
            <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:gap-4">
              {TEMPLATES.map((t) => (
                <li key={t.id} className="shrink-0 snap-start">
                  <button
                    onClick={() => create(t)}
                    disabled={!!creating}
                    className="group w-32 text-left disabled:opacity-60 sm:w-40"
                    aria-label={`Buat formulir: ${t.name}`}
                  >
                    <span className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded border border-[var(--line)] bg-white transition group-hover:border-[var(--brand)]">
                      {t.id === "blank" ? (
                        <Plus size={56} strokeWidth={1.5} className="text-[var(--brand)]" />
                      ) : (
                        <TemplatePreview template={t} />
                      )}
                    </span>
                    <span className="mt-2 block truncate text-sm font-medium">{creating === t.id ? "Membuat…" : t.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <main className="mx-auto max-w-[880px] px-4 py-5 sm:py-6">
        {!query && !folder && folders && folders.length > 0 && (
          <section className="mb-6" aria-labelledby="folders-heading">
            <div className="mb-3 flex items-center">
              <h2 id="folders-heading" className="flex-1 text-base font-medium">
                Folder
              </h2>
              <button className="btn btn-text -mr-2" onClick={() => setFolderDialog({ mode: "create" })}>
                <FolderPlus size={18} /> Folder baru
              </button>
            </div>
            <ul className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3">
              {folders.map((d) => (
                <li key={d.id} className="flex items-center rounded-lg border border-[var(--line)] bg-white pr-1 transition hover:bg-[#f1f3f4]">
                  <Link href={`/forms?folder=${d.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4">
                    <FolderIcon size={22} className="shrink-0 text-[var(--muted)]" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{d.name}</span>
                      <span className="block text-xs text-[var(--muted)]">{d.formCount} formulir</span>
                    </span>
                  </Link>
                  <FolderMenu
                    folder={d}
                    onRename={() => setFolderDialog({ mode: "rename", folder: d })}
                    onDelete={() => setFolderToDelete(d)}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="mb-3 flex min-h-10 items-center gap-1">
          {!query && folder ? (
            <nav aria-label="Lokasi" className="flex min-w-0 flex-1 items-center gap-1 text-base">
              <Link href="/forms" className="shrink-0 rounded px-1 py-1 text-[var(--muted)] hover:bg-black/5">
                Formulir saya
              </Link>
              <ChevronRight size={18} className="shrink-0 text-[var(--muted)]" />
              <span className="truncate font-medium" aria-current="page">
                {folder.name}
              </span>
              <FolderMenu
                folder={folder}
                onRename={() => setFolderDialog({ mode: "rename", folder })}
                onDelete={() => setFolderToDelete(folder)}
              />
            </nav>
          ) : (
            <h2 className="flex-1 text-base font-medium">
              {query ? `Hasil untuk "${query}"` : folders?.length ? "Formulir tanpa folder" : "Formulir terbaru"}
            </h2>
          )}
          {!query && !folder && folders?.length === 0 && (
            <button className="icon-btn" onClick={() => setFolderDialog({ mode: "create" })} aria-label="Folder baru" title="Folder baru">
              <FolderPlus size={20} />
            </button>
          )}
          <Link href="/forms/trash" className="icon-btn" aria-label="Sampah" title="Sampah">
            <Trash2 size={20} />
          </Link>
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
            <p className="mt-4">
              {query ? "Tidak ada formulir yang cocok." : folder ? "Folder ini masih kosong." : "Belum ada formulir."}
            </p>
            {!query && (
              <p className="mt-1 text-sm">
                {folder
                  ? "Buat formulir dari template di atas, atau pindahkan formulir lewat menu ⋮ > Pindahkan ke."
                  : "Klik \"Formulir kosong\" di atas untuk memulai."}
              </p>
            )}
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
                    <FormIcon form={f} size={16} />
                    <span className="min-w-0 flex-1 truncate">
                      {query && folderName(f) ? folderName(f) : dateFmt.format(new Date(f.updatedAt))}
                    </span>
                    {menu(f)}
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
                  <FormIcon form={f} size={20} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{f.title || "Formulir tanpa judul"}</span>
                    <span className="block text-xs text-[var(--muted)] md:hidden">
                      {statusLabel(f)} · {f.responseCount} respons · {dateFmt.format(new Date(f.updatedAt))}
                      {f.role !== "owner" && <> · milik {f.ownerEmail}</>}
                    </span>
                    {query && folderName(f) && (
                      <span className="hidden truncate text-xs text-[var(--muted)] md:block">di {folderName(f)}</span>
                    )}
                  </span>
                </Link>
                <span className="hidden text-sm text-[var(--muted)] md:block">{statusLabel(f)}</span>
                <span className="hidden text-sm text-[var(--muted)] md:block">{f.responseCount}</span>
                <span className="hidden text-sm text-[var(--muted)] md:block">{dateFmt.format(new Date(f.updatedAt))}</span>
                {menu(f)}
              </li>
            ))}
          </ul>
        )}
      </main>

      <ConfirmDialog
        open={!!toDelete}
        title="Pindahkan ke sampah?"
        message={
          <>
            &quot;{toDelete?.title}&quot; akan dipindahkan ke sampah dan tidak lagi menerima respons. Anda bisa
            memulihkannya dari Sampah.
          </>
        }
        confirmLabel="Pindahkan"
        onConfirm={() => toDelete && remove(toDelete)}
        onClose={() => setToDelete(null)}
      />
      <ConfirmDialog
        open={!!folderToDelete}
        title="Hapus folder?"
        message={
          <>
            Folder &quot;{folderToDelete?.name}&quot; akan dihapus. Formulir di dalamnya tidak ikut terhapus dan kembali ke
            Formulir saya.
          </>
        }
        confirmLabel="Hapus"
        onConfirm={() => folderToDelete && removeFolder(folderToDelete)}
        onClose={() => setFolderToDelete(null)}
      />
      <MoveDialog
        form={toMove}
        folders={folders ?? []}
        onMove={move}
        onNewFolder={() => {
          setFolderDialog({ mode: "create", moveForm: toMove ?? undefined });
          setToMove(null);
        }}
        onClose={() => setToMove(null)}
      />
      <FolderNameDialog
        open={!!folderDialog}
        title={folderDialog?.mode === "rename" ? "Ganti nama folder" : "Folder baru"}
        initial={folderDialog?.mode === "rename" ? folderDialog.folder.name : ""}
        confirmLabel={folderDialog?.mode === "rename" ? "Simpan" : "Buat"}
        onSubmit={saveFolder}
        onClose={() => setFolderDialog(null)}
      />
      <Snackbar
        message={toast}
        action={toastAction}
        onClose={closeToast}
      />
    </div>
  );
}

function FolderMenu({ folder, onRename, onDelete }: { folder: Folder; onRename: () => void; onDelete: () => void }) {
  return (
    <Menu
      trigger={({ toggle }) => (
        <button className="icon-btn h-9 w-9" onClick={toggle} aria-label={`Opsi folder ${folder.name}`}>
          <EllipsisVertical size={18} />
        </button>
      )}
    >
      {(close) => (
        <>
          <button className="menu-item" onClick={() => (close(), onRename())}>
            <Pencil size={18} className="text-[var(--muted)]" />
            Ganti nama
          </button>
          <button className="menu-item" onClick={() => (close(), onDelete())}>
            <Trash2 size={18} className="text-[var(--muted)]" />
            Hapus folder
          </button>
        </>
      )}
    </Menu>
  );
}

const statusLabel = (f: FormSummary) => (f.status === "published" ? "Dipublikasikan" : "Draf");

/** Ikon formulir; formulir milik orang lain memakai ikon orang dan menyebut pemiliknya. */
function FormIcon({ form, size }: { form: FormSummary; size: number }) {
  if (form.role === "owner") return <FileText size={size} className="shrink-0 text-[#7248b9]" />;
  return (
    <span title={`Dibagikan oleh ${form.ownerEmail}`} className="shrink-0">
      <Users size={size} className="text-[#7248b9]" aria-label={`Dibagikan oleh ${form.ownerEmail}`} />
    </span>
  );
}

function FormMenu({
  form,
  onDelete,
  onLeave,
  onMove,
  onCopy,
}: {
  form: FormSummary;
  onDelete: () => void;
  onLeave: () => void;
  onMove: () => void;
  onCopy: () => void;
}) {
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
          <button className="menu-item" onClick={() => (close(), onMove())}>
            <FolderInput size={18} className="text-[var(--muted)]" />
            Pindahkan ke…
          </button>
          <button className="menu-item" onClick={() => (close(), onCopy())}>
            <Copy size={18} className="text-[var(--muted)]" />
            Buat salinan
          </button>
          {form.role === "owner" ? (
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
          ) : (
            <button
              className="menu-item"
              onClick={() => {
                close();
                onLeave();
              }}
            >
              <LogOut size={18} className="text-[var(--muted)]" />
              Keluar dari formulir
            </button>
          )}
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

/** Pratinjau mini template: warna tema, judul, dan tiga pertanyaan pertama. */
function TemplatePreview({ template }: { template: Template }) {
  const t = useMemo(() => template.build(), [template]);
  const items = t.schema.sections[0].items.slice(0, 3);
  return (
    <span className="flex h-full w-full flex-col gap-1 p-2" style={{ background: t.theme.background }}>
      <span className="block overflow-hidden rounded-sm bg-white">
        <span className="block h-1" style={{ background: t.theme.color }} />
        <span className="block truncate px-1.5 py-1 text-[9px] font-medium leading-tight">{t.title}</span>
      </span>
      {items.map((it, i) => (
        <span key={i} className="block rounded-sm bg-white px-1.5 py-1">
          <span className="block truncate text-[7px] leading-tight text-[var(--muted)]">{it.title}</span>
        </span>
      ))}
    </span>
  );
}
