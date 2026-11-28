import type { Answers, FormSchema, FormSettings, FormTheme } from "@formbuilder/form-schema";

// Di browser: origin yang sama (diproksikan Next ke API). Di server: langsung ke API.
const SERVER_API = process.env.API_INTERNAL_URL ?? "http://localhost:8080";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const browser = typeof window !== "undefined";
  const base = browser ? "" : SERVER_API;
  const res = await fetch(`${base}/api${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  // Sesi habis saat membuka halaman editor/dashboard -> kembali ke login.
  if (res.status === 401 && browser && !path.startsWith("/public") && !path.startsWith("/auth")) {
    window.location.href = loginUrl(window.location.pathname + window.location.search);
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? res.statusText, body.fields);
  return body as T;
}

export interface FormSummary {
  id: string;
  title: string;
  slug: string;
  status: "draft" | "published";
  /** Peran user saat ini atas form ini. */
  role: "owner" | "editor" | "viewer";
  ownerEmail: string;
  /** Folder pribadi user saat ini tempat form ini ditaruh; null = tanpa folder. */
  folderId: string | null;
  responseCount: number;
  updatedAt: string;
}

/** Formulir di Sampah (hanya pemilik). */
export interface TrashedForm {
  id: string;
  title: string;
  status: "draft" | "published";
  responseCount: number;
  deletedAt: string;
}

export interface Folder {
  id: string;
  name: string;
  formCount: number;
  updatedAt: string;
}

export interface Collaborator {
  userId: string;
  email: string;
  name: string;
  avatarUrl: string;
  role: "owner" | "editor" | "viewer";
}

export interface Collaborators {
  people: Collaborator[];
  /** true hanya untuk pemilik form. */
  canManage: boolean;
}

export interface EditableForm {
  id: string;
  title: string;
  description: string;
  slug: string;
  status: "draft" | "published";
  role: "owner" | "editor" | "viewer";
  schema: FormSchema;
  settings: FormSettings;
  theme: FormTheme;
  revision: number;
  /** Bagian dari nama dokumen kolaborasi; naik bila draft diubah di luar editor kolaboratif. */
  collabEpoch: number;
}

export interface PublicForm {
  versionId: string;
  /** Site key Cloudflare Turnstile; kosong bila captcha nonaktif (lokal). */
  captchaSiteKey?: string;
  title: string;
  description: string;
  schema: FormSchema;
  settings: FormSettings;
  theme: FormTheme;
}

export interface ResponseRow {
  id: string;
  email: string | null;
  answers: Answers;
  score: number | null;
  maxScore: number | null;
  /** Poin per pertanyaan kuis (otomatis, bisa diubah pemilik). */
  grades: Record<string, number>;
  scoreReleasedAt: string | null;
  submittedAt: string;
  /** Terisi bila responden mengedit responsnya. */
  updatedAt: string | null;
}

export interface ExportJob {
  id: string;
  status: "pending" | "done" | "failed";
  rowCount: number | null;
  error: string | null;
}

export interface Stat {
  questionId: string;
  optionId: string;
  count: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
}

export const loginUrl = (next: string) => `/login?next=${encodeURIComponent(next)}`;

export async function getMe(): Promise<User | null> {
  try {
    return (await api<{ user: User }>("/auth/me")).user;
  } catch {
    return null;
  }
}

export async function logout() {
  await api("/auth/logout", { method: "POST" });
  window.location.href = "/login";
}
