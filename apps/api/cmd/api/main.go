package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/azfirazka/formbuilder/api/internal/app"
	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/httpapi"
	"github.com/azfirazka/formbuilder/api/internal/jobs"
	"github.com/azfirazka/formbuilder/api/internal/migrate"
	"github.com/azfirazka/formbuilder/api/internal/observe"
	"github.com/azfirazka/formbuilder/api/internal/ratelimit"
	"github.com/azfirazka/formbuilder/api/internal/store"
	"github.com/azfirazka/formbuilder/api/migrations"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	cfg := config.Load()
	if err := cfg.Validate(); err != nil {
		slog.Error("config", "err", err)
		os.Exit(1)
	}
	if cfg.AuthMode == "dev" {
		slog.Warn("AUTH_MODE=dev: siapa pun bisa login sebagai email apa pun. JANGAN dipakai di produksi.")
	}
	ctx := context.Background()

	shutdownObs, err := observe.Setup(ctx, observe.Config{
		Service: "formbuilder-api", Version: cfg.Version, Environment: cfg.Environment, SentryDSN: cfg.SentryDSN,
	})
	if err != nil {
		slog.Error("observability", "err", err)
		os.Exit(1)
	}
	defer func() {
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = shutdownObs(sctx)
	}()

	pool, err := observe.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		slog.Error("db connect", "err", err)
		os.Exit(1)
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		slog.Error("db ping", "err", err)
		os.Exit(1)
	}
	if cfg.MigrateOnStart {
		if err := migrate.Up(ctx, pool, migrations.FS); err != nil {
			slog.Error("migrate", "err", err)
			os.Exit(1)
		}
	}

	var limiter ratelimit.Limiter = ratelimit.NewMemory()
	var queue *jobs.Client
	if cfg.RedisURL != "" {
		opt, err := redis.ParseURL(cfg.RedisURL)
		if err != nil {
			slog.Error("REDIS_URL", "err", err)
			os.Exit(1)
		}
		rdb := redis.NewClient(opt)
		defer rdb.Close()
		if err := rdb.Ping(ctx).Err(); err != nil {
			slog.Error("redis ping", "err", err)
			os.Exit(1)
		}
		limiter = ratelimit.NewRedis(rdb)
		queue = jobs.NewClient(rdb, cfg.NotifyDelay)
	} else {
		slog.Warn("REDIS_URL kosong: rate limit di memori, hanya berlaku per proses (cukup untuk lokal).")
		slog.Warn("REDIS_URL kosong: tanpa antrean; ringkasan dihitung saat submit, notifikasi & export XLSX nonaktif.")
	}
	if cfg.TurnstileSecret == "" {
		slog.Warn("Turnstile nonaktif: submit form tidak dilindungi captcha (cukup untuk lokal).")
	}

	files, err := app.Storage(ctx, cfg)
	if err != nil {
		slog.Error("storage", "err", err)
		os.Exit(1)
	}
	if files == nil {
		slog.Warn("S3_ENDPOINT kosong: upload gambar, file, dan export XLSX nonaktif.")
	}

	srv := httpapi.New(cfg, store.New(pool), httpapi.Options{Limiter: limiter, Blob: files, Jobs: queue})

	go func() {
		stop := make(chan os.Signal, 1)
		signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
		<-stop
		_ = srv.ShutdownWithTimeout(10 * time.Second)
	}()

	slog.Info("api listening", "port", cfg.Port, "auth", cfg.AuthMode)
	if err := srv.Listen(":" + cfg.Port); err != nil {
		slog.Error("listen", "err", err)
		return
	}
}
