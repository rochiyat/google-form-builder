package httpapi

// Test integrasi alur login Google memakai provider OAuth palsu + PostgreSQL sungguhan.
// Jalankan dengan: TEST_DATABASE_URL=postgres://... go test ./internal/httpapi/
// (database akan diisi tabel; pakai database khusus test).

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/migrate"
	"github.com/azfirazka/formbuilder/api/internal/store"
	"github.com/azfirazka/formbuilder/api/migrations"
)

const web = "http://web.test"

type fakeGoogle struct {
	srv          *httptest.Server
	wantVerifier string // diisi test: verifier yang diharapkan
	gotVerifier  string
	user         googleUser
}

func newFakeGoogle(t *testing.T) *fakeGoogle {
	g := &fakeGoogle{}
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		g.gotVerifier = r.Form.Get("code_verifier")
		if r.Form.Get("code") != "good-code" || r.Form.Get("client_secret") != "secret" {
			w.WriteHeader(http.StatusBadRequest)
			json.NewEncoder(w).Encode(map[string]string{"error": "invalid_grant"})
			return
		}
		json.NewEncoder(w).Encode(map[string]string{"access_token": "at-123"})
	})
	mux.HandleFunc("/userinfo", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer at-123" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		json.NewEncoder(w).Encode(g.user)
	})
	g.srv = httptest.NewServer(mux)
	t.Cleanup(g.srv.Close)
	return g
}

func setup(t *testing.T) (*fiber.App, *fakeGoogle, *pgxpool.Pool) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := migrate.Up(ctx, pool, migrations.FS); err != nil {
		t.Fatal(err)
	}
	g := newFakeGoogle(t)
	cfg := config.Config{
		WebOrigin: web, AuthMode: "google", SessionSecret: strings.Repeat("s", 32),
		SessionTTL: time.Hour, GoogleClientID: "cid", GoogleSecret: "secret",
		GoogleAuthURL: g.srv.URL + "/auth", GoogleTokenURL: g.srv.URL + "/token",
		GoogleUserinfoURL: g.srv.URL + "/userinfo",
	}
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
	return NewWithClient(cfg, store.New(pool), g.srv.Client()), g, pool
}

