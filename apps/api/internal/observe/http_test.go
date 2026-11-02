package observe

import (
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v2"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

// Metrik memakai pola route dan status akhir setelah error handler, termasuk untuk handler
// yang mengembalikan error.
func TestMiddlewareRecordsRouteAndStatus(t *testing.T) {
	app := fiber.New(fiber.Config{ErrorHandler: func(c *fiber.Ctx, err error) error {
		return c.Status(fiber.StatusNotFound).SendString(err.Error())
	}})
	app.Use(Middleware())
	app.Get("/metrics", MetricsHandler())
	app.Get("/api/forms/:id", func(c *fiber.Ctx) error { return errors.New("tidak ada") })

	res, _ := app.Test(httptest.NewRequest("GET", "/api/forms/abc", nil))
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != 404 || string(body) != "tidak ada" {
		t.Fatalf("respons error handler hilang: %d %q", res.StatusCode, body)
	}
	if got := testutil.ToFloat64(httpRequests.WithLabelValues("GET", "/api/forms/:id", "404")); got != 1 {
		t.Fatalf("hitungan route = %v, mau 1", got)
	}

	res, _ = app.Test(httptest.NewRequest("GET", "/metrics", nil))
	body, _ = io.ReadAll(res.Body)
	if !strings.Contains(string(body), `formbuilder_http_requests_total{method="GET",route="/api/forms/:id",status="404"} 1`) {
		t.Fatalf("metrik tidak terekspos:\n%s", body)
	}
}
