// Package app merakit dependensi bersama untuk cmd/api dan cmd/worker dari Config.
package app

import (
	"context"

	"github.com/azfirazka/formbuilder/api/internal/blob"
	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/mail"
)

// Storage mengembalikan nil bila S3_ENDPOINT kosong (upload & export nonaktif).
func Storage(ctx context.Context, cfg config.Config) (*blob.Store, error) {
	if cfg.S3Endpoint == "" {
		return nil, nil
	}
	b, err := blob.New(blob.Config{
		Endpoint: cfg.S3Endpoint, PublicURL: cfg.S3PublicURL, Region: cfg.S3Region, Bucket: cfg.S3Bucket,
		AccessKey: cfg.S3AccessKey, SecretKey: cfg.S3SecretKey, UseSSL: cfg.S3UseSSL,
	})
	if err != nil {
		return nil, err
	}
	return b, b.Init(ctx, cfg.WebOrigin)
}

// Mailer mengembalikan nil bila SMTP_HOST kosong (notifikasi nonaktif).
func Mailer(cfg config.Config) (*mail.Mailer, error) {
	if cfg.SMTPHost == "" {
		return nil, nil
	}
	return mail.New(mail.Config{
		Host: cfg.SMTPHost, Port: cfg.SMTPPort, User: cfg.SMTPUser, Password: cfg.SMTPPassword, From: cfg.SMTPFrom,
	})
}
