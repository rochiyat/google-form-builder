# Formbuilder

Form builder setara Google Forms. Monorepo: **Next.js** (web) + **Go Fiber** (api) + **PostgreSQL**,
plus layanan **Hocuspocus/Yjs** (collab) untuk penyuntingan bersama secara real-time.
Rencana lengkap ada di dokumen "Rencana Aplikasi Form Builder".

```
formbuilder/
├─ apps/
│  ├─ web/                    Next.js 15 (App Router) + Tailwind 4 + dnd-kit + Zustand
│  │  ├─ app/forms/           dashboard
│  │  ├─ app/forms/[id]/edit  editor (autosave, drag & drop, undo/redo, section, percabangan)
│  │  ├─ app/forms/[id]/responses  ringkasan + individual + export CSV/XLSX
│  │  └─ app/f/[slug]/        halaman publik (SSR)
│  ├─ collab/                 Node + Hocuspocus 4: kolaborasi real-time editor (Yjs)
│  └─ api/                    Go 1.24 + Fiber v2 + pgx v5
│     ├─ cmd/api/             entrypoint API
│     ├─ cmd/worker/          worker antrean Asynq (ringkasan, email, export XLSX)
│     ├─ internal/formschema/ tipe skema + validasi submission (+ unit test)
│     ├─ internal/store/      akses PostgreSQL
│     ├─ internal/httpapi/    router & handler
│     ├─ internal/blob/       storage S3-compatible (presigned URL)
│     ├─ internal/jobs/       tugas antrean + pembuat XLSX
│     ├─ internal/mail/       pengirim email SMTP
│     ├─ internal/observe/    log akses, metrik Prometheus, Sentry, tracing OpenTelemetry
│     ├─ internal/migrate/    runner migrasi (format goose)
│     └─ migrations/          SQL
├─ packages/form-schema/      kontrak skema: schema.json + tipe TS + logika percabangan
├─ packages/form-collab/      pemetaan snapshot editor <-> dokumen Yjs (dipakai web & collab)
├─ loadtest/submit.js         load test k6 untuk endpoint publik (buka formulir + submit)
├─ deploy/Caddyfile           edge proxy: /api -> Go, /collab -> Hocuspocus, lainnya -> Next.js
├─ docker/garage/garage.toml  konfigurasi storage Garage
├─ docker/backup/             backup harian (pg_dump + mirror bucket) dan restore
└─ docker-compose.yml         caddy, postgres, redis, garage, api, worker, collab, backup, web
```

## Menjalankan

**Semua lewat Docker:**

```bash
cp .env.example .env        # isi SESSION_SECRET dan COLLAB_SECRET (openssl rand -hex 32)
docker compose up --build
# buka http://localhost  (lewat Caddy; API & web tidak diekspos langsung)
```

**Mode development:**

```bash
docker compose up -d postgres

# API (migrasi jalan otomatis saat start)
cd apps/api
cp .env.example .env        # isi SESSION_SECRET; AUTH_MODE=dev bila belum punya kredensial Google
go mod tidy
set -a; . ./.env; set +a; go run ./cmd/api
# Worker (terminal lain; butuh REDIS_URL): set -a; . ./.env; set +a; go run ./cmd/worker

# Web (terminal lain, dari root repo)
pnpm install
cp apps/web/.env.example apps/web/.env.local
pnpm dev:web

# Collab (terminal lain; opsional, lihat "Kolaborasi real-time")
cp apps/collab/.env.example apps/collab/.env   # COLLAB_SECRET sama dengan apps/api/.env
pnpm dev:collab
```

Test: `pnpm test:api` (validasi & percabangan), `pnpm test:collab` (pemetaan Yjs), `pnpm test:schema`
(urutan acak) dan `pnpm typecheck`.

## Yang sudah jalan

- Dashboard: buat, buka, hapus form. Hapus memindahkan form ke **Sampah** (ikon sampah di dashboard,
  `/forms/trash`); pemilik bisa memulihkannya dari sana atau lewat "Urungkan" di snackbar. Memulihkan
  mengembalikan link publik, respons, kolaborator, dan folder. Dari Sampah, pemilik juga bisa
  **hapus permanen** satu formulir (menu ⋮) atau **Kosongkan Sampah**. Worker mengosongkan Sampah
  otomatis setiap jam untuk formulir yang sudah lebih lama dari `TRASH_RETENTION` (bawaan `720h` = 30
  hari). Hapus permanen ikut menghapus respons, versi, statistik, dan semua file formulir di storage
  (`forms/<id>/`, `responses/<id>/`, `exports/<id>/`).
