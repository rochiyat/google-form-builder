"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

type Props = {
  /** Tombol pemicu; terima `open` dan `toggle`. */
  trigger: (p: { open: boolean; toggle: () => void }) => ReactNode;
  /** Isi menu; panggil `close` setelah memilih item. */
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  /** Buka ke atas, untuk pemicu di dekat tepi bawah layar. */
  up?: boolean;
  className?: string;
};

export function Menu({ trigger, children, align = "right", up = false, className = "" }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div
          role="menu"
          className={`menu absolute ${align === "right" ? "right-0" : "left-0"} ${up ? "bottom-full mb-1" : "top-full mt-1"} ${className}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
