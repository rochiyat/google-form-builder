package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/hibiken/asynq"

	"github.com/azfirazka/formbuilder/api/internal/blob"
	"github.com/azfirazka/formbuilder/api/internal/observe"
)

// PurgeSchedule: tugas trash:purge dijadwalkan tiap jam oleh setiap worker; Unique mencegah
// beberapa worker mengantre tugas yang sama di jam yang sama.
const PurgeSchedule = "@hourly"

func NewPurgeTask() (*asynq.Task, []asynq.Option) {
	return asynq.NewTask(TypePurge, nil), []asynq.Option{asynq.Unique(50 * time.Minute), asynq.MaxRetry(3)}
}

// RemoveFormFiles menghapus file storage formulir yang sudah dihapus permanen dari database.
// Gagal di sini tidak bisa diulang (barisnya sudah hilang), jadi hanya dicatat.
func RemoveFormFiles(ctx context.Context, files *blob.Store, ids []string) {
	if files == nil {
		return
	}
	for _, id := range ids {
		if err := files.RemoveForm(ctx, id); err != nil {
			slog.Error("hapus file formulir gagal", "err", err, "form", id)
			observe.CaptureError(err, map[string]string{"form": id})
		}
	}
}

// purgeTrash menghapus permanen formulir yang sudah melewati masa simpan Sampah.
func (w *Worker) purgeTrash(ctx context.Context, _ *asynq.Task) error {
	before := time.Now().Add(-w.TrashRetention)
	total := 0
	for {
		ids, err := w.Store.PurgeExpiredTrash(ctx, before, 100)
		if err != nil {
			return err
		}
		RemoveFormFiles(ctx, w.Blob, ids)
		total += len(ids)
		if len(ids) < 100 {
			break
		}
	}
	if total > 0 {
		slog.Info("Sampah dikosongkan otomatis", "forms", total, "before", before)
	}
	return nil
}
