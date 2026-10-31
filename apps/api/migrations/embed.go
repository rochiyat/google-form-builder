// Package migrations menyimpan file SQL berformat goose.
// Bisa dijalankan dengan CLI goose (`goose -dir migrations postgres "$DATABASE_URL" up`)
// atau dengan runner bawaan di internal/migrate saat API start (MIGRATE_ON_START=true).
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
