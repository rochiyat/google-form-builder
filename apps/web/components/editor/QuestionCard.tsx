"use client";

import { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlignJustify,
  AlignLeft,
  Calendar,
  Check,
  ClipboardCheck,
  ChevronDown,
  Circle,
  CircleChevronDown,
  CircleDot,
  Clock,
  CloudUpload,
  Copy,
  EllipsisVertical,
  Grid3x3,
  GripHorizontal,
  ImagePlus,
  LayoutGrid,
  LoaderCircle,
  SlidersHorizontal,
  Square,
  SquareCheck,
  Star,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { isChoice, isQuestion, newId, newItem, type Item, type ItemType, type Option } from "@formbuilder/form-schema";
import { findItem, useEditor } from "@/lib/editor-store";
import { Menu } from "@/components/ui/Menu";
import { Switch } from "@/components/ui/Switch";
import { useImagePicker } from "./ImagePicker";
import { VALIDATION_DEFAULTS, ValidationEditor } from "./ValidationEditor";
import { AnswerKey, QUIZ_TYPES } from "./AnswerKey";
import { PeerMarker } from "./Presence";

type TypeInfo = { label: string; icon: LucideIcon };

const TYPES: Partial<Record<ItemType, TypeInfo>> = {
  short_answer: { label: "Jawaban singkat", icon: AlignLeft },
  paragraph: { label: "Paragraf", icon: AlignJustify },
  multiple_choice: { label: "Pilihan ganda", icon: CircleDot },
  checkboxes: { label: "Kotak centang", icon: SquareCheck },
  dropdown: { label: "Drop-down", icon: CircleChevronDown },
  file_upload: { label: "Upload file", icon: CloudUpload },
  linear_scale: { label: "Skala linier", icon: SlidersHorizontal },
  rating: { label: "Rating", icon: Star },
  mc_grid: { label: "Petak pilihan ganda", icon: Grid3x3 },
  checkbox_grid: { label: "Petak kotak centang", icon: LayoutGrid },
  date: { label: "Tanggal", icon: Calendar },
  time: { label: "Waktu", icon: Clock },
};

// Dikelompokkan seperti menu tipe pertanyaan Google Forms.
const TYPE_GROUPS: ItemType[][] = [
  ["short_answer", "paragraph"],
  ["multiple_choice", "checkboxes", "dropdown"],
  ["file_upload"],
  ["linear_scale", "rating", "mc_grid", "checkbox_grid"],
  ["date", "time"],
];

const DISPLAY_LABELS: Partial<Record<ItemType, string>> = {
  title: "Judul",
  image: "Judul gambar",
  video: "Judul video",
};

export function QuestionCard({ item, sectionIdx }: { item: Item; sectionIdx: number }) {
  const { update, activeId, setActive, doc } = useEditor();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const active = activeId === item.id;
  const question = isQuestion(item.type);
  const edit = (fn: (it: Item) => void) => update((d) => void fn(findItem(d, item.id)! as Item));

  const changeType = (type: ItemType) =>
    edit((it) => {
      const fresh = newItem(type);
      it.type = type;
      // Pertahankan opsi saat berpindah antar tipe pilihan, seperti Google Forms.
      if (isChoice(type)) it.options = it.options?.length ? it.options : fresh.options;
      else delete it.options;
      if (type === "checkboxes") it.options?.forEach((o) => delete o.goTo);
      it.scale = fresh.scale;
      it.grid = fresh.grid;
      it.file = fresh.file;
      delete it.validation;
      if (it.quiz) it.quiz.correct = []; // ID opsi/jawaban lama tidak berlaku untuk tipe baru
    });

  const duplicate = () =>
    update((d) => {
      const items = d.schema.sections[sectionIdx].items;
      const i = items.findIndex((x) => x.id === item.id);
      const copy = structuredClone(item);
      copy.id = newId();
      copy.options?.forEach((o) => (o.id = newId()));
      copy.grid?.rows.forEach((o) => (o.id = newId()));
      copy.grid?.columns.forEach((o) => (o.id = newId()));
      items.splice(i + 1, 0, copy);
    });

  const remove = () =>
    update((d) => {
      const items = d.schema.sections[sectionIdx].items;
      items.splice(items.findIndex((x) => x.id === item.id), 1);
    });

  const hasDescription = item.description !== undefined;
  const validationDefault = VALIDATION_DEFAULTS[item.type];
  const quizable = !!doc?.settings.isQuiz && QUIZ_TYPES.includes(item.type);
  const [keyMode, setKeyMode] = useState(false);
  const showKey = active && quizable && keyMode;

  return (
    <div
      ref={setNodeRef}
      data-anchor={item.id}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.7 : 1, zIndex: isDragging ? 10 : undefined }}
      className={`group relative rounded-lg border border-[var(--line)] bg-white transition-shadow ${
        active || isDragging ? "shadow-md" : ""
      }`}
      onClick={(e) => {
        e.stopPropagation();
        setActive(item.id);
      }}
    >
      {active && <span className="absolute inset-y-0 left-0 w-1.5 rounded-l-lg bg-[var(--focus)]" />}
      <PeerMarker id={item.id} />

      <button
        {...attributes}
        {...listeners}
        className={`flex h-6 w-full cursor-grab touch-none items-center justify-center text-gray-400 transition-opacity active:cursor-grabbing lg:opacity-0 lg:group-hover:opacity-100 ${
          active ? "lg:opacity-100" : ""
        }`}
        aria-label="Seret untuk memindahkan"
      >
        <GripHorizontal size={18} />
      </button>

      <div className="px-4 pb-4 sm:px-6 sm:pb-6">
        {active ? (
          <div className="flex flex-col gap-3 md:flex-row md:items-start">
            <input
              autoFocus={!item.title}
              className="field min-h-14 bg-gray-50 px-3 py-3 text-base focus:px-3"
              value={item.title}
              placeholder={question ? "Pertanyaan" : DISPLAY_LABELS[item.type]}
              aria-label={question ? "Teks pertanyaan" : "Judul"}
              onChange={(e) => edit((it) => void (it.title = e.target.value))}
            />
            {question && <TypeMenu value={item.type} onChange={changeType} />}
          </div>
        ) : (
          <p className={`whitespace-pre-wrap break-words ${item.type === "title" ? "text-xl" : "text-base"} ${item.title ? "" : "text-[var(--muted)]"}`}>
            {item.title || (question ? "Pertanyaan" : DISPLAY_LABELS[item.type])}
            {question && item.required && <span className="text-[var(--danger)]"> *</span>}
            {quizable && item.quiz && <span className="float-right text-sm text-[var(--muted)]">{item.quiz.points} poin</span>}
          </p>
        )}

        {active && hasDescription ? (
          <textarea
            rows={1}
            className="field mt-2 resize-none text-sm [field-sizing:content]"
            value={item.description ?? ""}
            placeholder="Deskripsi"
            aria-label="Deskripsi"
            onChange={(e) => edit((it) => void (it.description = e.target.value))}
          />
        ) : (
          item.description && <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--muted)]">{item.description}</p>
        )}

        <div className="mt-4">
          {showKey ? (
            <AnswerKey item={item} edit={edit} />
          ) : (
            <Body item={item} edit={edit} sections={doc?.schema.sections ?? []} active={active} />
          )}
        </div>
        {active && !showKey && item.validation && <ValidationEditor key={`${item.id}-${item.type}`} item={item} edit={edit} />}
      </div>

      {active && (
        <div className="mx-4 flex flex-wrap items-center justify-end gap-1 border-t border-[var(--line)] py-2 sm:mx-6" onClick={(e) => e.stopPropagation()}>
          {quizable && (
            <button className="btn btn-text mr-auto px-2 text-[#1a73e8]" onClick={() => setKeyMode(!keyMode)}>
              {showKey ? (
                "Selesai"
              ) : (
                <>
                  <ClipboardCheck size={18} /> Kunci jawaban
                  <span className="text-[var(--muted)]">({item.quiz?.points ?? 0} poin)</span>
                </>
              )}
            </button>
          )}
          <button className="icon-btn" onClick={duplicate} aria-label="Duplikat" title="Duplikat">
            <Copy size={20} />
          </button>
          <button className="icon-btn" onClick={remove} aria-label="Hapus" title="Hapus">
            <Trash2 size={20} />
          </button>
          {question && (
            <>
              <span className="mx-2 h-8 w-px bg-[var(--line)]" />
              <label htmlFor={`req-${item.id}`} className="cursor-pointer pr-1 text-sm">
                Wajib diisi
              </label>
              <Switch
                id={`req-${item.id}`}
                checked={!!item.required}
                onChange={(v) => edit((it) => void (it.required = v))}
              />
            </>
          )}
          <Menu
            up
            trigger={({ toggle }) => (
              <button className="icon-btn" onClick={toggle} aria-label="Opsi lainnya" title="Opsi lainnya">
                <EllipsisVertical size={20} />
              </button>
            )}
          >
            {(close) => (
              <>
                <p className="px-4 pb-1 pt-1 text-xs text-[var(--muted)]">Tampilkan</p>
                <button
                  className="menu-item"
                  onClick={() => {
                    edit((it) => {
                      if (it.description === undefined) it.description = "";
                      else delete it.description;
                    });
                    close();
                  }}
                >
                  <span className="w-5">{hasDescription && <Check size={18} />}</span>
                  Deskripsi
                </button>
                {validationDefault && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      edit((it) => {
                        if (it.validation) delete it.validation;
                        else it.validation = structuredClone(validationDefault);
                      });
                      close();
                    }}
                  >
                    <span className="w-5">{item.validation && <Check size={18} />}</span>
                    Validasi respons
                  </button>
                )}
                {isChoice(item.type) && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      edit((it) => {
                        if (it.shuffle) delete it.shuffle;
                        else it.shuffle = true;
                      });
                      close();
                    }}
                  >
                    <span className="w-5">{item.shuffle && <Check size={18} />}</span>
                    Acak urutan opsi
                  </button>
                )}
              </>
            )}
          </Menu>
        </div>
      )}
    </div>
  );
}

