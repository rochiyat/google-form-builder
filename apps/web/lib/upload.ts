import { api, ApiError } from "./api";

export interface Uploaded {
  key: string;
  /** Hanya untuk gambar editor: URL publik yang bisa langsung dipakai di <img>. */
  fileUrl?: string;
}

/**
 * Minta presigned URL ke API, lalu kirim file langsung ke storage.
 * `path` adalah endpoint API, mis. `/forms/:id/assets` atau `/public/forms/:slug/uploads`.
 */
export async function uploadFile(path: string, file: File, extra: Record<string, string> = {}): Promise<Uploaded> {
  const p = await api<{ uploadUrl: string; contentType: string; key: string; fileUrl?: string }>(path, {
    method: "POST",
    body: JSON.stringify({ ...extra, fileName: file.name, contentType: file.type, size: file.size }),
  });
  const res = await fetch(p.uploadUrl, { method: "PUT", headers: { "Content-Type": p.contentType }, body: file });
  if (!res.ok) throw new ApiError(res.status, "Upload gagal. Periksa koneksi lalu coba lagi.");
  return { key: p.key, fileUrl: p.fileUrl };
}

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Nama file asli dari key `responses/<form>/<acak>/<nama>`. */
export const fileNameOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);
