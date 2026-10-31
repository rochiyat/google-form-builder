package httpapi

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/store"
)

const (
	sessionCookie = "fb_session"
	oauthCookie   = "fb_oauth"
	oauthTTL      = 10 * time.Minute
)

// ---------- middleware ----------

// optionalUser membaca cookie sesi; bila valid, user disimpan di Locals.
func (s *Server) optionalUser(c *fiber.Ctx) error {
	token := c.Cookies(sessionCookie)
	if token == "" {
		return c.Next()
	}
	u, err := s.store.SessionUser(c.UserContext(), token, s.cfg.SessionTTL)
	switch {
	case err == nil:
		c.Locals("user", u)
		c.Locals("userID", u.ID)
		c.Locals("email", u.Email)
	case errors.Is(err, store.ErrNotFound):
		s.clearCookie(c, sessionCookie, "/")
	default:
		return err
	}
	return c.Next()
}

// requireLogin dipasang setelah optionalUser.
func requireLogin(c *fiber.Ctx) error {
	if c.Locals("userID") == nil {
		return fiber.NewError(fiber.StatusUnauthorized, "login diperlukan")
	}
	return c.Next()
}

// checkOrigin menolak request yang mengubah data bila datang dari origin lain (CSRF).
// Request tanpa header Origin (curl, server-to-server) tidak membawa cookie browser korban.
func (s *Server) checkOrigin(c *fiber.Ctx) error {
	switch c.Method() {
	case fiber.MethodGet, fiber.MethodHead, fiber.MethodOptions:
		return c.Next()
	}
	if o := c.Get(fiber.HeaderOrigin); o != "" && o != s.cfg.WebOrigin {
		return fiber.NewError(fiber.StatusForbidden, "origin tidak diizinkan")
	}
	return c.Next()
}

// ---------- handler ----------

func (s *Server) me(c *fiber.Ctx) error {
	u, _ := c.Locals("user").(*store.User)
	if u == nil {
		return fiber.NewError(fiber.StatusUnauthorized, "belum login")
	}
	return c.JSON(fiber.Map{"user": u, "authMode": s.cfg.AuthMode})
}

func (s *Server) logout(c *fiber.Ctx) error {
	if token := c.Cookies(sessionCookie); token != "" {
		if err := s.store.DeleteSession(c.UserContext(), token); err != nil {
			return err
		}
	}
	s.clearCookie(c, sessionCookie, "/")
	return c.SendStatus(fiber.StatusNoContent)
}

func (s *Server) authConfig(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{"authMode": s.cfg.AuthMode})
}

type oauthState struct {
	State    string `json:"s"`
	Verifier string `json:"v"`
	Redirect string `json:"r"`
	Expires  int64  `json:"e"`
}

func (s *Server) googleStart(c *fiber.Ctx) error {
	if s.cfg.AuthMode != "google" {
		return fiber.ErrNotFound
	}
	st := oauthState{
		State:    randB64(32),
		Verifier: randB64(48),
		Redirect: safeRedirect(c.Query("redirect")),
		Expires:  time.Now().Add(oauthTTL).Unix(),
	}
	s.setCookie(c, oauthCookie, s.sign(st), "/api/auth", oauthTTL)

	challenge := sha256.Sum256([]byte(st.Verifier))
	q := url.Values{
		"client_id":             {s.cfg.GoogleClientID},
		"redirect_uri":          {s.cfg.GoogleRedirectURL()},
		"response_type":         {"code"},
		"scope":                 {"openid email profile"},
		"state":                 {st.State},
		"code_challenge":        {base64.RawURLEncoding.EncodeToString(challenge[:])},
		"code_challenge_method": {"S256"},
		"prompt":                {"select_account"},
	}
	return c.Redirect(s.cfg.GoogleAuthURL+"?"+q.Encode(), fiber.StatusFound)
}

func (s *Server) googleCallback(c *fiber.Ctx) error {
	if s.cfg.AuthMode != "google" {
		return fiber.ErrNotFound
	}
	fail := func(code string, err error) error {
		if err != nil {
			slog.Warn("google login failed", "reason", code, "err", err)
		}
		return c.Redirect(s.cfg.WebOrigin+"/login?error="+code, fiber.StatusFound)
	}
	st, err := s.verify(c.Cookies(oauthCookie))
	s.clearCookie(c, oauthCookie, "/api/auth")
	if err != nil {
		return fail("state", err)
	}
	if c.Query("error") != "" {
		return fail("denied", nil)
	}
	if subtle.ConstantTimeCompare([]byte(st.State), []byte(c.Query("state"))) != 1 {
		return fail("state", errors.New("state mismatch"))
	}

	accessToken, err := s.exchangeCode(c.Query("code"), st.Verifier)
	if err != nil {
		return fail("exchange", err)
	}
	info, err := s.fetchUserinfo(accessToken)
	if err != nil {
		return fail("userinfo", err)
	}
	if info.Sub == "" || info.Email == "" || !info.EmailVerified {
		return fail("unverified", fmt.Errorf("email belum terverifikasi: %q", info.Email))
	}

	u, err := s.store.UpsertGoogleUser(c.UserContext(), info.Sub, strings.ToLower(info.Email), info.Name, info.Picture)
	if errors.Is(err, store.ErrForbidden) {
		return fail("conflict", err)
	}
	if err != nil {
		return err
	}
	if err := s.startSession(c, u.ID); err != nil {
		return err
	}
	return c.Redirect(s.cfg.WebOrigin+st.Redirect, fiber.StatusFound)
}

