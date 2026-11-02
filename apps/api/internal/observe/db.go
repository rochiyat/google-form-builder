package observe

import (
	"context"

	"github.com/exaring/otelpgx"
	"github.com/jackc/pgx/v5/pgxpool"
)

// NewPool membuka pool PostgreSQL; dengan tracing aktif setiap query menjadi span.
func NewPool(ctx context.Context, url string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	if Tracing() {
		cfg.ConnConfig.Tracer = otelpgx.NewTracer()
	}
	return pgxpool.NewWithConfig(ctx, cfg)
}
