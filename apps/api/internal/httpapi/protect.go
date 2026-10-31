package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
)

// ---------- IP klien ----------

// clientIP mengembalikan IP klien yang sebenarnya.
// Header X-Forwarded-For hanya dipercaya bila koneksi datang dari proxy tepercaya
// (TRUSTED_PROXIES, mis. server Next.js atau load balancer). Daftar dibaca dari kanan:
// IP pertama yang BUKAN proxy tepercaya adalah klien. Mengambil yang paling kiri
// tidak aman karena nilai itu bisa diisi sembarang oleh penyerang.
func (s *Server) clientIP(c *fiber.Ctx) string {
	remote := c.Context().RemoteIP()
	if !s.trusted(remote) {
		return remote.String()
	}
	parts := strings.Split(c.Get(fiber.HeaderXForwardedFor), ",")
	for i := len(parts) - 1; i >= 0; i-- {
		ip := net.ParseIP(strings.TrimSpace(parts[i]))
		if ip == nil {
			break
		}
		if !s.trusted(ip) {
			return ip.String()
		}
		remote = ip
	}
	return remote.String()
}

func (s *Server) trusted(ip net.IP) bool {
	for _, n := range s.cfg.TrustedProxies {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// ---------- rate limit ----------

type keyFunc func(c *fiber.Ctx) string

func (s *Server) byIP(scope string) keyFunc {
	return func(c *fiber.Ctx) string { return scope + ":ip:" + s.clientIP(c) }
}

func (s *Server) byIPAndSlug(scope string) keyFunc {
	return func(c *fiber.Ctx) string {
		return scope + ":ip:" + s.clientIP(c) + ":" + truncate(c.Params("slug"), 64)
	}
}

func byUser(scope string) keyFunc {
	return func(c *fiber.Ctx) string { return scope + ":user:" + userID(c) }
}

// rateLimit menolak request (429) bila kunci melewati `limit` dalam `window`.
// Bila Redis bermasalah, request tetap dilayani (fail-open) dan error dicatat:
// gangguan Redis tidak boleh membuat seluruh form ikut mati.
func (s *Server) rateLimit(limit int, window time.Duration, key keyFunc) fiber.Handler {
	return func(c *fiber.Ctx) error {
		r, err := s.limiter.Allow(c.UserContext(), key(c), limit, window)
		if err != nil {
			slog.Error("rate limiter", "err", err)
			return c.Next()
		}
		c.Set("RateLimit-Limit", strconv.Itoa(r.Limit))
		c.Set("RateLimit-Remaining", strconv.Itoa(r.Remaining))
		if !r.Allowed {
			secs := int(math.Ceil(r.RetryAfter.Seconds()))
			c.Set(fiber.HeaderRetryAfter, strconv.Itoa(secs))
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error": fmt.Sprintf("Terlalu banyak permintaan. Coba lagi dalam %d detik.", secs),
			})
		}
		return c.Next()
	}
}

// ---------- Cloudflare Turnstile ----------

var errCaptcha = errors.New("captcha")

func (s *Server) captchaEnabled() bool { return s.cfg.TurnstileSecret != "" }

// verifyCaptcha memvalidasi token Turnstile ke Cloudflare. Token hanya berlaku sekali.
func (s *Server) verifyCaptcha(c *fiber.Ctx, token string) error {
	if !s.captchaEnabled() {
		return nil
	}
	if token == "" || len(token) > 2048 {
		return errCaptcha
	}
	res, err := s.http.PostForm(s.cfg.TurnstileVerifyURL, url.Values{
		"secret":   {s.cfg.TurnstileSecret},
		"response": {token},
		"remoteip": {s.clientIP(c)},
	})
	if err != nil {
		// Cloudflare tidak terjangkau: tolak (fail-closed) agar bot tidak lolos saat gangguan.
		slog.Error("turnstile verify", "err", err)
		return fiber.NewError(fiber.StatusServiceUnavailable, "verifikasi anti-spam sedang bermasalah, coba lagi")
	}
	defer res.Body.Close()
	var body struct {
		Success    bool     `json:"success"`
		ErrorCodes []string `json:"error-codes"`
		Hostname   string   `json:"hostname"`
	}
	if res.StatusCode != http.StatusOK || json.NewDecoder(res.Body).Decode(&body) != nil {
		return fiber.NewError(fiber.StatusServiceUnavailable, "verifikasi anti-spam sedang bermasalah, coba lagi")
	}
	if !body.Success {
		slog.Info("turnstile rejected", "codes", body.ErrorCodes, "ip", s.clientIP(c))
		return errCaptcha
	}
	return nil
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
