package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"time"

	"github.com/hibiken/asynq"

	"github.com/azfirazka/formbuilder/api/internal/blob"
	"github.com/azfirazka/formbuilder/api/internal/mail"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

type Worker struct {
	Store     *store.Store
	Blob      *blob.Store  // nil = export nonaktif
	Mail      *mail.Mailer // nil = notifikasi nonaktif
	WebOrigin string
	// Formulir di Sampah lebih lama dari ini dihapus permanen oleh tugas trash:purge.
	TrashRetention time.Duration
}

func (w *Worker) Mux() *asynq.ServeMux {
	mux := asynq.NewServeMux()
	mux.HandleFunc(TypeAggregate, w.aggregate)
	mux.HandleFunc(TypeNotify, w.notify)
	mux.HandleFunc(TypeExport, w.export)
	mux.HandleFunc(TypeScoreMail, w.scoreMail)
	mux.HandleFunc(TypeShareMail, w.shareMail)
	mux.HandleFunc(TypePurge, w.purgeTrash)
	mux.HandleFunc(TypeCleanup, w.cleanupStorage)
	return mux
}

func decode[T any](t *asynq.Task) (T, error) {
	var p T
	if err := json.Unmarshal(t.Payload(), &p); err != nil {
		return p, fmt.Errorf("payload %s: %v: %w", t.Type(), err, asynq.SkipRetry)
	}
	return p, nil
}

func (w *Worker) aggregate(ctx context.Context, t *asynq.Task) error {
	p, err := decode[aggregatePayload](t)
	if err != nil {
		return err
	}
	return w.Store.Aggregate(ctx, p.ResponseID)
}

func (w *Worker) notify(ctx context.Context, t *asynq.Task) error {
	p, err := decode[notifyPayload](t)
	if err != nil {
		return err
	}
	d, err := w.Store.PendingDigest(ctx, p.FormID)
	if errors.Is(err, store.ErrNotFound) {
		return nil // form sudah dihapus
	}
	if err != nil {
		return err
	}
	if !d.Enabled || d.Count == 0 {
		return w.Store.MarkNotified(ctx, d.FormID, d.Until)
	}
	if w.Mail == nil {
		slog.Warn("notifikasi dilewati: SMTP belum dikonfigurasi", "form", d.FormID)
		return nil
	}
	link := fmt.Sprintf("%s/forms/%s/responses", w.WebOrigin, d.FormID)
	subject := fmt.Sprintf("%d respons baru: %s", d.Count, d.Title)
	if d.Count == 1 {
		subject = "Respons baru: " + d.Title
	}
	// Isi jawaban sengaja tidak disertakan: email mudah diteruskan, data responden tetap di aplikasi.
	err = w.Mail.Send(mail.Message{
		To:      d.OwnerEmail,
		Subject: subject,
		Text:    fmt.Sprintf("Formulir \"%s\" menerima %d respons baru.\n\nLihat respons: %s\n", d.Title, d.Count, link),
		HTML: fmt.Sprintf(`<div style="font-family:Roboto,Arial,sans-serif;color:#202124">
<p>Formulir <b>%s</b> menerima %d respons baru.</p>
<p><a href="%s" style="display:inline-block;background:#673ab7;color:#fff;padding:10px 20px;border-radius:4px;text-decoration:none">Lihat respons</a></p>
<p style="color:#5f6368;font-size:12px">Matikan notifikasi ini di tab Setelan formulir.</p></div>`,
			html.EscapeString(d.Title), d.Count, html.EscapeString(link)),
	})
	if err != nil {
		return fmt.Errorf("kirim email: %w", err)
	}
	return w.Store.MarkNotified(ctx, d.FormID, d.Until)
}