- Buat salinan (menu ⋮ kartu formulir): pemilik, Editor, dan Pelihat bisa menyalin. Salinan menjadi
  milik penyalin dengan judul "Salinan dari …", berstatus draf, membawa pertanyaan, setelan, dan tema,
  tanpa respons atau kolaborator, dan masuk ke folder penyalin yang sama. Gambar header dan gambar item
  ikut disalin di storage sehingga tidak bergantung pada formulir asal.
- Folder pribadi di dashboard: buat, ganti nama, hapus (formulir di dalamnya kembali ke "Formulir saya"),
  pindahkan formulir lewat menu ⋮ > Pindahkan ke…, dan buat formulir langsung di dalam folder yang dibuka.
  Penempatan bersifat per pengguna: kolaborator bisa menaruh formulir yang dibagikan ke foldernya sendiri
  tanpa mengubah susunan folder pemilik. Penelusuran mencakup semua folder.
- Editor: 12 tipe pertanyaan + blok judul, opsi "Lainnya", drag & drop, duplikat, wajib diisi,
  section dengan percabangan "go to section", setelan, warna tema, undo/redo, autosave dengan
  optimistic locking (409 bila form diubah di tab lain).
- Kolaborasi real-time antar editor (Yjs): perubahan langsung, avatar dan penanda kartu yang sedang
  disunting orang lain, urungkan hanya untuk perubahan sendiri. Lihat [Kolaborasi real-time](#kolaborasi-real-time).
- Publish membuat `form_versions` baru; respons selalu merujuk versi yang diisi.
- Halaman publik SSR: navigasi multi-section mengikuti percabangan, validasi client.
- Acak urutan: setelan "Acak urutan pertanyaan" (tab Setelan) mengacak pertanyaan di dalam setiap
  section; blok judul, gambar, dan video tetap di tempatnya. "Acak urutan opsi" (menu ⋮ kartu pilihan
  ganda, kotak centang, drop-down) mengacak opsi; "Lainnya" tetap terakhir. Urutan dibuat per kunjungan
  dari seed yang dibuat server (`shuffleForm` di `packages/form-schema`), jadi hasil render server dan
  browser sama. Percabangan tetap dihitung dari urutan asli, sama dengan server.
- Server memvalidasi ulang: hanya section yang benar-benar dilalui yang dicek, jawaban dari
  section yang dilewati dibuang, opsi/skala/grid/tanggal/regex/email diverifikasi, skor quiz dihitung.
  Kunci jawaban quiz tidak pernah dikirim ke browser responden.
- Respons: ringkasan per pertanyaan dari `question_stats`, tabel individual, export CSV dan Excel (XLSX).
  Pemilik dan Editor bisa menghapus satu respons (ikon sampah di tab Individual) atau semua respons
  (menu ⋮). Statistik ringkasan ikut dikurangi dan file jawaban dihapus dari storage.
- Gambar header formulir (menu Tema), upload gambar untuk item gambar, dan pertanyaan "Upload file"
  (batas jumlah, ukuran, dan jenis file). Lihat [Storage](#storage).
- Validasi respons (menu ⋮ kartu pertanyaan): angka (rentang/bilangan bulat), email, URL, panjang
  teks, regex untuk jawaban singkat/paragraf, dan jumlah pilihan untuk kotak centang. Responden melihat
  error saat mengetik (`validationMessage` di `packages/form-schema`); server tetap memvalidasi ulang.
- Notifikasi email ke pemilik saat ada respons baru (tab Setelan). Lihat [Worker](#worker).
- Berbagi ke kolaborator (ikon orang+ di header editor): undang lewat email sebagai Editor atau
  Pelihat, ubah peran, cabut akses; kolaborator bisa keluar sendiri. Hanya pemilik yang mengelola akses
  dan menghapus form. Pelihat melihat editor dalam mode baca-saja. Email undangan dikirim worker;
  akun undangan tersambung saat orang itu login Google dengan email yang sama.
- Template di dashboard (kontak, konfirmasi kehadiran, umpan balik, pendaftaran, kuis), didefinisikan
  di `apps/web/lib/templates.ts`.
- Link isian otomatis (menu ⋮ editor): `?p.<idPertanyaan>=<nilai>`; pilihan memakai label opsi.
- Kirim / sematkan (menu ⋮ editor): link atau kode iframe. Hanya `/f/*` yang boleh di-iframe
  (`frame-ancestors *`); halaman lain tetap `SAMEORIGIN` (Caddyfile + `next.config.ts`).
- Edit respons setelah mengirim (setelan "Izinkan edit"): link `/f/<slug>/edit/<id>#t=<token>`.
  Token ada di fragmen URL sehingga tidak masuk log server, dan disimpan sebagai SHA-256.
  Saat diedit, statistik lama dikurangi dan skor dihitung ulang.
- Kuis: kunci jawaban & poin per pertanyaan, nilai maksimum menghitung pertanyaan yang tidak dijawab,
  penilaian manual per pertanyaan di tab Respons, dan rilis nilai "langsung" atau "manual"
  (dikirim lewat email oleh worker).

## Kontrak skema

`packages/form-schema/schema.json` adalah sumber kebenaran. Padanannya:
`packages/form-schema/src/index.ts` (TS) dan `apps/api/internal/formschema/types.go` (Go).
Fungsi percabangan `nextSectionIndex` (TS) dan `NextSection` (Go) **harus identik**.
Langkah berikutnya: bangkitkan tipe TS dan struct Go dari `schema.json` di CI (mis. `quicktype`).

## Login

Login memakai **Google OAuth** (authorization code + PKCE). Setelah login, API membuat sesi di
tabel `sessions` (yang disimpan hanya hash SHA-256 token) dan memasang cookie `fb_session`
(HttpOnly, SameSite=Lax, Secure di HTTPS, berlaku 30 hari, diperpanjang otomatis saat aktif).
Browser memanggil `/api/*` di origin web yang sama; Next.js meneruskannya ke API Go, jadi cookie
bersifat first-party dan tidak perlu CORS. Request yang mengubah data dari origin lain ditolak (CSRF).

**Menyiapkan Google OAuth:**

1. Google Cloud Console → APIs & Services → OAuth consent screen: isi nama aplikasi, scope `openid`, `email`, `profile`.
2. Credentials → Create credentials → OAuth client ID → tipe *Web application*.
3. Authorized redirect URI: `<WEB_ORIGIN>/api/auth/google/callback`
   (lokal via Docker: `http://localhost/api/auth/google/callback`; via `next dev`: `http://localhost:3000/api/auth/google/callback`).
4. Isi `.env`: `AUTH_MODE=google`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` (`openssl rand -hex 32`).

**Mode dev** (`AUTH_MODE=dev`): halaman login menampilkan kolom email dan siapa pun bisa masuk sebagai
email apa pun, tanpa Google. Hanya untuk lokal; API menolak mode ini bila `WEB_ORIGIN` memakai https.

Aturan akses: form hanya bisa dibaca/diedit pemiliknya (atau kolaborator di `form_permissions`).
Halaman publik `/f/:slug` tidak perlu login, kecuali form memakai setelan "Batasi 1 respons per user".

Test integrasi (provider Google & Turnstile palsu, PostgreSQL & Redis sungguhan):
`TEST_DATABASE_URL=postgres://... TEST_REDIS_URL=redis://... go test ./...`

## Anti-spam

**Rate limit (Redis, berlaku untuk semua instance API):**

| Endpoint | Batas | Kunci |
| --- | --- | --- |
| Submit respons | 10 / menit | IP + form |
| Submit respons | 60 / jam | IP |
| Login (Google / dev) | 20 / menit | IP |
| API editor | 300 / menit | user |

Melewati batas = HTTP 429 + header `Retry-After`. Bila Redis gangguan, request tetap dilayani
(fail-open) dan error dicatat, supaya form tidak ikut mati. Atur angka di `internal/httpapi/httpapi.go`.

**Cloudflare Turnstile** di setiap submit: token diverifikasi server ke Cloudflare (sekali pakai) dan
widget di-reset setelah submit gagal. Bila Cloudflare tak terjangkau, submit ditolak 503 (fail-closed).
Kunci dibuat di dash.cloudflare.com → Turnstile → Add site, lalu isi `TURNSTILE_SITE_KEY` dan
`TURNSTILE_SECRET_KEY`.

**IP klien:** rate limit hanya seaman IP yang dipakai. API membaca `X-Forwarded-For` **hanya** dari
`TRUSTED_PROXIES` (default Docker: IP Caddy) dan mengambil IP tidak tepercaya paling kanan. Caddy
menimpa header itu dengan IP asli, jadi IP palsu dari klien diabaikan. Jangan ekspos port API/web
langsung ke internet. Next.js sendiri **tidak** menambahkan IP klien, sehingga di mode `next dev`
(tanpa Caddy) semua request terlihat dari satu IP; itu wajar untuk lokal saja.

Bila Caddy ditaruh di belakang Cloudflare proxy, set `trusted_proxies` + `client_ip_headers CF-Connecting-IP`
di Caddyfile (lihat komentar di file).

**Produksi** (`WEB_ORIGIN` https) API menolak start bila `REDIS_URL` atau kunci Turnstile kosong.

## Storage

Gambar dan file jawaban disimpan di storage S3-compatible. Docker memakai
[Garage](https://garagehq.deuxfleurs.fr/); MinIO, AWS S3, atau Cloudflare R2 juga bisa (atur `S3_*`).
Image Docker MinIO tidak lagi dirilis publik, jadi Garage dipakai sebagai default.

Alur upload: browser meminta presigned URL ke API, lalu `PUT` langsung ke storage. `Content-Type`
dan `Content-Length` ikut ditandatangani, jadi file yang lebih besar dari yang dideklarasikan ditolak
storage. Saat submit, API memeriksa setiap file benar-benar ada di folder form itu
(`responses/<form>/…`) dan mencatatnya di `response_files`. Bucket tetap privat: gambar publik dan
unduhan file jawaban dilayani lewat redirect ke presigned GET (unduhan hanya untuk pemilik/kolaborator).

| Endpoint | Batas | Kunci |
| --- | --- | --- |
| Upload file responden | 20 / menit | IP + form |
| Upload file responden | 100 / jam | IP |
| Muat / simpan edit respons | 30 / menit | IP + form |

Inisialisasi Garage sekali (Docker):

```bash
docker compose up -d garage
G="docker compose exec garage /garage"
$G status                                   # salin ID node
$G layout assign -z dc1 -c 10G <ID-node>
$G layout apply --version 1
$G bucket create formbuilder
$G key create formbuilder-api               # salin Key ID & Secret ke .env (S3_ACCESS_KEY, S3_SECRET_KEY)
$G bucket allow --read --write --owner formbuilder --key formbuilder-api
# lalu isi S3_ENDPOINT=garage:3900 di .env dan jalankan ulang: docker compose up -d
```

Caddy meneruskan `/formbuilder/*` ke Garage, sehingga presigned URL memakai origin yang sama dengan
web (`S3_PUBLIC_URL` = `WEB_ORIGIN`). Untuk development tanpa Caddy, jalankan Garage dengan port
lokal dan set `S3_PUBLIC_URL` ke alamat itu; API memasang aturan CORS bucket untuk `WEB_ORIGIN` saat start.

File yatim (diunggah lalu formulir tidak jadi dikirim) belum dibersihkan otomatis; pasang lifecycle
rule pada prefix `responses/` di storage bila perlu.

## Worker

`cmd/worker` memproses antrean [Asynq](https://github.com/hibiken/asynq) di Redis yang sama dengan
rate limit. API hanya mengantre, jadi submit tetap ringan:

| Tugas | Kapan | Catatan |
| --- | --- | --- |
| `response:aggregate` | setiap submit | menambah `question_stats`; idempoten lewat `responses.aggregated_at`, aman di-retry |
| `form:notify` | submit, bila notifikasi aktif | dijadwalkan `NOTIFY_DELAY` (default 2m) dan unik per form, jadi respons beruntun digabung jadi satu email "N respons baru"; isi jawaban tidak ikut dikirim |
| `trash:purge` | setiap jam (scheduler Asynq di tiap worker; unik per jam) | menghapus permanen formulir yang sudah di Sampah lebih lama dari `TRASH_RETENTION`, termasuk file di storage |
| `export:xlsx` | tombol Unduh → Excel | file disimpan di `exports/<form>/<id>.xlsx`; kolom mengikuti draft terbaru, label opsi dari versi yang diisi responden |

Tanpa `REDIS_URL` (lokal minimal), ringkasan dihitung langsung saat submit, sedangkan notifikasi
dan export XLSX nonaktif. Bila antrean gagal saat submit, API juga menghitung ringkasan langsung.

Email memakai SMTP (`SMTP_*`; port 465 = TLS langsung, lainnya STARTTLS). Untuk lokal, jalankan
[Mailpit](https://mailpit.axllent.org/) dan set `SMTP_HOST=localhost`, `SMTP_PORT=1025`; email
terlihat di http://localhost:8025. Kolom waktu XLSX memakai zona `TZ` (default compose: Asia/Jakarta).

## Kolaborasi real-time

Beberapa editor dapat menyunting satu formulir bersamaan, seperti Google Forms:

- Perubahan tampil langsung di semua editor yang membuka formulir; avatar mereka muncul di header dan
  kartu yang sedang mereka sunting diberi bingkai berwarna berisi nama.
- Penggabungan per field: dua orang yang mengubah pertanyaan berbeda (atau field berbeda dari pertanyaan
  yang sama) tidak saling menimpa. Bila mengetik di field yang sama, penulis terakhir yang menang.
- Urungkan (Ctrl+Z) hanya membatalkan perubahan sendiri, bukan perubahan kolaborator.
- Pelihat menerima perubahan langsung tetapi tidak bisa mengubah (server menolak update dari koneksinya).
- Koneksi putus: editor tetap bisa dipakai ("Offline"); perubahan dikirim saat tersambung lagi.

Cara kerja: editor (`apps/web/lib/collab.ts`) membuka dokumen Yjs `form:<id>:<epoch>` di layanan
`apps/collab` (Hocuspocus). Layanan itu memeriksa akses dengan meneruskan cookie sesi ke
`GET /api/forms/:id`, lalu memuat dan menyimpan dokumen lewat endpoint internal API
`/internal/collab/forms/:id` (dijaga `COLLAB_SECRET`, tidak diekspos Caddy). API menyimpan draft JSON
(dipakai publikasi, respons, export) dan state Yjs dalam satu transaksi, kira-kira 1,5 detik setelah
perubahan terakhir; tombol Publikasikan meminta simpan segera lebih dulu.

Bila draft diubah di luar layanan collab (PATCH `/api/forms/:id`, mis. editor dalam mode cadangan),
`collab_epoch` naik: state Yjs lama tidak dipakai lagi dan editor yang masih memegangnya diminta memuat
ulang. Tanpa `NEXT_PUBLIC_COLLAB_URL`, atau bila layanan collab tidak tersambung dalam 6 detik, editor
kembali ke autosave biasa.

Uji ujung ke ujung (butuh API `AUTH_MODE=dev` dan collab berjalan):
`COLLAB_E2E=1 pnpm test:collab`.

Satu instance collab cukup untuk satu server. Untuk beberapa instance di belakang load balancer,
pasang `@hocuspocus/extension-redis` agar dokumen yang sama tersinkron antar instance.

## Observability

API dan worker menulis log JSON ke stdout. Setiap request tercatat satu baris `"msg":"request"`
berisi method, pola route, path tanpa query string, status, durasi (`ms`), `rid` (request ID, juga
dikirim di header `X-Request-ID`), dan IP. Status 4xx dicatat sebagai `WARN`, 5xx sebagai `ERROR`;
error tak terduga juga dicatat terpisah sebagai `"request failed"` dengan `rid` yang sama.

**Metrik Prometheus** ada di `GET /metrics` pada API (port 8080). Endpoint ini di luar `/api`, jadi
tidak diteruskan Caddy ke internet; scrape dari jaringan internal Docker (`api:8080/metrics`).

| Metrik | Isi |
| --- | --- |
| `formbuilder_http_requests_total{method,route,status}` | jumlah request per pola route |
| `formbuilder_http_request_duration_seconds{method,route}` | histogram durasi |
| `formbuilder_responses_submitted_total{kind}` | respons tersimpan (`new`, `edit`) |
| `go_*`, `process_*` | runtime Go dan proses |

Contoh alert awal: rasio status 5xx > 1% selama 5 menit, p95 `/api/public/forms/:slug/responses`
> 1 detik, dan file `backups/last-success` lebih tua dari 26 jam.

**Sentry** (`SENTRY_DSN`) menerima error tak terduga dari API (respons 500 dan panic) dan task worker
yang gagal, dengan tag route dan `request_id` untuk dicocokkan dengan log. Data pribadi tidak dikirim
(`SendDefaultPII` mati: tanpa IP, cookie, atau isi request). `APP_ENV` dan `APP_VERSION` dipakai
sebagai environment dan release.

**Tracing OpenTelemetry** aktif bila `OTEL_EXPORTER_OTLP_ENDPOINT` diisi (OTLP/HTTP). Setiap request
menjadi span, dengan span anak untuk setiap query PostgreSQL (teks SQL dengan placeholder, tanpa
nilai parameter). Variabel `OTEL_*` standar lain (header, sampler) dibaca langsung oleh SDK. Coba lokal:

```bash
docker run -d --name jaeger -p 16686:16686 -p 4318:4318 jaegertracing/all-in-one:1.65.0
# apps/api/.env: OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318, lalu buka http://localhost:16686
```

Layanan collab dan web belum mengirim ke Sentry/OTel; lognya tetap di stdout container.

## Bahasa (i18n)

Pemilik memilih **Bahasa formulir** di tab Setelan (Bahasa Indonesia atau English). Bahasa ini
dipakai untuk semua teks bawaan yang dilihat responden, yaitu tombol, petunjuk, tanda wajib, pesan
validasi di browser maupun dari server, unggah file, dan link edit respons. Atribut `lang` halaman
juga ikut diatur agar pembaca layar memakai pelafalan yang benar. Judul, pertanyaan, opsi, pesan
konfirmasi, dan pesan validasi kustom tetap seperti yang ditulis pemilik.

- Teks responden: [packages/form-schema/src/i18n.ts](packages/form-schema/src/i18n.ts). Menambah
  bahasa berarti menambah satu objek di sana dan satu entri di `LANGUAGES`.
- Pesan validasi server dibuat dalam bahasa Indonesia, lalu diterjemahkan oleh
  `formschema.Localize` ([i18n.go](apps/api/internal/formschema/i18n.go)) sebelum dikirim.
  `TestEveryMessageTranslated` gagal bila ada pesan bawaan baru yang belum diterjemahkan.
- Antarmuka pemilik (dashboard, editor, respons) dan email (undangan, nilai, notifikasi) masih
  hanya berbahasa Indonesia.

## Aksesibilitas

Target WCAG 2.2 level AA. Halaman responden, dashboard, editor, respons, dan login diaudit dengan
axe-core (aturan WCAG 2.0–2.2 A/AA) tanpa pelanggaran. Yang dijaga di kode:

- Pertanyaan memakai `fieldset`/`legend`; tanda wajib dibacakan "(wajib)", bukan "bintang".
- Validasi gagal: satu pengumuman ringkas (`role="alert"`), fokus pindah ke pertanyaan pertama yang
  salah, input ditandai `aria-invalid` dan terhubung ke pesan error lewat `aria-describedby`.
- Pindah halaman dan selesai mengirim memindahkan fokus ke judul, agar pembaca layar mulai dari atas.
- Rating bintang mengikuti pola radiogroup ARIA (Tab masuk sekali, panah/Home/End memilih).
- Warna tema pilihan pemilik otomatis digelapkan secukupnya bila kontrasnya dengan putih < 4.5:1
  ([lib/theme.ts](apps/web/lib/theme.ts)); warna error `--danger` lolos 4.5:1 di semua latar.
- Grid memakai header baris/kolom (`th scope`), progress multi-halaman memakai `role="progressbar"`.

Audit ulang setelah mengubah UI: buka halaman, lalu jalankan axe di konsol browser
(`axe.run(document, { runOnly: ['wcag2a','wcag2aa','wcag21aa','wcag22aa'] })` setelah memuat
`https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.3/axe.min.js`). axe tidak menangkap semuanya:
uji juga dengan keyboard saja dan pembaca layar (NVDA/VoiceOver) untuk alur isi dan kirim formulir.

## Load test

[loadtest/submit.js](loadtest/submit.js) (k6) menguji dua jalur responden sekaligus: membuka formulir
(`GET /api/public/forms/:slug`) dan mengirim respons (`POST .../responses`). Jawaban dibuat otomatis dari
skema formulir. Pakai formulir terbit khusus uji (setiap iterasi menyimpan respons), captcha nonaktif,
dan uji langsung ke API: lewat Caddy semua VU terlihat satu IP sehingga kena rate limit.

```bash
docker run --rm -i -e BASE_URL=http://host.docker.internal:8080 -e SLUG=<slug>   -e VIEW_RATE=100 -e SUBMIT_RATE=200 -e DURATION=1m grafana/k6:1.3.0 run - < loadtest/submit.js
# RESPECT_LIMITS=1: semua request dari satu IP, untuk memastikan rate limit menolak dengan 429
```

Ambang lulus: gagal < 1%, p95 buka formulir < 300 ms, p95 submit < 800 ms. Hasil lokal (laptop
pengembangan, satu instance API, PostgreSQL di Docker, formulir 8 pertanyaan, worker berjalan):

| Beban (per detik) | p95 buka | p95 submit | Gagal |
| --- | --- | --- | --- |
| 50 buka + 20 submit | 5 ms | 17 ms | 0% |
| 100 buka + 100 submit | 6 ms | 19 ms | 0% |
| 100 buka + 200 submit | 7 ms | 31 ms | 0% |

Worker menghitung ringkasan sekitar 250 respons/detik untuk satu formulir. Load test ini menemukan
deadlock pada agregasi paralel (urutan kunci baris `question_stats` mengikuti urutan acak map Go);
sudah diperbaiki dan dijaga `TestAggregateConcurrent`. Ukur ulang di server produksi sebelum acara
besar: angka di atas bukan jaminan kapasitas.

## Backup

Layanan `backup` berjalan setiap hari pukul `BACKUP_AT` (zona `TZ`) dan menulis ke `BACKUP_DIR`
(default `./backups` di host):

| Isi | Keterangan |
| --- | --- |
| `db/formbuilder-<waktu>.dump` | `pg_dump` format custom: semua data, termasuk respons, folder, dan state kolaborasi. Diverifikasi dengan `pg_restore --list` sebelum disimpan. |
| `files/` | mirror bucket (gambar, file jawaban, export). |
| `files-deleted/<tanggal>/` | file yang terhapus atau tertimpa di bucket sejak backup sebelumnya. |
| `last-success` | waktu backup terakhir yang berhasil; pantau agar tidak lebih tua dari 1 hari. |

Dump dan `files-deleted` disimpan `BACKUP_KEEP_DAYS` hari (3 dump terbaru selalu disimpan). Backup di
disk yang sama dengan server tidak melindungi dari kerusakan disk atau server hilang, jadi isi
`BACKUP_REMOTE` dan kredensial `RCLONE_CONFIG_OFFSITE_*` (lihat `.env.example`) agar setiap backup
juga disalin ke storage lain (R2, B2, S3).

```bash
docker compose run --rm backup once            # backup sekarang (mis. sebelum upgrade)
docker compose run --rm --entrypoint restore.sh backup list
```

Restore (menimpa data; wajib `--yes`):

```bash
docker compose stop api worker collab
docker compose run --rm --entrypoint restore.sh backup db --yes                    # dump terbaru
docker compose run --rm --entrypoint restore.sh backup db /backups/db/<file>.dump --yes
docker compose run --rm --entrypoint restore.sh backup files --yes                 # salin file kembali ke bucket
docker compose start api worker collab
```

Restore database berjalan dalam satu transaksi: bila gagal, database tidak berubah. Uji restore
berkala ke database terpisah, misalnya `createdb formbuilder_restore` lalu jalankan restore dengan
`-e PGDATABASE=formbuilder_restore`, dan bandingkan jumlah baris.

## Belum dikerjakan (sesuai roadmap)

| Fase | Item |
| --- | --- |
| 4 | Lanjutan: bahasa untuk antarmuka pemilik dan email; Sentry/OTel untuk layanan collab dan web |

Fase 1–3 selesai. Fase 4 inti selesai: backup, observability API/worker, load test, aksesibilitas (WCAG 2.2 AA), dan bahasa halaman responden. Catatan: ringkasan respons memakai label dari draft terbaru. Untuk akurasi penuh setelah pertanyaan
diubah, ambil skema per `version_id`.
