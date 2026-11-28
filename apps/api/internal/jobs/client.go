// Package jobs berisi antrean tugas latar (Asynq di Redis): agregasi ringkasan,
// notifikasi email ke pemilik form, dan export XLSX. API mengantre, cmd/worker memproses.
package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/hibiken/asynq"
	"github.com/redis/go-redis/v9"
)

const (
	TypeAggregate = "response:aggregate"
	TypeNotify    = "form:notify"
	TypeExport    = "export:xlsx"
	TypeScoreMail = "response:score"
	TypeShareMail = "form:shared"
	TypePurge     = "trash:purge"
	TypeCleanup   = "storage:cleanup"
)

type sharePayload struct {
	FormID string `json:"formId"`
	UserID string `json:"userId"`
}

type aggregatePayload struct {
	ResponseID string `json:"responseId"`
}

type notifyPayload struct {
	FormID string `json:"formId"`
}

type exportPayload struct {
	ExportID string `json:"exportId"`
}

type Client struct {
	c           *asynq.Client
	notifyDelay time.Duration
}

// NewClient memakai koneksi Redis yang sama dengan rate limiter.
// notifyDelay = jeda sebelum email ringkasan dikirim; respons yang masuk selama jeda digabung.
func NewClient(rdb redis.UniversalClient, notifyDelay time.Duration) *Client {
	return &Client{c: asynq.NewClientFromRedisClient(rdb), notifyDelay: notifyDelay}
}

func (c *Client) ResponseSubmitted(ctx context.Context, formID, responseID string, notify bool) error {
	if err := c.enqueue(ctx, TypeAggregate, aggregatePayload{responseID}, asynq.MaxRetry(10)); err != nil {
		return err
	}
	if !notify {
		return nil
	}
	err := c.enqueue(ctx, TypeNotify, notifyPayload{formID},
		asynq.ProcessIn(c.notifyDelay), asynq.Unique(c.notifyDelay), asynq.MaxRetry(5))
	if errors.Is(err, asynq.ErrDuplicateTask) {
		return nil // email ringkasan untuk form ini sudah dijadwalkan
	}
	return err
}

// ScoreReleased mengantre email nilai untuk satu respons yang skornya baru dirilis.
func (c *Client) ScoreReleased(ctx context.Context, responseID string) error {
	return c.enqueue(ctx, TypeScoreMail, aggregatePayload{responseID}, asynq.MaxRetry(5))
}

// Shared mengantre email undangan untuk kolaborator baru.
func (c *Client) Shared(ctx context.Context, formID, userID string) error {
	return c.enqueue(ctx, TypeShareMail, sharePayload{formID, userID}, asynq.MaxRetry(5))
}

func (c *Client) Export(ctx context.Context, exportID string) error {
	return c.enqueue(ctx, TypeExport, exportPayload{exportID}, asynq.MaxRetry(3), asynq.Timeout(10*time.Minute))
}

func (c *Client) enqueue(ctx context.Context, typ string, payload any, opts ...asynq.Option) error {
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	_, err = c.c.EnqueueContext(ctx, asynq.NewTask(typ, b), opts...)
	return err
}
