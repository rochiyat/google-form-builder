import type { ReactNode } from "react";

/** Gambar header di atas kartu judul, rasio 4:1 seperti banner formulir. */
export function HeaderImage({ src, children }: { src: string; children?: ReactNode }) {
  return (
    <div className="group relative overflow-hidden rounded-lg border border-[var(--line)] bg-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="aspect-[4/1] w-full object-cover" />
      {children}
    </div>
  );
}