// devLogin hanya aktif di AUTH_MODE=dev: login sebagai email apa pun tanpa Google.
func (s *Server) devLogin(c *fiber.Ctx) error {
	if s.cfg.AuthMode != "dev" {
		return fiber.ErrNotFound
	}
	email := strings.ToLower(strings.TrimSpace(c.Query("email")))
	if !strings.Contains(email, "@") {
		return fiber.NewError(fiber.StatusBadRequest, "email tidak valid")
	}
	id, err := s.store.UpsertUser(c.UserContext(), email, strings.Split(email, "@")[0])
	if err != nil {
		return err
	}
	if err := s.startSession(c, id); err != nil {
		return err
	}
	return c.Redirect(s.cfg.WebOrigin+safeRedirect(c.Query("redirect")), fiber.StatusFound)
}

func (s *Server) startSession(c *fiber.Ctx, userID string) error {
	token, err := s.store.CreateSession(c.UserContext(), userID, c.Get(fiber.HeaderUserAgent), s.clientIP(c), s.cfg.SessionTTL)
	if err != nil {
		return err
	}
	s.setCookie(c, sessionCookie, token, "/", s.cfg.SessionTTL)
	return nil
}

// ---------- Google ----------

func (s *Server) exchangeCode(code, verifier string) (string, error) {
	if code == "" {
		return "", errors.New("code kosong")
	}
	res, err := s.http.PostForm(s.cfg.GoogleTokenURL, url.Values{
		"code":          {code},
		"client_id":     {s.cfg.GoogleClientID},
		"client_secret": {s.cfg.GoogleSecret},
		"redirect_uri":  {s.cfg.GoogleRedirectURL()},
		"grant_type":    {"authorization_code"},
		"code_verifier": {verifier},
	})
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	var body struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return "", err
	}
	if res.StatusCode != http.StatusOK || body.AccessToken == "" {
		return "", fmt.Errorf("token endpoint %d: %s", res.StatusCode, body.Error)
	}
	return body.AccessToken, nil
}

type googleUser struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
}

func (s *Server) fetchUserinfo(accessToken string) (*googleUser, error) {
	req, _ := http.NewRequest(http.MethodGet, s.cfg.GoogleUserinfoURL, nil)
	req.Header.Set("Authorization", "Bearer "+accessToken)
	res, err := s.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("userinfo %d", res.StatusCode)
	}
	var u googleUser
	return &u, json.NewDecoder(res.Body).Decode(&u)
}

// ---------- cookie & util ----------

func (s *Server) setCookie(c *fiber.Ctx, name, value, path string, ttl time.Duration) {
	c.Cookie(&fiber.Cookie{
		Name: name, Value: value, Path: path,
		MaxAge: int(ttl.Seconds()), Expires: time.Now().Add(ttl),
		HTTPOnly: true, Secure: s.cfg.CookieSecure, SameSite: fiber.CookieSameSiteLaxMode,
	})
}

func (s *Server) clearCookie(c *fiber.Ctx, name, path string) {
	c.Cookie(&fiber.Cookie{
		Name: name, Value: "", Path: path, MaxAge: -1, Expires: time.Unix(0, 0),
		HTTPOnly: true, Secure: s.cfg.CookieSecure, SameSite: fiber.CookieSameSiteLaxMode,
	})
}

func (s *Server) mac(data []byte) []byte {
	m := hmac.New(sha256.New, []byte(s.cfg.SessionSecret))
	m.Write(data)
	return m.Sum(nil)
}

func (s *Server) sign(st oauthState) string {
	raw, _ := json.Marshal(st)
	return base64.RawURLEncoding.EncodeToString(raw) + "." + base64.RawURLEncoding.EncodeToString(s.mac(raw))
}

func (s *Server) verify(v string) (*oauthState, error) {
	payload, sig, ok := strings.Cut(v, ".")
	if !ok {
		return nil, errors.New("cookie state tidak ada")
	}
	raw, err1 := base64.RawURLEncoding.DecodeString(payload)
	mac, err2 := base64.RawURLEncoding.DecodeString(sig)
	if err1 != nil || err2 != nil || !hmac.Equal(mac, s.mac(raw)) {
		return nil, errors.New("tanda tangan state tidak valid")
	}
	var st oauthState
	if err := json.Unmarshal(raw, &st); err != nil {
		return nil, err
	}
	if time.Now().Unix() > st.Expires {
		return nil, errors.New("state kedaluwarsa")
	}
	return &st, nil
}

// safeRedirect hanya mengizinkan path relatif di web app sendiri (cegah open redirect).
func safeRedirect(r string) string {
	if r == "" || !strings.HasPrefix(r, "/") || strings.HasPrefix(r, "//") ||
		strings.ContainsAny(r, "\\\r\n") || len(r) > 512 {
		return "/forms"
	}
	return r
}

func randB64(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