function TypeMenu({ value, onChange }: { value: ItemType; onChange: (t: ItemType) => void }) {
  const cur = TYPES[value];
  return (
    <Menu
      className="max-h-[60vh] w-full overflow-y-auto md:w-60"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-haspopup="menu"
          aria-expanded={open}
          className="flex h-12 w-full items-center gap-3 rounded border border-[var(--line)] bg-white px-3 text-sm transition hover:border-gray-400 md:w-60"
        >
          {cur && <cur.icon size={20} className="shrink-0 text-[var(--muted)]" />}
          <span className="flex-1 truncate text-left">{cur?.label}</span>
          <ChevronDown size={18} className="text-[var(--muted)]" />
        </button>
      )}
    >
      {(close) =>
        TYPE_GROUPS.map((group, gi) => (
          <div key={gi} className={gi > 0 ? "mt-2 border-t border-[var(--line)] pt-2" : ""}>
            {group.map((t) => {
              const info = TYPES[t]!;
              return (
                <button
                  key={t}
                  role="menuitemradio"
                  aria-checked={t === value}
                  className={`menu-item ${t === value ? "bg-[color-mix(in_srgb,var(--brand)_10%,white)]" : ""}`}
                  onClick={() => {
                    onChange(t);
                    close();
                  }}
                >
                  <info.icon size={20} className="text-[var(--muted)]" />
                  {info.label}
                </button>
              );
            })}
          </div>
        ))
      }
    </Menu>
  );
}

