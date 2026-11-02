import type { CSSProperties } from "react";
import type { FormTheme } from "@formbuilder/form-schema";

// WCAG 2.x: teks normal butuh kontras minimal 4.5:1.
const MIN_CONTRAST = 4.5;

function channels(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance([r, g, b]: [number, number, number]) {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: string, b: string): number {
  const ca = channels(a);
  const cb = channels(b);
  if (!ca || !cb) return 21;
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Warna tema pilihan pemilik dipakai sebagai latar tombol berteks putih dan sebagai warna teks
 * di atas putih. Bila kontrasnya kurang dari 4.5:1 (mis. oranye atau biru muda), warna digelapkan
 * sedikit demi sedikit sampai lolos, sehingga rona pilihan tetap terlihat.
 */
export function accessibleBrand(color: string): string {
  const c = channels(color);
  if (!c) return color;
  let [r, g, b] = c;
  for (let i = 0; i < 40 && contrast(toHex(r, g, b), "#ffffff") < MIN_CONTRAST; i++) {
    [r, g, b] = [r * 0.94, g * 0.94, b * 0.94];
  }
  return toHex(r, g, b);
}

const toHex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

/** Variabel CSS tema untuk halaman formulir (editor, respons, halaman responden). */
export function themeStyle(theme: FormTheme): CSSProperties {
  return { background: theme.background, ["--brand" as string]: accessibleBrand(theme.color) };
}
