"use client";

import { createContext, useContext, useRef, useState, type ChangeEvent } from "react";
import { IMAGE_ACCEPT, MAX_IMAGE_BYTES, uploadFile } from "@/lib/upload";

/** Disediakan Editor agar kartu mana pun bisa mengunggah gambar ke form ini. */
export const EditorContext = createContext<{ formId: string; notify: (msg: string) => void }>({
  formId: "",
  notify: () => {},
});

/** Input file tersembunyi + status upload untuk satu tombol "pilih gambar". */
export function useImagePicker(onUploaded: (url: string) => void) {
  const { formId, notify } = useContext(EditorContext);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function onChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // agar file yang sama bisa dipilih lagi
    if (!file) return;
    if (!IMAGE_ACCEPT.split(",").includes(file.type)) return notify("Gunakan gambar PNG, JPG, GIF, atau WebP.");
    if (file.size > MAX_IMAGE_BYTES) return notify("Ukuran gambar maksimal 5 MB.");
    setUploading(true);
    try {
      const { fileUrl } = await uploadFile(`/forms/${formId}/assets`, file);
      if (fileUrl) onUploaded(fileUrl);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Upload gagal.");
    } finally {
      setUploading(false);
    }
  }

  return {
    pick: () => input.current?.click(),
    uploading,
    input: <input ref={input} type="file" accept={IMAGE_ACCEPT} hidden onChange={onChange} />,
  };
}
