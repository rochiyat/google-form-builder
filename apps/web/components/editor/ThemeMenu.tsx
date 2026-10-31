"use client";

import { Check, ImagePlus, LoaderCircle, Palette, Trash2 } from "lucide-react";
import type { FormTheme } from "@formbuilder/form-schema";
import { Menu } from "@/components/ui/Menu";

const COLORS = [
  "#db4437", "#673ab7", "#3f51b5", "#4285f4", "#03a9f4", "#00bcd4",
  "#ff5722", "#ff9800", "#009688", "#4caf50", "#607d8b", "#9e9e9e",
];

/** Campur warna hex dengan putih; `amount` 0 = warna asli, 1 = putih. */
export function tint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const [r, g, b] = [mix((n >> 16) & 255), mix((n >> 8) & 255), mix(n & 255)];
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

const backgrounds = (color: string) => [tint(color, 0.9), tint(color, 0.8), tint(color, 0.7), "#f6f6f6"];

type Props = {
  theme: FormTheme;
  onChange: (t: FormTheme) => void;
  onPickHeader: () => void;
  uploading: boolean;
};

export function ThemeMenu({ theme, onChange, onPickHeader, uploading }: Props) {
  return (
    <Menu
      className="w-72 px-5 py-4"
      trigger={({ toggle }) => (
        <button className="icon-btn" onClick={toggle} aria-label="Sesuaikan tema" title="Sesuaikan tema">
          <Palette size={20} />
        </button>
      )}
    >
      {(close) => (
        <div>
          <p className="text-base font-medium">Tema</p>
          <p className="mt-4 text-xs font-medium uppercase tracking-wide text-[var(--muted)]">Header</p>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              className="btn btn-outline h-9 px-3"
              disabled={uploading}
              onClick={() => (onPickHeader(), close())}
            >
              {uploading ? <LoaderCircle size={18} className="animate-spin" /> : <ImagePlus size={18} />}
              {theme.headerImageUrl ? "Ganti gambar" : "Pilih gambar"}
            </button>
            {theme.headerImageUrl && (
              <button
                type="button"
                className="icon-btn"
                aria-label="Hapus gambar header"
                title="Hapus gambar header"
                onClick={() => onChange({ ...theme, headerImageUrl: undefined })}
              >
                <Trash2 size={18} />
              </button>
            )}
          </div>
          <p className="mt-4 text-xs font-medium uppercase tracking-wide text-[var(--muted)]">Warna</p>
          <div className="mt-2 grid grid-cols-6 gap-2">
            {COLORS.map((c) => (
              <Swatch
                key={c}
                color={c}
                selected={theme.color.toLowerCase() === c}
                onClick={() => onChange({ ...theme, color: c, background: tint(c, 0.9) })}
              />
            ))}
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm text-[var(--muted)]">
            <input
              type="color"
              value={theme.color}
              onChange={(e) => onChange({ ...theme, color: e.target.value, background: tint(e.target.value, 0.9) })}
              className="h-7 w-9 cursor-pointer rounded border border-[var(--line)] bg-white"
            />
            Warna khusus
          </label>
          <p className="mt-4 text-xs font-medium uppercase tracking-wide text-[var(--muted)]">Latar belakang</p>
          <div className="mt-2 flex gap-2">
            {backgrounds(theme.color).map((bg) => (
              <Swatch
                key={bg}
                color={bg}
                bordered
                selected={theme.background.toLowerCase() === bg}
                onClick={() => onChange({ ...theme, background: bg })}
              />
            ))}
          </div>
        </div>
      )}
    </Menu>
  );
}

function Swatch({ color, selected, bordered, onClick }: { color: string; selected: boolean; bordered?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Warna ${color}`}
      aria-pressed={selected}
      className={`flex h-8 w-8 items-center justify-center rounded-full transition hover:scale-110 ${bordered ? "border border-[var(--line)]" : ""}`}
      style={{ background: color }}
    >
      {selected && <Check size={16} className={bordered ? "text-[var(--text)]" : "text-white"} />}
    </button>
  );
}
