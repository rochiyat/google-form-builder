package config

import (
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port           string
	DatabaseURL    string
	WebOrigin      string // origin web app, mis. https://forms.azfirazka.com
	MigrateOnStart bool

	// AuthMode: "google" (produksi) atau "dev" (login tanpa Google, HANYA untuk lokal).
	AuthMode       string
	SessionSecret  string // minimal 32 karakter; dipakai menandatangani cookie state OAuth
	SessionTTL     time.Duration
	CookieSecure   bool
	GoogleClientID string
	GoogleSecret   string

	// Anti-spam.
	RedisURL           string       // kosong = limiter di memori (hanya untuk lokal)
	TrustedProxies     []*net.IPNet // sumber yang boleh mengisi X-Forwarded-For
	TurnstileSiteKey   string
	TurnstileSecret    string // kosong = Turnstile nonaktif (hanya untuk lokal)
	TurnstileVerifyURL string

	// Penyimpanan file (header gambar, gambar item, file jawaban). S3Endpoint kosong = upload nonaktif.
	S3Endpoint  string
	S3PublicURL string
	S3Region    string
	S3Bucket    string
	S3AccessKey string
	S3SecretKey string
	S3UseSSL    bool

	// Email notifikasi (dikirim worker). SMTPHost kosong = notifikasi nonaktif.
	SMTPHost     string
	SMTPPort     int
	SMTPUser     string
	SMTPPassword string
	SMTPFrom     string
	// Jeda sebelum email ringkasan respons baru dikirim; respons selama jeda digabung jadi satu email.
	NotifyDelay time.Duration
	// Lama formulir disimpan di Sampah sebelum worker menghapusnya permanen.
	TrashRetention time.Duration

	// Observability. SentryDSN kosong = Sentry nonaktif; tracing OTLP diatur lewat env OTEL_* standar.
	SentryDSN   string
	Environment string // mis. production, staging, development
	Version     string // versi rilis, dikirim ke Sentry dan atribut trace

	// Rahasia bersama dengan layanan collab untuk endpoint /internal/collab. Kosong = nonaktif.
	CollabSecret string

	// Endpoint Google; bisa dioverride untuk test dengan provider palsu.
	GoogleAuthURL     string
	GoogleTokenURL    string
	GoogleUserinfoURL string
}

func Load() Config {
	web := env("WEB_ORIGIN", "http://localhost:3000")
	return Config{
		Port:               env("PORT", "8080"),
		DatabaseURL:        env("DATABASE_URL", "postgres://formbuilder:formbuilder@localhost:5432/formbuilder?sslmode=disable"),
		WebOrigin:          strings.TrimRight(web, "/"),
		MigrateOnStart:     strings.EqualFold(env("MIGRATE_ON_START", "true"), "true"),
		AuthMode:           env("AUTH_MODE", "google"),
		SessionSecret:      os.Getenv("SESSION_SECRET"),
		SessionTTL:         30 * 24 * time.Hour,
		CookieSecure:       env("COOKIE_SECURE", boolStr(strings.HasPrefix(web, "https://"))) == "true",
		GoogleClientID:     os.Getenv("GOOGLE_CLIENT_ID"),
		GoogleSecret:       os.Getenv("GOOGLE_CLIENT_SECRET"),
		GoogleAuthURL:      env("GOOGLE_AUTH_URL", "https://accounts.google.com/o/oauth2/v2/auth"),
		GoogleTokenURL:     env("GOOGLE_TOKEN_URL", "https://oauth2.googleapis.com/token"),
		GoogleUserinfoURL:  env("GOOGLE_USERINFO_URL", "https://openidconnect.googleapis.com/v1/userinfo"),
		RedisURL:           os.Getenv("REDIS_URL"),
		TrustedProxies:     mustCIDRs(env("TRUSTED_PROXIES", "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7")),
		TurnstileSiteKey:   os.Getenv("TURNSTILE_SITE_KEY"),
		TurnstileSecret:    os.Getenv("TURNSTILE_SECRET_KEY"),
		TurnstileVerifyURL: env("TURNSTILE_VERIFY_URL", "https://challenges.cloudflare.com/turnstile/v0/siteverify"),
		S3Endpoint:         os.Getenv("S3_ENDPOINT"),
		S3PublicURL:        os.Getenv("S3_PUBLIC_URL"),
		S3Region:           env("S3_REGION", "us-east-1"),
		S3Bucket:           env("S3_BUCKET", "formbuilder"),
		S3AccessKey:        os.Getenv("S3_ACCESS_KEY"),
		S3SecretKey:        os.Getenv("S3_SECRET_KEY"),
		S3UseSSL:           env("S3_USE_SSL", "false") == "true",
		SMTPHost:           os.Getenv("SMTP_HOST"),
		SMTPPort:           atoi(env("SMTP_PORT", "587")),
		SMTPUser:           os.Getenv("SMTP_USER"),
		SMTPPassword:       os.Getenv("SMTP_PASSWORD"),
		SMTPFrom:           env("SMTP_FROM", "Formbuilder <noreply@localhost>"),
		NotifyDelay:        duration(env("NOTIFY_DELAY", "2m")),
		TrashRetention:     duration(env("TRASH_RETENTION", "720h")),
		CollabSecret:       os.Getenv("COLLAB_SECRET"),
		SentryDSN:          os.Getenv("SENTRY_DSN"),
		Environment:        env("APP_ENV", "development"),
		Version:            env("APP_VERSION", "dev"),
	}
}