func do(t *testing.T, app *fiber.App, req *http.Request) *http.Response {
	t.Helper()
	res, err := app.Test(req, 5000)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func cookie(res *http.Response, name string) *http.Cookie {
	for _, c := range res.Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

// login menjalankan start -> (Google) -> callback dan mengembalikan respons callback.
func login(t *testing.T, app *fiber.App, g *fakeGoogle, code string, tamperState bool) *http.Response {
	start := do(t, app, httptest.NewRequest("GET", "/api/auth/google/start?redirect=/forms/abc", nil))
	if start.StatusCode != http.StatusFound {
		t.Fatalf("start status %d", start.StatusCode)
	}
	loc, _ := url.Parse(start.Header.Get("Location"))
	q := loc.Query()
	if q.Get("code_challenge_method") != "S256" || q.Get("redirect_uri") != web+"/api/auth/google/callback" {
		t.Fatalf("parameter OAuth salah: %v", q)
	}
	oc := cookie(start, oauthCookie)
	if oc == nil || !oc.HttpOnly {
		t.Fatal("cookie state harus HttpOnly")
	}
	state := q.Get("state")
	if tamperState {
		state = "attacker"
	}
	req := httptest.NewRequest("GET", "/api/auth/google/callback?code="+code+"&state="+state, nil)
	req.AddCookie(oc)
	return do(t, app, req)
}

func TestGoogleLoginFlow(t *testing.T) {
	app, g, pool := setup(t)
	email := strings.ToLower("user" + randB64(6) + "@azfirazka.com")
	g.user = googleUser{Sub: "sub-" + randB64(6), Email: email, EmailVerified: true, Name: "Rochiyat"}

	res := login(t, app, g, "good-code", false)
	if res.StatusCode != http.StatusFound || res.Header.Get("Location") != web+"/forms/abc" {
		t.Fatalf("callback: %d %s", res.StatusCode, res.Header.Get("Location"))
	}
	if g.gotVerifier == "" {
		t.Fatal("code_verifier PKCE tidak dikirim")
	}
	sess := cookie(res, sessionCookie)
	if sess == nil || !sess.HttpOnly || sess.SameSite != http.SameSiteLaxMode {
		t.Fatalf("cookie sesi tidak aman: %+v", sess)
	}

	// Token mentah tidak boleh tersimpan di DB.
	var n int
	pool.QueryRow(context.Background(), `SELECT count(*) FROM sessions WHERE token_hash = $1`, sess.Value).Scan(&n)
	if n != 0 {
		t.Fatal("token disimpan mentah")
	}

	// /me dengan cookie -> user; tanpa cookie -> 401.
	req := httptest.NewRequest("GET", "/api/auth/me", nil)
	req.AddCookie(sess)
	me := do(t, app, req)
	body, _ := io.ReadAll(me.Body)
	if me.StatusCode != 200 || !strings.Contains(string(body), email) {
		t.Fatalf("/me: %d %s", me.StatusCode, body)
	}
	if r := do(t, app, httptest.NewRequest("GET", "/api/forms", nil)); r.StatusCode != 401 {
		t.Fatalf("/forms tanpa login harus 401, dapat %d", r.StatusCode)
	}

	// CSRF: POST dari origin lain ditolak walau membawa cookie.
	req = httptest.NewRequest("POST", "/api/forms", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://evil.example")
	req.AddCookie(sess)
	if r := do(t, app, req); r.StatusCode != 403 {
		t.Fatalf("origin asing harus 403, dapat %d", r.StatusCode)
	}

	// Logout mematikan sesi di server.
	req = httptest.NewRequest("POST", "/api/auth/logout", nil)
	req.Header.Set("Origin", web)
	req.AddCookie(sess)
	if r := do(t, app, req); r.StatusCode != 204 {
		t.Fatalf("logout %d", r.StatusCode)
	}
	req = httptest.NewRequest("GET", "/api/auth/me", nil)
	req.AddCookie(sess)
	if r := do(t, app, req); r.StatusCode != 401 {
		t.Fatalf("sesi harus mati setelah logout, dapat %d", r.StatusCode)
	}
}

func TestGoogleLoginRejects(t *testing.T) {
	app, g, _ := setup(t)
	g.user = googleUser{Sub: "s-" + randB64(6), Email: "x" + randB64(6) + "@a.com", EmailVerified: true}

	cases := map[string]*http.Response{
		"state":    login(t, app, g, "good-code", true),
		"exchange": login(t, app, g, "bad-code", false),
	}
	g.user.EmailVerified = false
	cases["unverified"] = login(t, app, g, "good-code", false)

	for want, res := range cases {
		if res.Header.Get("Location") != web+"/login?error="+want || cookie(res, sessionCookie) != nil {
			t.Errorf("%s: harus ditolak tanpa sesi, dapat %s", want, res.Header.Get("Location"))
		}
	}

	// Callback tanpa cookie state (mis. dipanggil langsung oleh penyerang).
	res := do(t, app, httptest.NewRequest("GET", "/api/auth/google/callback?code=good-code&state=x", nil))
	if res.Header.Get("Location") != web+"/login?error=state" {
		t.Errorf("tanpa cookie state harus ditolak, dapat %s", res.Header.Get("Location"))
	}

	// Email yang sudah terikat akun Google lain tidak boleh diambil alih.
	g.user = googleUser{Sub: "owner-" + randB64(6), Email: "shared" + randB64(6) + "@a.com", EmailVerified: true}
	login(t, app, g, "good-code", false)
	g.user.Sub = "intruder-" + randB64(6)
	if res := login(t, app, g, "good-code", false); res.Header.Get("Location") != web+"/login?error=conflict" {
		t.Errorf("pengambilalihan email harus ditolak, dapat %s", res.Header.Get("Location"))
	}
}

func TestSafeRedirect(t *testing.T) {
	for in, want := range map[string]string{
		"/forms/1": "/forms/1", "": "/forms", "https://evil.com": "/forms",
		"//evil.com": "/forms", "/\\evil.com": "/forms",
	} {
		if got := safeRedirect(in); got != want {
			t.Errorf("safeRedirect(%q) = %q, want %q", in, got, want)
		}
	}
}
