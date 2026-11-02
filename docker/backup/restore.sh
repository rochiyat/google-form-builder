#!/usr/bin/env bash
# Pulihkan dari /backups (lihat backup.sh). Menimpa data yang ada, jadi wajib --yes.
#
#   restore.sh list                       daftar dump yang tersedia
#   restore.sh db [<file.dump>] --yes     pulihkan database (default: dump terbaru)
#   restore.sh files --yes                salin kembali file ke bucket (file yang ada tidak dihapus)
#
# Hentikan api, worker, dan collab sebelum memulihkan database agar tidak ada tulisan di tengah proses.
set -euo pipefail

DIR=/backups
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

confirm() {
  for a in "$@"; do [[ "$a" == "--yes" ]] && return 0; done
  echo "Perintah ini menimpa data yang ada. Ulangi dengan --yes bila yakin." >&2
  exit 2
}

case "${1:-}" in
list)
  ls -1t "$DIR"/db/formbuilder-*.dump 2>/dev/null || echo "belum ada dump"
  [[ -f "$DIR/last-success" ]] && echo "backup terakhir berhasil: $(cat "$DIR/last-success")"
  ;;
db)
  shift
  confirm "$@"
  file=""
  for a in "$@"; do [[ "$a" != "--yes" ]] && file="$a"; done
  [[ -z "$file" ]] && file=$(ls -1t "$DIR"/db/formbuilder-*.dump | head -n 1)
  [[ -f "$file" ]] || { echo "dump tidak ditemukan: $file" >&2; exit 1; }
  log "pulihkan database ${PGDATABASE:-?} dari $file"
  # --clean --if-exists: hapus objek lama dulu; satu transaksi agar gagal = tidak berubah sama sekali.
  pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error --dbname="${PGDATABASE:?}" "$file"
  log "database dipulihkan"
  ;;
files)
  shift
  confirm "$@"
  [[ -n "${S3_ENDPOINT:-}" ]] || { echo "S3_ENDPOINT kosong" >&2; exit 1; }
  scheme=http
  [[ "${S3_USE_SSL:-false}" == "true" ]] && scheme=https
  export RCLONE_CONFIG_DST_TYPE=s3 RCLONE_CONFIG_DST_PROVIDER=Other RCLONE_CONFIG_DST_FORCE_PATH_STYLE=true
  export RCLONE_CONFIG_DST_ENDPOINT="$scheme://$S3_ENDPOINT"
  export RCLONE_CONFIG_DST_ACCESS_KEY_ID="${S3_ACCESS_KEY:?}" RCLONE_CONFIG_DST_SECRET_ACCESS_KEY="${S3_SECRET_KEY:?}"
  export RCLONE_CONFIG_DST_REGION="${S3_REGION:-garage}"
  log "salin $DIR/files -> bucket ${S3_BUCKET:?}"
  rclone copy "$DIR/files" "dst:$S3_BUCKET" --fast-list -q
  log "file dipulihkan"
  ;;
*)
  echo "pemakaian: restore.sh list | db [<file.dump>] --yes | files --yes" >&2
  exit 2
  ;;
esac