type BodyProps = {
  item: Item;
  edit: (fn: (it: Item) => void) => void;
  sections: { id: string; title: string }[];
  active: boolean;
};

function Body({ item, edit, sections, active }: BodyProps) {
  switch (item.type) {
    case "short_answer":
      return <p className="w-full border-b border-dotted border-gray-400 pb-2 text-sm text-[var(--muted)] sm:w-1/2">Teks jawaban singkat</p>;
    case "paragraph":
      return <p className="w-full border-b border-dotted border-gray-400 pb-2 text-sm text-[var(--muted)]">Teks jawaban panjang</p>;
    case "multiple_choice":
    case "checkboxes":
    case "dropdown":
      return <OptionsEditor item={item} edit={edit} sections={sections} active={active} />;
    case "linear_scale":
    case "rating": {
      const sc = item.scale ?? { min: 1, max: 5 };
      const linear = item.type === "linear_scale";
      return (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            {linear ? (
              <select className="select" aria-label="Nilai minimum" value={sc.min}
                onChange={(e) => edit((it) => void (it.scale = { ...sc, min: +e.target.value }))}>
                <option value={0}>0</option>
                <option value={1}>1</option>
              </select>
            ) : (
              <span className="px-1">1</span>
            )}
            <span className="text-[var(--muted)]">sampai</span>
            <select className="select" aria-label="Nilai maksimum" value={sc.max}
              onChange={(e) => edit((it) => void (it.scale = { ...sc, max: +e.target.value }))}>
              {Array.from({ length: 9 }, (_, i) => i + 2)
                .filter((n) => linear || n >= 3)
                .map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
            </select>
            {!linear && (
              <span className="flex items-center gap-0.5 text-[var(--brand)]" aria-hidden="true">
                {Array.from({ length: sc.max }, (_, i) => <Star key={i} size={18} />)}
              </span>
            )}
          </div>
          {linear && (
            <div className="max-w-sm space-y-2">
              {(["min", "max"] as const).map((k) => (
                <div key={k} className="flex items-center gap-3">
                  <span className="w-5 text-[var(--muted)]">{sc[k]}</span>
                  <input
                    className="field"
                    placeholder="Label (opsional)"
                    aria-label={`Label nilai ${k === "min" ? "minimum" : "maksimum"}`}
                    value={(k === "min" ? sc.minLabel : sc.maxLabel) ?? ""}
                    onChange={(e) =>
                      edit((it) => void (it.scale = { ...sc, [k === "min" ? "minLabel" : "maxLabel"]: e.target.value }))
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
    case "mc_grid":
    case "checkbox_grid":
      return (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          {(["rows", "columns"] as const).map((key) => (
            <div key={key}>
              <p className="mb-2 text-sm font-medium">{key === "rows" ? "Baris" : "Kolom"}</p>
              <LabelList
                list={item.grid?.[key] ?? []}
                onChange={(fn) => edit((it) => void fn(it.grid![key]))}
                prefix={key === "rows" ? "Baris" : "Kolom"}
                marker={key === "columns" ? (item.type === "mc_grid" ? "circle" : "square") : "number"}
              />
            </div>
          ))}
        </div>
      );
    case "date":
      return (
        <p className="flex w-full items-center justify-between border-b border-dotted border-gray-400 pb-2 text-sm text-[var(--muted)] sm:w-56">
          Hari, bulan, tahun <Calendar size={18} />
        </p>
      );
    case "time":
      return (
        <p className="flex w-full items-center justify-between border-b border-dotted border-gray-400 pb-2 text-sm text-[var(--muted)] sm:w-56">
          Waktu <Clock size={18} />
        </p>
      );
    case "file_upload":
      return <FileUploadBody item={item} edit={edit} active={active} />;
    case "image":
      return <ImageBody item={item} edit={edit} active={active} />;
    case "video":
      return active ? (
        <input className="field text-sm" placeholder="URL video (https://…)" aria-label="URL video" value={item.mediaUrl ?? ""}
          onChange={(e) => edit((it) => void (it.mediaUrl = e.target.value))} />
      ) : (
        <p className="truncate text-sm text-[var(--muted)]">{item.mediaUrl || "Belum ada video."}</p>
      );
    default:
      return null;
  }
}

function ImageBody({ item, edit, active }: Pick<BodyProps, "item" | "edit" | "active">) {
  const picker = useImagePicker((url) => edit((it) => void (it.mediaUrl = url)));
  return (
    <div className="space-y-3">
      {active && (
        <div className="flex items-end gap-2">
          <input className="field text-sm" placeholder="URL gambar (https://…)" aria-label="URL gambar" value={item.mediaUrl ?? ""}
            onChange={(e) => edit((it) => void (it.mediaUrl = e.target.value))} />
          <span className="pb-1 text-sm text-[var(--muted)]">atau</span>
          <button type="button" className="btn btn-outline h-9 shrink-0 px-3" onClick={picker.pick} disabled={picker.uploading}>
            {picker.uploading ? <LoaderCircle size={18} className="animate-spin" /> : <ImagePlus size={18} />}
            Upload
          </button>
          {picker.input}
        </div>
      )}
      {item.mediaUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.mediaUrl} alt={item.title} className="max-h-80 max-w-full rounded" />
      ) : (
        !active && <p className="text-sm text-[var(--muted)]">Belum ada gambar.</p>
      )}
    </div>
  );
}

// Kategori jenis file seperti di Google Forms; disimpan sebagai daftar `accept`.
const FILE_KINDS: { label: string; accept: string[] }[] = [
  { label: "Dokumen", accept: [".doc", ".docx", ".odt", ".rtf", ".txt"] },
  { label: "Spreadsheet", accept: [".xls", ".xlsx", ".ods", ".csv"] },
  { label: "Presentasi", accept: [".ppt", ".pptx", ".odp"] },
  { label: "PDF", accept: [".pdf"] },
  { label: "Gambar", accept: ["image/*"] },
  { label: "Video", accept: ["video/*"] },
  { label: "Audio", accept: ["audio/*"] },
];

function FileUploadBody({ item, edit, active }: Pick<BodyProps, "item" | "edit" | "active">) {
  const rules = { maxFiles: 1, maxSizeMb: 10, ...item.file };
  const accept = rules.accept ?? [];
  const limited = accept.length > 0;
  const setRules = (patch: Partial<typeof rules>) => edit((it) => void (it.file = { ...rules, ...patch }));
  const toggleKind = (kind: string[], on: boolean) =>
    setRules({ accept: on ? [...accept, ...kind] : accept.filter((a) => !kind.includes(a)) });

  if (!active) {
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--muted)]">
        <CloudUpload size={18} /> Maks. {rules.maxFiles} file, {rules.maxSizeMb} MB per file
      </p>
    );
  }
  return (
    <div className="space-y-4 text-sm">
      <div className="flex items-center justify-between gap-4">
        <span>Izinkan hanya jenis file tertentu</span>
        <Switch checked={limited} onChange={(on) => setRules({ accept: on ? FILE_KINDS[3].accept : [] })} />
      </div>
      {limited && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          {FILE_KINDS.map((k) => (
            <label key={k.label} className="flex min-h-9 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-[18px] w-[18px] accent-[var(--brand)]"
                checked={k.accept.every((a) => accept.includes(a))}
                onChange={(e) => toggleKind(k.accept, e.target.checked)}
              />
              {k.label}
            </label>
          ))}
        </div>
      )}
      <label className="flex items-center justify-between gap-4">
        Jumlah file maksimum
        <select className="select w-24" value={rules.maxFiles} onChange={(e) => setRules({ maxFiles: Number(e.target.value) })}>
          {[1, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <label className="flex items-center justify-between gap-4">
        Ukuran file maksimum
        <select className="select w-24" value={rules.maxSizeMb} onChange={(e) => setRules({ maxSizeMb: Number(e.target.value) })}>
          {[1, 10, 100].map((n) => <option key={n} value={n}>{n} MB</option>)}
        </select>
      </label>
    </div>
  );
}

function Marker({ kind, n }: { kind: "circle" | "square" | "number"; n: number }) {
  if (kind === "number") return <span className="w-6 shrink-0 text-sm text-[var(--muted)]">{n}.</span>;
  const Icon = kind === "circle" ? Circle : Square;
  return <Icon size={20} className="w-6 shrink-0 text-gray-400" />;
}

function OptionsEditor({ item, edit, sections, active }: BodyProps) {
  const kind = item.type === "checkboxes" ? "square" : item.type === "dropdown" ? "number" : "circle";
  const branching = item.type !== "checkboxes" && sections.length > 1;
  const opts = item.options ?? [];

  if (!active)
    return (
      <ul className="space-y-3">
        {opts.map((o, i) => (
          <li key={o.id} className="flex items-center gap-3 text-sm">
            <Marker kind={kind} n={i + 1} />
            <span className="min-w-0 break-words">{o.label}</span>
          </li>
        ))}
        {item.hasOther && (
          <li className="flex items-center gap-3 text-sm text-[var(--muted)]">
            <Marker kind={kind} n={opts.length + 1} />
            Lainnya…
          </li>
        )}
      </ul>
    );

  return (
    <div className="space-y-1">
      {opts.map((o, i) => (
        <div key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap">
          <Marker kind={kind} n={i + 1} />
          <input
            className="field min-w-0 flex-1 basis-40 border-transparent py-2 hover:border-[var(--line)]"
            value={o.label}
            aria-label={`Opsi ${i + 1}`}
            onChange={(e) => edit((it) => void (it.options![i].label = e.target.value))}
          />
          {opts.length > 1 && (
            <button className="icon-btn h-9 w-9" aria-label={`Hapus opsi ${i + 1}`} title="Hapus"
              onClick={() => edit((it) => void it.options!.splice(i, 1))}>
              <X size={18} />
            </button>
          )}
          {branching && (
            <select
              className="select ml-9 w-full py-1.5 text-xs sm:ml-0 sm:w-auto sm:max-w-52"
              aria-label={`Tujuan setelah opsi ${i + 1}`}
              value={o.goTo ?? ""}
              onChange={(e) => edit((it) => void (it.options![i].goTo = e.target.value || undefined))}
            >
              <option value="">Lanjutkan ke bagian berikutnya</option>
              {sections.map((s, si) => (
                <option key={s.id} value={s.id}>
                  Buka bagian {si + 1} {s.title && `(${s.title})`}
                </option>
              ))}
              <option value="submit">Kirim formulir</option>
            </select>
          )}
        </div>
      ))}
      {item.hasOther && (
        <div className="flex items-center gap-3">
          <Marker kind={kind} n={opts.length + 1} />
          <span className="flex-1 border-b border-dotted border-gray-300 py-2 text-sm text-[var(--muted)]">Lainnya…</span>
          <button className="icon-btn h-9 w-9" aria-label="Hapus opsi lainnya" title="Hapus"
            onClick={() => edit((it) => void (it.hasOther = false))}>
            <X size={18} />
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-sm">
        <Marker kind={kind} n={opts.length + 1} />
        <button
          className="py-2 text-[var(--muted)] hover:border-b hover:border-[var(--line)]"
          onClick={() => edit((it) => void it.options!.push({ id: newId(), label: `Opsi ${opts.length + 1}` }))}
        >
          Tambahkan opsi
        </button>
        {item.type !== "dropdown" && !item.hasOther && (
          <>
            <span className="text-[var(--muted)]">atau</span>
            <button className="rounded px-1 py-2 font-medium text-[#1a73e8] hover:bg-blue-50" onClick={() => edit((it) => void (it.hasOther = true))}>
              tambahkan &quot;Lainnya&quot;
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function LabelList({
  list,
  onChange,
  prefix,
  marker,
}: {
  list: Option[];
  onChange: (fn: (l: Option[]) => void) => void;
  prefix: string;
  marker: "circle" | "square" | "number";
}) {
  return (
    <div className="space-y-1">
      {list.map((o, i) => (
        <div key={o.id} className="flex items-center gap-2">
          <Marker kind={marker} n={i + 1} />
          <input className="field border-transparent py-2 text-sm hover:border-[var(--line)]" value={o.label}
            aria-label={`${prefix} ${i + 1}`}
            onChange={(e) => onChange((l) => void (l[i].label = e.target.value))} />
          {list.length > 1 && (
            <button className="icon-btn h-9 w-9" aria-label={`Hapus ${prefix.toLowerCase()} ${i + 1}`}
              onClick={() => onChange((l) => void l.splice(i, 1))}>
              <X size={18} />
            </button>
          )}
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Marker kind={marker} n={list.length + 1} />
        <button className="py-2 text-sm text-[var(--muted)] hover:border-b hover:border-[var(--line)]"
          onClick={() => onChange((l) => void l.push({ id: newId(), label: `${prefix} ${list.length + 1}` }))}>
          Tambahkan {prefix.toLowerCase()}
        </button>
      </div>
    </div>
  );
}
