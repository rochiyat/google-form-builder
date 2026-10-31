export default function NotFound() {
  return (
    <main className="min-h-screen px-2 py-3 sm:px-4 sm:py-6">
      <div className="mx-auto max-w-[640px] overflow-hidden rounded-lg border border-[var(--line)] bg-white">
        <div className="h-2.5 bg-[var(--brand)]" />
        <div className="p-4 sm:p-6">
          <h1 className="text-[26px] leading-tight sm:text-[32px]">Formulir tidak ditemukan</h1>
          <p className="mt-3 text-sm text-[var(--muted)]">
            Formulir ini mungkin sudah dihapus atau belum dipublikasikan. Periksa kembali link dari pemilik formulir.
          </p>
        </div>
      </div>
    </main>
  );
}
