# 🪶 Deploy hemat: menumpang di VPS ERP

Untuk pemakaian komunitas yang jarang. Formbuilder hanya menambah **3 container** (api, worker, web,
total ± 200–250 MB RAM) dan memakai layanan ERP yang sudah berjalan:

| Kebutuhan | Dipakai dari ERP | Catatan |
| --- | --- | --- |
| PostgreSQL | `iqrolife-db` (Postgres 15) | database & role `formbuilder` sendiri |
| Redis | `iqrolife-redis` | database nomor `5` (`REDIS_DB`) |
| Storage S3 | `minio` | bucket `formbuilder` + access key khusus bucket itu |
| HTTPS | `caddy` | satu blok domain baru |

Yang **tidak** dipasang: Garage, Caddy kedua, layanan backup bawaan, dan kolaborasi real-time
(editor kembali ke autosave biasa; satu formulir sebaiknya disunting satu orang dalam satu waktu).

Image dibuild oleh GitHub Actions (`.github/workflows/images.yml`) ke
`ghcr.io/rochiyat/formbuilder-api` dan `ghcr.io/rochiyat/formbuilder-web` setiap push ke `master`.
VPS hanya menarik image jadi, jadi tidak butuh RAM untuk build.

> Semua perintah di bawah dijalankan di VPS sebagai `ubuntu`. Ganti `forms.iqrolife.id` bila memakai
> domain lain.

## 1. Siapkan dari luar VPS

1. **DNS**: record `A` `forms.iqrolife.id` → IP VPS.
2. **Google OAuth** (Google Cloud Console → Credentials → OAuth client ID, *Web application*):
   redirect URI `https://forms.iqrolife.id/api/auth/google/callback`.
3. **Cloudflare Turnstile** → Add site → domain `forms.iqrolife.id`.
4. **Image GHCR**: pastikan workflow *Build & Push Images* sukses. Package GHCR baru berstatus privat;
   VPS perlu `docker login ghcr.io` (token `read:packages`) bila belum, atau jadikan package publik.

## 2. Database

```bash
DB_PASSWORD=$(openssl rand -hex 24); echo "$DB_PASSWORD"   # simpan untuk .env
docker exec -i iqrolife-db psql -U postgres -v ON_ERROR_STOP=1 <<SQL
CREATE ROLE formbuilder LOGIN PASSWORD '$DB_PASSWORD';
CREATE DATABASE formbuilder OWNER formbuilder;
REVOKE CONNECT ON DATABASE formbuilder FROM PUBLIC;
SQL
```

Tabel dibuat otomatis oleh `formbuilder-api` saat start (migrasi).

## 3. Bucket & access key MinIO

Akun root MinIO dipakai sekali untuk membuat bucket dan user khusus, tanpa mengetik password
(diambil dari env container):

```bash
S3_SECRET_KEY=$(openssl rand -hex 24); echo "$S3_SECRET_KEY"   # simpan untuk .env; access key = formbuilder
docker exec -e S3_SECRET_KEY="$S3_SECRET_KEY" minio sh -c '
  set -e
  mc alias set fb http://localhost:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
  mc mb --ignore-existing fb/formbuilder
  cat > /tmp/formbuilder-policy.json <<JSON
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:*"],
 "Resource":["arn:aws:s3:::formbuilder","arn:aws:s3:::formbuilder/*"]}]}
JSON
  mc admin user add fb formbuilder "$S3_SECRET_KEY"
  mc admin policy create fb formbuilder-rw /tmp/formbuilder-policy.json
  mc admin policy attach fb formbuilder-rw --user formbuilder
  rm /tmp/formbuilder-policy.json; mc alias rm fb >/dev/null'
```

Bucket tetap privat. Browser mengunggah dan mengunduh lewat presigned URL di
`https://forms.iqrolife.id/formbuilder/...` (same-origin, diteruskan Caddy ke MinIO), jadi tidak
perlu aturan CORS.

## 4. Konfigurasi & jalankan

