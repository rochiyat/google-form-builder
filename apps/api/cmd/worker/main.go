// Worker memproses antrean Asynq: agregasi ringkasan, email notifikasi, export XLSX.
// Jalankan sebanyak yang dibutuhkan; semua instance berbagi antrean di Redis.
package main

import (
	"context"
	"log/slog"
	"os"
	_ "time/tzdata" // zona waktu (TZ) untuk kolom Waktu di XLSX, juga di image tanpa tzdata

	"time"

	"github.com/hibiken/asynq"
	"github.com/redis/go-redis/v9"

	"github.com/azfirazka/formbuilder/api/internal/app"
	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/jobs"
	"github.com/azfirazka/formbuilder/api/internal/observe"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	cfg := config.Load()
	fail := func(msg string, err error) {
		slog.Error(msg, "err", err)
		os.Exit(1)
	}
	if cfg.RedisURL == "" {
		fail("config", errString("worker butuh REDIS_URL"))
	}
	ctx := context.Background()

	shutdownObs, err := observe.Setup(ctx, observe.Config{
		Service: "formbuilder-worker", Version: cfg.Version, Environment: cfg.Environment, SentryDSN: cfg.SentryDSN,
	})
	if err != nil {
		fail("observability", err)
	}
	defer func() {
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = shutdownObs(sctx)
	}()

	pool, err := observe.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		fail("db connect", err)
	}
	defer pool.Close()
	opt, err := redis.ParseURL(cfg.RedisURL)
	if err != nil {
		fail("REDIS_URL", err)
	}
	rdb := redis.NewClient(opt)
	defer rdb.Close()

	files, err := app.Storage(ctx, cfg)
	if err != nil {
		fail("storage", err)
	}
	mailer, err := app.Mailer(cfg)
	if err != nil {
		fail("smtp", err)
	}
	if files == nil {
		slog.Warn("S3_ENDPOINT kosong: export XLSX akan gagal.")
	}
	if mailer == nil {
		slog.Warn("SMTP_HOST kosong: email notifikasi tidak dikirim.")
	}

	w := &jobs.Worker{Store: store.New(pool), Blob: files, Mail: mailer, WebOrigin: cfg.WebOrigin, TrashRetention: cfg.TrashRetention}
	srv := asynq.NewServerFromRedisClient(rdb, asynq.Config{
		Concurrency: 10,
		Logger:      slogLogger{},
		ErrorHandler: asynq.ErrorHandlerFunc(func(ctx context.Context, t *asynq.Task, err error) {
			slog.Error("task gagal", "type", t.Type(), "err", err)
			observe.CaptureError(err, map[string]string{"task": t.Type()})
		}),
	})
	// Jadwal berkala: kosongkan Sampah dari formulir yang melewati TRASH_RETENTION, dan bersihkan storage.
	sched := asynq.NewSchedulerFromRedisClient(rdb, &asynq.SchedulerOpts{Logger: slogLogger{}})
	purge, purgeOpts := jobs.NewPurgeTask()
	if _, err := sched.Register(jobs.PurgeSchedule, purge, purgeOpts...); err != nil {
		fail("jadwal purge", err)
	}
	// Bersihkan file jawaban yatim dan export XLSX lama di storage.
	cleanup, cleanupOpts := jobs.NewCleanupTask()
	if _, err := sched.Register(jobs.CleanupSchedule, cleanup, cleanupOpts...); err != nil {
		fail("jadwal cleanup", err)
	}
	if err := sched.Start(); err != nil {
		fail("scheduler", err)
	}
	defer sched.Shutdown()

	slog.Info("worker berjalan", "trashRetention", cfg.TrashRetention.String())
	if err := srv.Run(w.Mux()); err != nil { // berhenti rapi saat SIGTERM/SIGINT
		slog.Error("worker", "err", err)
	}
}

type errString string

func (e errString) Error() string { return string(e) }

// slogLogger meneruskan log Asynq ke slog (JSON), sama dengan API.
type slogLogger struct{}

func (slogLogger) Debug(args ...any) {}
func (slogLogger) Info(args ...any)  { slog.Info("asynq", "msg", args) }
func (slogLogger) Warn(args ...any)  { slog.Warn("asynq", "msg", args) }
func (slogLogger) Error(args ...any) { slog.Error("asynq", "msg", args) }
func (slogLogger) Fatal(args ...any) { slog.Error("asynq", "msg", args); os.Exit(1) }
