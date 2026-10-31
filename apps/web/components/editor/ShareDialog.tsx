"use client";

import { useState } from "react";
import { Code, Link2 } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";

type Props = {
  url: string | null;
  /** true = dibuka tepat setelah publikasi (judul & catatan berbeda). */
  justPublished: boolean;
  onClose: () => void;
  notify: (msg: string) => void;
};

/** "Kirim formulir": link langsung atau kode sematan iframe, seperti Google Forms. */
export function ShareDialog({ url, justPublished, onClose, notify }: Props) {
  const [tab, setTab] = useState<"link" | "embed">("link");
  const [width, setWidth] = useState(640);
  const [height, setHeight] = useState(900);
  const embed = url
    ? `<iframe src="${url}?embed=1" width="${width}" height="${height}" style="border:0;max-width:100%" loading="lazy" title="Formulir">Memuat…</iframe>`
    : "";
  const value = tab === "link" ? (url ?? "") : embed;

  const copy = () =>
    navigator.clipboard
      ?.writeText(value)
      .then(() => notify(tab === "link" ? "Link disalin ke papan klip" : "Kode HTML disalin"))
      .catch(() => notify("Gagal menyalin; salin secara manual"));

  const size = (label: string, v: number, set: (n: number) => void) => (
    <label className="flex items-center gap-2 text-sm text-[var(--muted)]">
      {label}
      <input
        type="number"
        min={200}
        max={4000}
        className="field w-20 text-[var(--text)]"
        value={v}
        onChange={(e) => set(Math.min(4000, Math.max(200, Number(e.target.value) || 0)))}
      />
      px
    </label>
  );

  return (
    <Dialog
      open={!!url}
      title={justPublished ? "Formulir dipublikasikan" : "Kirim formulir"}
      onClose={onClose}
      actions={
        <>
          <a className="btn btn-text" href={url ?? "#"} target="_blank" rel="noreferrer">
            Buka
          </a>
          <button className="btn btn-text" onClick={copy}>
            Salin
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Selesai
          </button>
        </>
      }
    >
      <div role="tablist" className="-mt-1 mb-4 flex gap-1 border-b border-[var(--line)]">
        {(
          [
            ["link", "Link", Link2],
            ["embed", "Sematkan HTML", Code],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`relative flex items-center gap-2 px-3 pb-2.5 pt-1 text-sm font-medium ${
              tab === key
                ? "text-[var(--brand)] after:absolute after:inset-x-1 after:bottom-0 after:h-[3px] after:rounded-t-full after:bg-[var(--brand)]"
                : "text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Icon size={18} /> {label}
          </button>
        ))}
      </div>
      {tab === "link" ? (
        <>
          <p className="text-sm">
            Bagikan link ini kepada responden.
            {justPublished && " Perubahan berikutnya baru terlihat setelah Anda memublikasikan ulang."}
          </p>
          <input readOnly value={value} onFocus={(e) => e.target.select()} className="field mt-3 text-[var(--text)]" aria-label="Link formulir" />
        </>
      ) : (
        <>
          <p className="text-sm">Tempel kode ini di halaman web Anda.</p>
          <textarea
            readOnly
            rows={4}
            value={value}
            onFocus={(e) => e.target.select()}
            className="field mt-3 resize-none break-all font-mono text-xs text-[var(--text)]"
            aria-label="Kode HTML sematan"
          />
          <div className="mt-3 flex flex-wrap gap-4">
            {size("Lebar", width, setWidth)}
            {size("Tinggi", height, setHeight)}
          </div>
          <p className="mt-3 text-xs text-[var(--muted)]">
            Formulir yang mewajibkan login (batasi ke 1 respons) perlu dibuka di tab baru karena browser memblokir cookie login di dalam iframe.
          </p>
        </>
      )}
    </Dialog>
  );
}
