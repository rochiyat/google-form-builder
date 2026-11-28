package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/hibiken/asynq"

	"github.com/azfirazka/formbuilder/api/internal/blob"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

const (
	// CleanupSchedule: storage:cleanup sekali sehari; Unique mencegah antrean ganda dari banyak worker.
	CleanupSchedule = "@daily"
	// OrphanFileAge: file jawaban yang sudah diunggah tapi tidak dirujuk respons mana pun setelah
	// selama ini dianggap yatim (responden tidak jadi mengirim, atau mengganti file saat edit).
	// Jauh lebih lama dari waktu wajar mengisi formulir agar file yang sedang dipakai tidak terhapus.
	OrphanFileAge = 24 * time.Hour
	// ExportRetention: file XLSX hanya dipakai untuk unduhan saat itu; setelah ini dihapus.
	ExportRetention = 24 * time.Hour

	cleanupBatch = 500
)

func NewCleanupTask() (*asynq.Task, []asynq.Option) {
	return asynq.NewTask(TypeCleanup, nil), []asynq.Option{asynq.Unique(23 * time.Hour), asynq.MaxRetry(3)}
}

func (w *Worker) cleanupStorage(ctx context.Context, _ *asynq.Task) error {
	if w.Blob == nil {
		return nil
	}
	res, err := CleanupStorage(ctx, w.Store, w.Blob, time.Now())
	if err != nil {
		return err
	}
	if res.OrphanFiles+res.ExportFiles+int(res.ExportRows) > 0 {
		slog.Info("storage dibersihkan", "orphanFiles", res.OrphanFiles, "exportFiles", res.ExportFiles, "exportRows", res.ExportRows)
	}
	return nil
}

type CleanupResult struct {
	OrphanFiles int   // file jawaban yatim yang dihapus
	ExportFiles int   // file XLSX lama yang dihapus
	ExportRows  int64 // catatan export lama yang dihapus
}

// CleanupStorage menghapus file jawaban yatim dan export lama relatif terhadap waktu now.
func CleanupStorage(ctx context.Context, st *store.Store, files *blob.Store, now time.Time) (CleanupResult, error) {
	var res CleanupResult

	// File jawaban: cek ke database per batch, hapus yang tidak dirujuk respons mana pun.
	orphanBefore := now.Add(-OrphanFileAge)
	var batch []string
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		known, err := st.KnownResponseFiles(ctx, batch)
		if err != nil {
			return err
		}
		var orphans []string
		for _, k := range batch {
			if !known[k] {
				orphans = append(orphans, k)
			}
		}
		batch = batch[:0]
		if err := files.Remove(ctx, orphans); err != nil {
			return err
		}
		res.OrphanFiles += len(orphans)
		return nil
	}
	err := files.Walk(ctx, "responses/", func(key string, modified time.Time) error {
		if !modified.Before(orphanBefore) {
			return nil
		}
		batch = append(batch, key)
		if len(batch) >= cleanupBatch {
			return flush()
		}
		return nil
	})
	if err == nil {
		err = flush()
	}
	if err != nil {
		return res, err
	}

	// Export: hapus catatan dulu (link unduhan berhenti), lalu file berdasarkan umurnya. File yang
	// tertinggal karena gagal dihapus sebelumnya ikut terhapus di putaran berikutnya.
	exportBefore := now.Add(-ExportRetention)
	if res.ExportRows, err = st.DeleteOldExports(ctx, exportBefore); err != nil {
		return res, err
	}
	var old []string
	if err := files.Walk(ctx, "exports/", func(key string, modified time.Time) error {
		if modified.Before(exportBefore) {
			old = append(old, key)
		}
		return nil
	}); err != nil {
		return res, err
	}
	if err := files.Remove(ctx, old); err != nil {
		return res, err
	}
	res.ExportFiles = len(old)
	return res, nil
}
