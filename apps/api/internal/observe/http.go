package observe

import (
	"log/slog"
	"strconv"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/adaptor"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

var (
	httpRequests = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "formbuilder_http_requests_total",
		Help: "Jumlah request HTTP per route dan status.",
	}, []string{"method", "route", "status"})
	httpDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "formbuilder_http_request_duration_seconds",
		Help:    "Durasi request HTTP per route.",
		Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5},
	}, []string{"method", "route"})

	// ResponsesSubmitted dihitung handler submit (baru dan edit respons).
	ResponsesSubmitted = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "formbuilder_responses_submitted_total",
		Help: "Respons formulir yang tersimpan.",
	}, []string{"kind"}) // new | edit
)

// skip: endpoint yang terlalu sering atau tidak berguna untuk log/metrik.
func skip(path string) bool { return path == "/healthz" || path == "/metrics" }

// Middleware mencatat metrik dan log akses untuk setiap request. Label route memakai pola
// (mis. /api/forms/:id), bukan path asli, agar jumlah deret metrik tetap kecil.
func Middleware() fiber.Handler {
	return func(c *fiber.Ctx) error {
		if skip(c.Path()) {
			return c.Next()
		}
		start := time.Now()
		err := c.Next()
		if err != nil {
			// Biarkan error handler menyusun respons dulu agar status yang tercatat benar.
			if herr := c.App().ErrorHandler(c, err); herr != nil {
				_ = c.SendStatus(fiber.StatusInternalServerError)
			}
		}
		status := c.Response().StatusCode()
		route := c.Route().Path
		if route == "" || route == "/" && c.Path() != "/" {
			route = "unmatched"
		}
		dur := time.Since(start)
		httpRequests.WithLabelValues(c.Method(), route, strconv.Itoa(status)).Inc()
		httpDuration.WithLabelValues(c.Method(), route).Observe(dur.Seconds())

		level := slog.LevelInfo
		if status >= 500 {
			level = slog.LevelError
		} else if status >= 400 {
			level = slog.LevelWarn
		}
		// Path tanpa query string: token atau data prefill tidak ikut tercatat.
		slog.Log(c.UserContext(), level, "request",
			"method", c.Method(), "route", route, "path", c.Path(), "status", status,
			"ms", dur.Milliseconds(), "rid", c.Locals("requestid"), "ip", c.IP())
		return nil
	}
}

// MetricsHandler melayani metrik Prometheus. Dipasang di /metrics (di luar /api) sehingga tidak
// diteruskan Caddy ke internet; scraper membacanya dari jaringan internal.
func MetricsHandler() fiber.Handler {
	return adaptor.HTTPHandler(promhttp.Handler())
}