func (w *Worker) scoreMail(ctx context.Context, t *asynq.Task) error {
	p, err := decode[aggregatePayload](t)
	if err != nil {
		return err
	}
	m, err := w.Store.ScoreMail(ctx, p.ResponseID)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if w.Mail == nil {
		slog.Warn("email nilai dilewati: SMTP belum dikonfigurasi", "response", p.ResponseID)
		return nil
	}
	return w.Mail.Send(mail.Message{
		To:      m.Email,
		Subject: "Nilai Anda: " + m.Title,
		Text:    fmt.Sprintf("Nilai Anda untuk %q: %d / %d.\n", m.Title, m.Score, m.MaxScore),
		HTML: fmt.Sprintf(`<div style="font-family:Roboto,Arial,sans-serif;color:#202124">
<p>Nilai Anda untuk <b>%s</b>:</p><p style="font-size:28px;margin:8px 0">%d / %d</p></div>`,
			html.EscapeString(m.Title), m.Score, m.MaxScore),
	})
}

func (w *Worker) shareMail(ctx context.Context, t *asynq.Task) error {
	p, err := decode[sharePayload](t)
	if err != nil {
		return err
	}
	m, err := w.Store.ShareMail(ctx, p.FormID, p.UserID)
	if errors.Is(err, store.ErrNotFound) {
		return nil // akses sudah dicabut sebelum email terkirim
	}
	if err != nil {
		return err
	}
	if w.Mail == nil {
		slog.Warn("email undangan dilewati: SMTP belum dikonfigurasi", "form", p.FormID)
		return nil
	}
	who := m.InviterEml
	if m.InviterNm != "" {
		who = m.InviterNm + " (" + m.InviterEml + ")"
	}
	action := "mengedit"
	if m.Role == "viewer" {
		action = "melihat"
	}
	link := fmt.Sprintf("%s/forms/%s/edit", w.WebOrigin, p.FormID)
	return w.Mail.Send(mail.Message{
		To:      m.ToEmail,
		Subject: fmt.Sprintf("%s membagikan formulir: %s", who, m.Title),
		Text:    fmt.Sprintf("%s mengundang Anda untuk %s formulir %q.\n\nBuka: %s\n", who, action, m.Title, link),
		HTML: fmt.Sprintf(`<div style="font-family:Roboto,Arial,sans-serif;color:#202124">
<p>%s mengundang Anda untuk %s formulir <b>%s</b>.</p>
<p><a href="%s" style="display:inline-block;background:#673ab7;color:#fff;padding:10px 20px;border-radius:4px;text-decoration:none">Buka formulir</a></p>
<p style="color:#5f6368;font-size:12px">Masuk dengan akun Google untuk alamat email ini.</p></div>`,
			html.EscapeString(who), action, html.EscapeString(m.Title), html.EscapeString(link)),
	})
}

func (w *Worker) export(ctx context.Context, t *asynq.Task) error {
	p, err := decode[exportPayload](t)
	if err != nil {
		return err
	}
	e, err := w.Store.GetExport(ctx, "", p.ExportID, "")
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if e.Status != "pending" {
		return nil
	}
	if w.Blob == nil {
		_ = w.Store.FailExport(ctx, e.ID, "storage belum dikonfigurasi")
		return asynq.SkipRetry
	}
	var buf bytes.Buffer
	rows, err := BuildXLSX(ctx, w.Store, e.FormID, &buf)
	if err == nil {
		key := fmt.Sprintf("exports/%s/%s.xlsx", e.FormID, e.ID)
		if err = w.Blob.Put(ctx, key, &buf, int64(buf.Len()), xlsxType); err == nil {
			return w.Store.FinishExport(ctx, e.ID, key, rows)
		}
	}
	// Tandai gagal hanya pada percobaan terakhir; sebelum itu biarkan Asynq mencoba ulang.
	retry, _ := asynq.GetRetryCount(ctx)
	max, _ := asynq.GetMaxRetry(ctx)
	if retry >= max {
		_ = w.Store.FailExport(context.WithoutCancel(ctx), e.ID, "export gagal, coba lagi")
	}
	return err
}
