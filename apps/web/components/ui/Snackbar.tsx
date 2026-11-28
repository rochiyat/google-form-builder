"use client";

import { useEffect } from "react";
import { X } from "lucide-react";

type Props = {
  message: string | null;
  onClose: () => void;
  /** Kelas posisi tambahan, mis. agar tidak tertutup toolbar bawah di ponsel. */
  className?: string;
  /** Tombol aksi opsional, mis. "Urungkan". */
  action?: { label: string; onClick: () => void };
};

export function Snackbar({ message, onClose, className = "bottom-4", action }: Props) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onClose, 5000);
    return () => clearTimeout(t);
  }, [message, onClose]);

  if (!message) return null;
  return (
    <div
      role="status"
      className={`fixed left-4 right-4 z-50 flex items-center gap-3 rounded bg-[#323232] py-2 pl-4 pr-2 text-sm text-white shadow-lg sm:right-auto sm:max-w-md ${className}`}
    >
      <span className="flex-1">{message}</span>
      {action && (
        <button
          className="rounded px-2 py-1.5 font-medium text-[#8ab4f8] hover:bg-white/10"
          onClick={() => {
            action.onClick();
            onClose();
          }}
        >
          {action.label}
        </button>
      )}
      <button className="icon-btn h-8 w-8 text-white/80 hover:bg-white/10" onClick={onClose} aria-label="Tutup">
        <X size={18} />
      </button>
    </div>
  );
}
