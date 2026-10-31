import { api } from "@/lib/api";
import { AppLogo } from "@/components/ui/AppLogo";

const ERRORS: Record<string, string> = {
  denied: "Login dibatalkan.",
  state: "Sesi login kedaluwarsa atau tidak valid. Coba lagi.",
  exchange: "Gagal menghubungi Google. Coba lagi.",
  userinfo: "Gagal membaca profil Google. Coba lagi.",
  unverified: "Email akun Google ini belum terverifikasi.",
  conflict: "Email ini sudah terhubung dengan akun Google lain.",
};

type Props = { searchParams: Promise<{ next?: string; error?: string }> };

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: Props) {
  const { next = "/forms", error } = await searchParams;
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/forms";
  const { authMode } = await api<{ authMode: "google" | "dev" }>("/auth/config").catch(() => ({
    authMode: "google" as const,
  }));
  const q = encodeURIComponent(safeNext);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-white px-4 py-10 sm:bg-[#f0f4f9]">
      <div className="w-full max-w-md bg-white sm:rounded-3xl sm:p-10 sm:shadow-sm">
        <div className="flex items-center gap-3">
          <AppLogo size={40} />
          <span className="text-xl text-[var(--muted)]">Formbuilder</span>
        </div>
        <h1 className="mt-8 text-[32px] leading-tight">Masuk</h1>
        <p className="mt-3 text-[var(--muted)]">Buat formulir, kumpulkan respons, dan lihat ringkasannya di satu tempat.</p>

        {error && (
          <p role="alert" className="mt-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
            {ERRORS[error] ?? "Login gagal."}
          </p>
        )}

        {authMode === "google" ? (
          <a
            href={`/api/auth/google/start?redirect=${q}`}
            className="mt-8 flex h-11 w-full items-center justify-center gap-3 rounded-full border border-[var(--line)] bg-white px-4 text-sm font-medium transition hover:bg-gray-50"
          >
            <GoogleMark />
            Masuk dengan Google
          </a>
        ) : (
          <form action="/api/auth/dev/login" method="get" className="mt-8 space-y-4">
            <p className="rounded-md bg-amber-50 px-4 py-3 text-xs text-amber-800">
              Mode dev: login tanpa Google. Jangan dipakai di produksi.
            </p>
            <input type="hidden" name="redirect" value={safeNext} />
            <label className="block">
              <span className="sr-only">Email</span>
              <input
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="Email"
                className="h-14 w-full rounded border border-gray-400 px-4 outline-none transition focus:border-2 focus:border-[#0b57d0] focus:px-[15px]"
              />
            </label>
            <div className="flex justify-end">
              <button className="btn h-10 rounded-full bg-[#0b57d0] px-6 text-white hover:shadow-md">Masuk</button>
            </div>
          </form>
        )}
      </div>
      <p className="mt-6 text-xs text-[var(--muted)]">Dengan masuk, Anda dapat membuat dan mengelola formulir.</p>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 7.1-10 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