// Production = web diakses lewat https.
func (c Config) Production() bool { return strings.HasPrefix(c.WebOrigin, "https://") }

func mustCIDRs(list string) []*net.IPNet {
	var out []*net.IPNet
	for _, part := range strings.Split(list, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		_, n, err := net.ParseCIDR(part)
		if err != nil {
			panic(fmt.Sprintf("TRUSTED_PROXIES: %q bukan CIDR valid", part))
		}
		out = append(out, n)
	}
	return out
}

// Validate menolak konfigurasi yang tidak aman sebelum server menerima request.
func (c Config) Validate() error {
	if len(c.SessionSecret) < 32 {
		return errors.New("SESSION_SECRET wajib diisi, minimal 32 karakter (contoh: openssl rand -hex 32)")
	}
	switch c.AuthMode {
	case "google":
		if c.GoogleClientID == "" || c.GoogleSecret == "" {
			return errors.New("AUTH_MODE=google butuh GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET")
		}
	case "dev":
		if strings.HasPrefix(c.WebOrigin, "https://") {
			return errors.New("AUTH_MODE=dev ditolak untuk WEB_ORIGIN https (indikasi produksi)")
		}
	default:
		return errors.New("AUTH_MODE harus google atau dev")
	}
	if (c.TurnstileSecret == "") != (c.TurnstileSiteKey == "") {
		return errors.New("TURNSTILE_SITE_KEY dan TURNSTILE_SECRET_KEY harus diisi berpasangan")
	}
	if c.S3Endpoint != "" && (c.S3PublicURL == "" || c.S3AccessKey == "" || c.S3SecretKey == "") {
		return errors.New("S3_ENDPOINT butuh S3_PUBLIC_URL, S3_ACCESS_KEY, dan S3_SECRET_KEY")
	}
	if c.Production() {
		if c.RedisURL == "" {
			return errors.New("produksi (WEB_ORIGIN https) wajib REDIS_URL agar rate limit berlaku di semua instance")
		}
		if c.TurnstileSecret == "" {
			return errors.New("produksi (WEB_ORIGIN https) wajib TURNSTILE_SITE_KEY dan TURNSTILE_SECRET_KEY")
		}
	}
	return nil
}

func (c Config) GoogleRedirectURL() string { return c.WebOrigin + "/api/auth/google/callback" }

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func atoi(s string) int {
	n, err := strconv.Atoi(s)
	if err != nil {
		panic(fmt.Sprintf("bukan angka: %q", s))
	}
	return n
}

func duration(s string) time.Duration {
	d, err := time.ParseDuration(s)
	if err != nil || d < time.Second {
		panic(fmt.Sprintf("durasi tidak valid (mis. 2m, 30s): %q", s))
	}
	return d
}

func boolStr(b bool) string {
	if b {
		return "true"
	}
	return "false"
}