```bash
mkdir -p ~/formbuilder && cd ~/formbuilder
# salin docker-compose.yml dan .env.example dari folder deploy/vps-erp repo ini
cp .env.example .env && chmod 600 .env
nano .env    # isi DB_PASSWORD, S3_ACCESS_KEY=formbuilder, S3_SECRET_KEY, SESSION_SECRET (openssl rand -hex 32),
             # GOOGLE_*, TURNSTILE_*, dan SMTP_* bila email dipakai
docker compose pull && docker compose up -d
docker compose logs -f formbuilder-api    # tunggu sampai tidak ada error dan server berjalan
```

## 5. Caddy

Backup lalu tambahkan isi [`Caddyfile.snippet`](Caddyfile.snippet) ke akhir `~/erp/Caddyfile`.
Tulis dengan `>>` agar inode file tetap sama (Caddyfile di-bind mount sebagai satu file):

```bash
cd ~/erp
cp Caddyfile "Caddyfile.bak-formbuilder-$(date +%Y%m%d_%H%M%S)"
cat ~/formbuilder/Caddyfile.snippet >> Caddyfile
docker exec caddy caddy validate --config /etc/caddy/Caddyfile && docker exec caddy caddy reload --config /etc/caddy/Caddyfile
```

## 6. Cek

```bash
docker exec formbuilder-web wget -qO- http://formbuilder-api:8080/healthz   # ok
curl -sI https://forms.iqrolife.id | head -1                                 # HTTP/2 200
docker stats --no-stream formbuilder-api formbuilder-worker formbuilder-web
```

Lalu dari browser: login Google, buat formulir dengan gambar header dan pertanyaan "Upload file",
terbitkan, isi dari jendela privat, dan pastikan respons, file, dan export Excel muncul.

## 7. Backup

`pg_dumpall` harian di `~/scripts/backup-db.sh` sudah ikut mencakup database `formbuilder`. Tambahkan
dump tersendiri dan salinan bucket agar file jawaban juga terlindungi:

```bash
# di loop dump per database:
for DB in db_iqrolife db_kss db_notification ftd formbuilder; do
```

```bash
# blok baru setelah backup bucket ftd (pola sama):
if docker ps --format '{{.Names}}' | grep -qx minio; then
    echo "Backing up MinIO bucket formbuilder..."
    docker exec minio sh -c 'rm -rf /tmp/fb-files && mkdir -p /tmp/fb-files && mc alias set bk http://localhost:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mc mirror --quiet bk/formbuilder /tmp/fb-files >/dev/null && mc alias rm bk >/dev/null'
    docker cp minio:/tmp/fb-files - | gzip > "$BACKUP_DIR/formbuilder_files_${TIMESTAMP}.tar.gz"
    docker exec minio rm -rf /tmp/fb-files
fi
# dan di bagian pruning:
find "$BACKUP_DIR" -type f -name "formbuilder_files_*.tar.gz" -mtime +$RETENTION_DAYS -delete
```

## Update & rollback

```bash
cd ~/formbuilder
docker compose pull && docker compose up -d          # versi terbaru (tag latest)
# kunci/rollback ke commit tertentu: set FORMBUILDER_TAG=sha-<7 karakter> di .env, lalu
docker compose up -d
```

Migrasi database hanya maju; sebelum rollback melewati migrasi baru, restore dump database dulu.

## Catatan

- **RAM**: limit container api 128 MB, worker 128 MB, web 224 MB; pemakaian nyata saat sepi jauh di
  bawahnya. VPS ini sudah memakai swap, jadi pantau `free -h` beberapa hari pertama (Beszel).
- **Redis** ERP memakai `maxmemory 64mb` + `allkeys-lru`. Bila Redis penuh, kunci antrean atau rate
  limit bisa tergusur. Pemakaian saat ini hanya beberapa MB, jadi aman untuk beban komunitas.
- **Kolaborasi real-time** nonaktif karena image web dibuild dengan `NEXT_PUBLIC_COLLAB_URL` kosong.
  Untuk mengaktifkannya perlu container `collab` dan build web dengan `/collab`.
- **Hapus total**: `docker compose down` di `~/formbuilder`, hapus blok domain di Caddyfile, lalu
  `DROP DATABASE formbuilder; DROP ROLE formbuilder;` dan `mc rb --force .../formbuilder`.
