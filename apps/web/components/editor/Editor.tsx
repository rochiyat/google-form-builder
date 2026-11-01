"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  CirclePlus,
  Cloud,
  CloudOff,
  EllipsisVertical,
  Eye,
  Image as ImageIcon,
  Link2,
  ImagePlus,
  LoaderCircle,
  Redo2,
  Rows2,
  Send,
  Trash2,
  Type,
  Undo2,
  Video,
} from "lucide-react";
import { newId, newItem, type FormSettings, type ItemType } from "@formbuilder/form-schema";
import { api, ApiError, getMe, type EditableForm } from "@/lib/api";
import { COLLAB_URL, connectCollab, type Collab } from "@/lib/collab";
import { useEditor, type Snapshot } from "@/lib/editor-store";
import { HeaderImage } from "@/components/ui/HeaderImage";
import { Menu } from "@/components/ui/Menu";
import { Snackbar } from "@/components/ui/Snackbar";
import { EditorHeader } from "./EditorHeader";
import { EditorContext, useImagePicker } from "./ImagePicker";
import { PeerMarker, Peers } from "./Presence";
import { QuestionCard } from "./QuestionCard";
import { SettingsPanel } from "./SettingsPanel";
import { ShareDialog } from "./ShareDialog";
import { ThemeMenu } from "./ThemeMenu";

const AUTOSAVE_MS = 800;
/** Batas tunggu sinkron pertama dengan layanan collab sebelum kembali ke mode autosave biasa. */
const COLLAB_TIMEOUT_MS = 6000;

export function Editor({ id }: { id: string }) {
  const [toast, setToast] = useState<string | null>(null);
  return (
    <EditorContext.Provider value={{ formId: id, notify: setToast }}>
      <EditorView id={id} toast={toast} setToast={setToast} />
    </EditorContext.Provider>
  );
}

