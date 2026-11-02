// Package observe menyiapkan observability API dan worker: laporan error ke Sentry, tracing
// OpenTelemetry, metrik Prometheus, dan log akses terstruktur.
//
// Sentry aktif bila SENTRY_DSN diisi; tracing aktif bila OTEL_EXPORTER_OTLP_ENDPOINT (atau
// OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) diisi. Konfigurasi OTLP lain mengikuti variabel standar
// OTEL_* yang dibaca SDK (header, protokol, sampler, dst.).
package observe

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"time"

	"github.com/getsentry/sentry-go"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.39.0"
)

type Config struct {
	Service     string // "formbuilder-api" | "formbuilder-worker"
	Version     string
	Environment string
	SentryDSN   string
}

// Tracing true bila exporter OTLP dikonfigurasi lewat env.
func Tracing() bool {
	return os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") != "" || os.Getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT") != ""
}

// Setup memasang Sentry dan tracer global. shutdown mengirim sisa event/span sebelum proses berhenti.
func Setup(ctx context.Context, c Config) (shutdown func(context.Context) error, err error) {
	var closers []func(context.Context) error

	if c.SentryDSN != "" {
		if err := sentry.Init(sentry.ClientOptions{
			Dsn:         c.SentryDSN,
			Release:     c.Version,
			Environment: c.Environment,
			ServerName:  c.Service,
			// Data pribadi responden tidak dikirim: tanpa IP, cookie, atau body request.
			SendDefaultPII: false,
		}); err != nil {
			return nil, err
		}
		closers = append(closers, func(context.Context) error {
			sentry.Flush(5 * time.Second)
			return nil
		})
		slog.Info("sentry aktif", "env", c.Environment)
	}

	if Tracing() {
		exp, err := otlptracehttp.New(ctx)
		if err != nil {
			return nil, err
		}
		res, err := resource.Merge(resource.Default(), resource.NewWithAttributes(semconv.SchemaURL,
			semconv.ServiceName(c.Service),
			semconv.ServiceVersion(c.Version),
			semconv.DeploymentEnvironmentName(c.Environment),
		))
		if err != nil {
			return nil, err
		}
		tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exp), sdktrace.WithResource(res))
		otel.SetTracerProvider(tp)
		otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
		closers = append(closers, tp.Shutdown)
		slog.Info("tracing OpenTelemetry aktif")
	}

	return func(ctx context.Context) error {
		var errs []error
		for _, c := range closers {
			errs = append(errs, c(ctx))
		}
		return errors.Join(errs...)
	}, nil
}

// CaptureError melaporkan error tak terduga ke Sentry (no-op bila Sentry nonaktif).
func CaptureError(err error, tags map[string]string) {
	hub := sentry.CurrentHub()
	if hub.Client() == nil {
		return
	}
	hub.WithScope(func(scope *sentry.Scope) {
		for k, v := range tags {
			scope.SetTag(k, v)
		}
		hub.CaptureException(err)
	})
}
