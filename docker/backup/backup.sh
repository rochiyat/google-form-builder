#!/usr/bin/env bash
# Backup Formbuilder ke /backups:
#   db/formbuilder-<waktu UTC>.dump   pg_dump format custom (semua tabel, termasuk state kolaborasi)
#   files/                            mirror bucket S3 (gambar, file jawaban, export)
#   files-deleted/<tanggal>/          file yang dihapus/ditimpa di bucket sejak backup sebelumnya
#   last-success                      waktu backup terakhir yang berhasil (untuk monitoring)
#
# Pemakaian: backup.sh once | loop   (loop = setiap hari pukul BACKUP_AT, zona TZ)
#
# Env:
#   PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE   koneksi PostgreSQL (standar libpq)
#   S3_ENDPOINT S3_ACCESS_KEY S3_SECRET_KEY S3_BUCKET S3_REGION S3_USE_SSL
#                                  kosongkan S3_ENDPOINT untuk melewati backup file
#   BACKUP_AT=02:00                jam backup harian
#   BACKUP_KEEP_DAYS=14            umur dump dan files-deleted yang disimpan (3 dump terbaru selalu disimpan)
#   BACKUP_REMOTE                  tujuan offsite rclone, mis. "offsite:formbuilder-backup"; konfigurasi
#                                  remote lewat env RCLONE_CONFIG_OFFSITE_* (lihat README "Backup")
set -euo pipefail

DIR=/backups
KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
AT=${BACKUP_AT:-02:00}

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

# Remote rclone "src" untuk bucket aplikasi, dikonfigurasi lewat env agar tidak perlu file config.
if [[ -n "${S3_ENDPOINT:-}" ]]; then
  scheme=http
  [[ "${S3_USE_SSL:-false}" == "true" ]] && scheme=https
  export RCLONE_CONFIG_SRC_TYPE=s3
  export RCLONE_CONFIG_SRC_PROVIDER=Other
  export RCLONE_CONFIG_SRC_ENDPOINT="$scheme://$S3_ENDPOINT"
  export RCLONE_CONFIG_SRC_ACCESS_KEY_ID="${S3_ACCESS_KEY:?}"
  export RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY="${S3_SECRET_KEY:?}"
  export RCLONE_CONFIG_SRC_REGION="${S3_REGION:-garage}"
  export RCLONE_CONFIG_SRC_FORCE_PATH_STYLE=true
fi

backup_once() {
  local stamp day tmp out
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  day=$(date -u +%Y-%m-%d)
  mkdir -p "$DIR/db" "$DIR/files" "$DIR/files-deleted"

  out="$DIR/db/formbuilder-$stamp.dump"
  tmp="$out.partial"
  log "dump database ${PGDATABASE:-?} -> $out"
  pg_dump --format=custom --compress=6 --no-owner --file="$tmp"
  pg_restore --list "$tmp" >/dev/null # dump yang rusak tidak boleh menggantikan yang baik
  mv "$tmp" "$out"

  if [[ -n "${S3_ENDPOINT:-}" ]]; then
    log "mirror bucket ${S3_BUCKET:?} -> $DIR/files"
    rclone sync "src:$S3_BUCKET" "$DIR/files" --fast-list --checksum \
      --backup-dir "$DIR/files-deleted/$day" --stats-one-line --stats 0 -q
  else
    log "S3_ENDPOINT kosong: backup file dilewati"
  fi

  # Retensi: hapus dump lebih tua dari KEEP_DAYS, tetapi selalu sisakan 3 terbaru.
  local dumps f
  mapfile -t dumps < <(ls -1t "$DIR"/db/formbuilder-*.dump)
  for f in "${dumps[@]:3}"; do
    if [[ -n $(find "$f" -mtime "+$KEEP_DAYS") ]]; then
      log "hapus dump lama $f"
      rm -f "$f"
    fi
  done
  find "$DIR/files-deleted" -mindepth 1 -maxdepth 1 -type d -mtime "+$KEEP_DAYS" -exec rm -rf {} +
  find "$DIR/db" -name '*.partial' -type f -delete

  if [[ -n "${BACKUP_REMOTE:-}" ]]; then
    log "salin ke offsite $BACKUP_REMOTE"
    rclone copy "$DIR/db" "$BACKUP_REMOTE/db" -q
    rclone sync "$DIR/files" "$BACKUP_REMOTE/files" --fast-list -q \
      --backup-dir "$BACKUP_REMOTE/files-deleted/$day"
  fi

  date -u +%Y-%m-%dT%H:%M:%SZ >"$DIR/last-success"
  log "backup selesai ($(du -sh "$out" | cut -f1) dump)"
}

seconds_until() {
  local now target
  now=$(date +%s)
  target=$(date -d "$(date +%Y-%m-%d) $1" +%s)
  ((target <= now)) && target=$((target + 86400))
  echo $((target - now))
}

case "${1:-loop}" in
once)
  backup_once
  ;;
loop)
  log "backup harian pukul $AT (${TZ:-UTC}), retensi $KEEP_DAYS hari"
  while true; do
    wait=$(seconds_until "$AT")
    log "backup berikutnya dalam $((wait / 60)) menit"
    sleep "$wait"
    # Kegagalan satu malam dicatat, tetapi loop tetap berjalan untuk hari berikutnya.
    backup_once || log "BACKUP GAGAL (exit $?)"
  done
  ;;
*)
  echo "pemakaian: backup.sh once|loop" >&2
  exit 2
  ;;
esac