function EditorView({ id, toast, setToast }: { id: string; toast: string | null; setToast: (t: string | null) => void }) {
  const { doc, status, load, update, undo, redo, setActive, activeId, canUndo, canRedo } = useEditor();
  const tab = useSearchParams().get("tab") === "settings" ? "settings" : "questions";
  const [loadError, setLoadError] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  const [published, setPublished] = useState(false);
  // Peran Pelihat: semua kontrol dinonaktifkan dan autosave tidak berjalan (server juga menolak).
  const [readOnly, setReadOnly] = useState(false);
  const readOnlyRef = useRef(false);
  // Pelihat tidak mengaktifkan kartu: tampilan tetap ringkas tanpa kontrol edit yang nonaktif.
  useEffect(() => {
    if (readOnly && activeId) setActive(null);
  }, [readOnly, activeId, setActive]);
  const [share, setShare] = useState<{ url: string; justPublished: boolean } | null>(null);
  const closeToast = useCallback(() => setToast(null), [setToast]);
  const header = useImagePicker((url) => update((d) => void (d.theme.headerImageUrl = url)));

  // Muat form. Dengan layanan collab, isi editor datang dari dokumen Yjs bersama (dimuat saat
  // sinkron pertama); tanpa itu (atau bila collab tidak terjangkau), dari JSON + autosave PATCH.
  const collab = useRef<Collab | null>(null);
  useEffect(() => {
    let cancelled = false;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    const loadJSON = (f: EditableForm) =>
      load({ title: f.title, description: f.description, schema: f.schema, settings: f.settings, theme: f.theme }, f.revision);

    api<EditableForm>(`/forms/${id}`)
      .then(async (f) => {
        if (cancelled) return;
        setSlug(f.slug);
        setPublished(f.status === "published");
        readOnlyRef.current = f.role === "viewer";
        setReadOnly(f.role === "viewer");
        if (!COLLAB_URL) return loadJSON(f);
        const me = await getMe();
        if (cancelled) return;
        collab.current = connectCollab({
          formId: id,
          epoch: f.collabEpoch,
          revision: f.revision,
          readOnly: f.role === "viewer",
          me,
          onStale: () => useEditor.getState().setStatus("conflict"),
          onError: (m) => setToast(m),
        });
        fallback = setTimeout(() => {
          if (useEditor.getState().sync) return;
          collab.current?.destroy();
          collab.current = null;
          loadJSON(f);
          setToast("Kolaborasi real-time tidak tersedia; perubahan tetap disimpan otomatis.");
        }, COLLAB_TIMEOUT_MS);
      })
      .catch((e) => setLoadError(e.message));
    return () => {
      cancelled = true;
      clearTimeout(fallback);
      collab.current?.destroy();
      collab.current = null;
      useEditor.setState({ doc: null, sync: null });
    };
  }, [id, load, setToast]);

  // Beri tahu kolaborator kartu mana yang sedang dibuka.
  useEffect(() => {
    collab.current?.setActive(activeId);
  }, [activeId, doc === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Autosave: kirim snapshot terbaru setelah user berhenti mengetik.
  const saving = useRef(false);
  useEffect(() => {
    return useEditor.subscribe((s, prev) => {
      if (readOnlyRef.current || s.sync) return; // mode kolaborasi: server collab yang menyimpan
      if (s.change === prev.change || s.status === "conflict") return;
      clearTimeout(timer.current);
      timer.current = setTimeout(save, AUTOSAVE_MS);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  async function save() {
    const s = useEditor.getState();
    if (!s.doc || saving.current || s.change === s.savedChange) return;
    saving.current = true;
    const change = s.change;
    s.setStatus("saving");
    try {
      const { revision } = await api<{ revision: number }>(`/forms/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ revision: s.revision, ...s.doc }),
      });
      useEditor.getState().markSaved(revision, change);
    } catch (e) {
      useEditor.getState().setStatus(e instanceof ApiError && e.status === 409 ? "conflict" : "error");
    } finally {
      saving.current = false;
      // Ada perubahan baru selama request berjalan → simpan lagi.
      const now = useEditor.getState();
      if (now.status !== "conflict" && now.change !== now.savedChange) timer.current = setTimeout(save, AUTOSAVE_MS);
    }
  }

  // Shortcut undo/redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return; // biarkan undo native di field teks
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // Toolbar samping (desktop) mengikuti kartu yang sedang aktif, seperti Google Forms.
  const column = useRef<HTMLDivElement>(null);
  const [toolbarTop, setToolbarTop] = useState(0);
  useLayoutEffect(() => {
    if (!column.current) return;
    const el = activeId ? column.current.querySelector<HTMLElement>(`[data-anchor="${activeId}"]`) : null;
    setToolbarTop(el ? el.getBoundingClientRect().top - column.current.getBoundingClientRect().top : 0);
  }, [activeId, doc, tab]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function publish() {
    try {
      if (useEditor.getState().sync) await collab.current?.flush();
      else await save();
    } catch (e) {
      setToast(`Gagal memublikasikan: ${(e as Error).message}`);
      return;
    }
    try {
      const r = await api<{ version: number; slug: string }>(`/forms/${id}/publish`, { method: "POST" });
      setSlug(r.slug);
      setPublished(true);
      setShare({ url: `${window.location.origin}/f/${r.slug}`, justPublished: true });
    } catch (e) {
      const fields = e instanceof ApiError && e.fields ? Object.values(e.fields).join("; ") : "";
      setToast(`Gagal memublikasikan: ${(e as Error).message} ${fields}`.trim());
    }
  }

  if (loadError) return <p className="p-8 text-red-600">{loadError}</p>;
  if (!doc) return <EditorSkeleton />;

  /** Posisi kartu aktif: section dan indeks item (-1 bila yang aktif kartu judul section). */
  const locate = (d: Snapshot, target: string | null) => {
    if (!target) return null;
    for (const [si, s] of d.schema.sections.entries()) {
      if (s.id === target) return { si, ii: -1 };
      const ii = s.items.findIndex((i) => i.id === target);
      if (ii >= 0) return { si, ii };
    }
    return null;
  };

  // Item baru disisipkan tepat setelah kartu aktif; bila tidak ada, di akhir formulir.
  function insert(type: ItemType) {
    const it = newItem(type);
    update((d) => {
      const loc = locate(d as Snapshot, activeId);
      if (loc) d.schema.sections[loc.si].items.splice(loc.ii + 1, 0, it);
      else d.schema.sections[d.schema.sections.length - 1].items.push(it);
    });
    setActive(it.id);
  }

  // Bagian baru memecah section di kartu aktif: item sesudahnya pindah ke bagian baru.
  function addSection() {
    const sid = newId();
    update((d) => {
      const loc = locate(d as Snapshot, activeId);
      const si = loc ? loc.si : d.schema.sections.length - 1;
      const cur = d.schema.sections[si];
      const moved = loc ? cur.items.splice(loc.ii + 1) : [];
      d.schema.sections.splice(si + 1, 0, { id: sid, title: "", items: moved, next: cur.next });
      cur.next = undefined;
    });
    setActive(sid);
  }

  function removeSection(si: number) {
    update((d) => {
      const [removed] = d.schema.sections.splice(si, 1);
      // Bersihkan percabangan yang menunjuk ke section yang dihapus.
      for (const s of d.schema.sections) {
        if (s.next === removed.id) s.next = undefined;
        for (const it of s.items) for (const o of it.options ?? []) if (o.goTo === removed.id) o.goTo = undefined;
      }
    });
  }

  function mergeSection(si: number) {
    update((d) => {
      const [removed] = d.schema.sections.splice(si, 1);
      const prev = d.schema.sections[si - 1];
      prev.items.push(...removed.items);
      prev.next = removed.next;
      for (const s of d.schema.sections) {
        if (s.next === removed.id) s.next = undefined;
        for (const it of s.items) for (const o of it.options ?? []) if (o.goTo === removed.id) o.goTo = undefined;
      }
    });
  }

  const onDragEnd = (sectionIdx: number) => (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    update((d) => {
      const items = d.schema.sections[sectionIdx].items;
      const from = items.findIndex((i) => i.id === e.active.id);
      const to = items.findIndex((i) => i.id === e.over!.id);
      d.schema.sections[sectionIdx].items = arrayMove(items, from, to);
    });
  };

  const setSetting = <K extends keyof FormSettings>(k: K, v: FormSettings[K]) =>
    update((d) => {
      d.settings[k] = v;
    });

  const sections = doc.schema.sections;
  const tools = [
    { label: "Tambahkan pertanyaan", icon: CirclePlus, run: () => insert("multiple_choice") },
    { label: "Tambahkan judul dan deskripsi", icon: Type, run: () => insert("title") },
    { label: "Tambahkan gambar", icon: ImageIcon, run: () => insert("image") },
    { label: "Tambahkan video", icon: Video, run: () => insert("video") },
    { label: "Tambahkan bagian", icon: Rows2, run: addSection },
  ];

  return (
    <div
      className="min-h-screen"
      style={{ background: doc.theme.background, ["--brand" as string]: doc.theme.color }}
    >
      <EditorHeader
        id={id}
        title={doc.title}
        tab={tab}
        status={readOnly ? <span className="hidden text-sm text-[var(--muted)] md:inline">Hanya lihat</span> : <SaveStatus status={status} />}
        actions={
          <>
            <Peers />
            {!readOnly && (
              <ThemeMenu
                theme={doc.theme}
                onChange={(t) => update((d) => void (d.theme = t))}
                onPickHeader={header.pick}
                uploading={header.uploading}
              />
            )}
            {published && slug ? (
              <a className="icon-btn" href={`/f/${slug}`} target="_blank" rel="noreferrer" aria-label="Pratinjau" title="Pratinjau versi terbit">
                <Eye size={20} />
              </a>
            ) : (
              <button className="icon-btn" disabled aria-label="Pratinjau" title="Publikasikan dulu untuk pratinjau">
                <Eye size={20} />
              </button>
            )}
            {!readOnly && (
              <>
                <button className="icon-btn hidden sm:inline-flex" onClick={undo} disabled={!canUndo} aria-label="Urungkan" title="Urungkan (Ctrl+Z)">
                  <Undo2 size={20} />
                </button>
                <button className="icon-btn hidden sm:inline-flex" onClick={redo} disabled={!canRedo} aria-label="Ulangi" title="Ulangi (Ctrl+Shift+Z)">
                  <Redo2 size={20} />
                </button>
                <button className="btn btn-primary ml-1 hidden sm:inline-flex" onClick={publish}>
                  Publikasikan
                </button>
                <button className="icon-btn text-[var(--brand)] sm:hidden" onClick={publish} aria-label="Publikasikan">
                  <Send size={20} />
                </button>
              </>
            )}
            <Menu
              trigger={({ toggle }) => (
                <button className="icon-btn" onClick={toggle} aria-label="Opsi lainnya" title="Opsi lainnya">
                  <EllipsisVertical size={20} />
                </button>
              )}
            >
              {(close) => (
                <>
                  <button className={`menu-item sm:hidden ${readOnly ? "hidden" : ""}`} disabled={!canUndo} onClick={() => (undo(), close())}>
                    <Undo2 size={18} className="text-[var(--muted)]" /> Urungkan
                  </button>
                  <button className={`menu-item sm:hidden ${readOnly ? "hidden" : ""}`} disabled={!canRedo} onClick={() => (redo(), close())}>
                    <Redo2 size={18} className="text-[var(--muted)]" /> Ulangi
                  </button>
                  <button
                    className="menu-item"
                    disabled={!published}
                    title={published ? undefined : "Publikasikan dulu"}
                    onClick={() => (setShare({ url: `${window.location.origin}/f/${slug}`, justPublished: false }), close())}
                  >
                    <Send size={18} className="text-[var(--muted)]" /> Kirim / sematkan formulir
                  </button>
                  <a
                    className={`menu-item ${published ? "" : "pointer-events-none opacity-50"}`}
                    aria-disabled={!published}
                    href={`/forms/${id}/prefill`}
                  >
                    <Link2 size={18} className="text-[var(--muted)]" /> Dapatkan link isian otomatis
                  </a>
                </>
              )}
            </Menu>
          </>
        }
      />

      {status === "conflict" && (
        <div role="alert" className="mx-auto mt-4 max-w-[770px] px-2 sm:px-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900">
            <span className="flex-1">Formulir ini diubah di tab atau perangkat lain. Muat ulang halaman untuk melanjutkan.</span>
            <button className="btn btn-primary" onClick={() => window.location.reload()}>
              Muat ulang
            </button>
          </p>
        </div>
      )}

      {readOnly && (
        <p className="mx-auto mt-4 max-w-[770px] px-2 sm:px-4">
          <span className="block rounded-lg bg-white px-4 py-3 text-sm shadow-sm">
            Anda memiliki akses <b>Pelihat</b>: formulir ini hanya bisa dilihat. Minta pemilik mengubah peran Anda menjadi Editor untuk menyunting.
          </span>
        </p>
      )}

      <main className={`px-2 pt-3 sm:px-4 sm:pt-6 lg:pb-16 ${readOnly ? "pb-16" : "pb-28"}`} onClick={() => setActive(null)}>
        <fieldset disabled={readOnly} className="contents">
        <div ref={column} className="relative mx-auto max-w-[770px]">
          {tab === "settings" ? (
            <SettingsPanel settings={doc.settings} set={setSetting} />
          ) : (
            <>
              <div className="space-y-3">
                {header.input}
                {doc.theme.headerImageUrl && (
                  <HeaderImage src={doc.theme.headerImageUrl}>
                    <div className="absolute right-2 top-2 flex gap-1 rounded-full bg-white/90 p-0.5 shadow-sm lg:opacity-0 lg:transition-opacity lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                      <button className="icon-btn" onClick={header.pick} disabled={header.uploading} aria-label="Ganti gambar header" title="Ganti gambar header">
                        {header.uploading ? <LoaderCircle size={20} className="animate-spin" /> : <ImagePlus size={20} />}
                      </button>
                      <button
                        className="icon-btn"
                        onClick={() => update((d) => void delete d.theme.headerImageUrl)}
                        aria-label="Hapus gambar header"
                        title="Hapus gambar header"
                      >
                        <Trash2 size={20} />
                      </button>
                    </div>
                  </HeaderImage>
                )}
                {sections.map((section, si) => (
                  <div key={section.id} className="space-y-3">
                    <div>
                      {sections.length > 1 && (
                        <div className="w-fit rounded-t-lg bg-[var(--brand)] px-4 py-2 text-sm font-medium text-white">
                          Bagian {si + 1} dari {sections.length}
                        </div>
                      )}
                      <div
                        data-anchor={section.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActive(section.id);
                        }}
                        className={`relative overflow-hidden rounded-lg border border-[var(--line)] bg-white ${
                          sections.length > 1 ? "rounded-tl-none" : ""
                        } ${activeId === section.id ? "shadow-md" : ""}`}
                      >
                        <div className="h-2.5 bg-[var(--brand)]" />
                        {activeId === section.id && <span className="absolute bottom-0 left-0 top-2.5 w-1.5 bg-[var(--focus)]" />}
                        <PeerMarker id={section.id} labelTop="top-3.5" />
                        <div className="flex gap-2 px-4 pb-5 pt-4 sm:px-6 sm:pb-6 sm:pt-5">
                          <div className="min-w-0 flex-1">
                            {si === 0 ? (
                              <>
                                <input
                                  className="field text-[26px] leading-tight sm:text-[32px]"
                                  value={doc.title}
                                  placeholder="Judul formulir"
                                  aria-label="Judul formulir"
                                  onChange={(e) => update((d) => void (d.title = e.target.value))}
                                />
                                <textarea
                                  rows={1}
                                  className="field mt-3 resize-none text-sm [field-sizing:content]"
                                  value={doc.description}
                                  placeholder="Deskripsi formulir"
                                  aria-label="Deskripsi formulir"
                                  onChange={(e) => update((d) => void (d.description = e.target.value))}
                                />
                              </>
                            ) : (
                              <>
                                <input
                                  className="field text-xl sm:text-2xl"
                                  value={section.title}
                                  placeholder="Bagian tanpa judul"
                                  aria-label={`Judul bagian ${si + 1}`}
                                  onChange={(e) => update((d) => void (d.schema.sections[si].title = e.target.value))}
                                />
                                <textarea
                                  rows={1}
                                  className="field mt-3 resize-none text-sm [field-sizing:content]"
                                  value={section.description ?? ""}
                                  placeholder="Deskripsi (opsional)"
                                  aria-label={`Deskripsi bagian ${si + 1}`}
                                  onChange={(e) => update((d) => void (d.schema.sections[si].description = e.target.value))}
                                />
                              </>
                            )}
                          </div>
                          {si > 0 && (
                            <Menu
                              trigger={({ toggle }) => (
                                <button className="icon-btn -mr-2" onClick={toggle} aria-label={`Opsi bagian ${si + 1}`}>
                                  <EllipsisVertical size={20} />
                                </button>
                              )}
                            >
                              {(close) => (
                                <>
                                  <button className="menu-item" onClick={() => (mergeSection(si), close())}>
                                    Gabungkan dengan bagian atas
                                  </button>
                                  <button className="menu-item text-[var(--danger)]" onClick={() => (removeSection(si), close())}>
                                    Hapus bagian
                                  </button>
                                </>
                              )}
                            </Menu>
                          )}
                        </div>
                      </div>
                    </div>

                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd(si)}>
                      <SortableContext items={section.items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
                        {section.items.map((item) => (
                          <QuestionCard key={item.id} item={item} sectionIdx={si} />
                        ))}
                      </SortableContext>
                    </DndContext>

                    {sections.length > 1 && (
                      <label className="flex flex-wrap items-center gap-2 px-1 pt-1 text-sm text-[var(--muted)]" onClick={(e) => e.stopPropagation()}>
                        Setelah bagian {si + 1}
                        <select
                          className="select max-w-full"
                          value={section.next ?? ""}
                          onChange={(e) => update((d) => void (d.schema.sections[si].next = e.target.value || undefined))}
                        >
                          <option value="">Lanjutkan ke bagian berikutnya</option>
                          {sections.map((s, i) => (
                            <option key={s.id} value={s.id}>
                              Buka bagian {i + 1} {s.title && `(${s.title})`}
                            </option>
                          ))}
                          <option value="submit">Kirim formulir</option>
                        </select>
                      </label>
                    )}
                  </div>
                ))}
              </div>

              <aside className={`absolute left-full top-0 ml-3 hidden h-full ${readOnly ? "" : "lg:block"}`} onClick={(e) => e.stopPropagation()}>
                <div
                  className="absolute flex flex-col rounded-lg border border-[var(--line)] bg-white py-1 shadow-sm transition-[top] duration-200"
                  style={{ top: toolbarTop }}
                  role="toolbar"
                  aria-label="Tambah item"
                >
                  {tools.map((t) => (
                    <button key={t.label} className="icon-btn mx-1" onClick={t.run} aria-label={t.label} title={t.label}>
                      <t.icon size={22} strokeWidth={1.75} />
                    </button>
                  ))}
                </div>
              </aside>
            </>
          )}
        </div>
        </fieldset>
      </main>

      {tab === "questions" && !readOnly && (
        <div
          className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-[var(--line)] bg-white px-2 py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] shadow-[0_-1px_3px_rgba(60,64,67,.1)] lg:hidden"
          role="toolbar"
          aria-label="Tambah item"
        >
          {tools.map((t) => (
            <button key={t.label} className="icon-btn h-12 w-12" onClick={t.run} aria-label={t.label} title={t.label}>
              <t.icon size={22} strokeWidth={1.75} />
            </button>
          ))}
        </div>
      )}

      <ShareDialog
        url={share?.url ?? null}
        justPublished={!!share?.justPublished}
        onClose={() => setShare(null)}
        notify={setToast}
      />
      <Snackbar message={toast} onClose={closeToast} className="bottom-20 lg:bottom-6" />
    </div>
  );
}

function SaveStatus({ status }: { status: string }) {
  if (status === "idle") return null;
  const map: Record<string, { icon: React.ReactNode; text: string; cls?: string }> = {
    saving: { icon: <LoaderCircle size={18} className="animate-spin" />, text: "Menyimpan…" },
    saved: { icon: <Cloud size={18} />, text: "Semua perubahan tersimpan" },
    conflict: { icon: <CloudOff size={18} />, text: "Konflik versi", cls: "text-[var(--danger)]" },
    offline: { icon: <CloudOff size={18} />, text: "Offline: perubahan disinkronkan saat tersambung lagi" },
    error: { icon: <CloudOff size={18} />, text: "Gagal menyimpan", cls: "text-[var(--danger)]" },
  };
  const s = map[status];
  return (
    <span role="status" className={`ml-1 flex shrink-0 items-center gap-1.5 text-xs text-[var(--muted)] ${s.cls ?? ""}`} title={s.text}>
      {s.icon}
      <span className="hidden md:inline">{s.text}</span>
    </span>
  );
}

function EditorSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--brand-bg)]">
      <div className="h-[100px] bg-white shadow-sm" />
      <div className="mx-auto mt-6 max-w-[770px] space-y-3 px-2 sm:px-4">
        <div className="h-36 animate-pulse rounded-lg bg-white" />
        <div className="h-44 animate-pulse rounded-lg bg-white" />
      </div>
    </div>
  );
}
