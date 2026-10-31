package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/redis/go-redis/v9"

	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/ratelimit"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

func cidrs(list ...string) []*net.IPNet {
	var out []*net.IPNet
	for _, s := range list {
		_, n, _ := net.ParseCIDR(s)
		out = append(out, n)
	}
	return out
}

func TestClientIP(t *testing.T) {
	// app.Test memakai koneksi dengan remote 0.0.0.0, kita anggap itu proxy (mis. Next.js).
	cases := []struct {
		trusted []string
		xff     string
		want    string
	}{
		{[]string{"0.0.0.0/32"}, "1.2.3.4", "1.2.3.4"},
		{[]string{"0.0.0.0/32"}, "6.6.6.6, 1.2.3.4", "1.2.3.4"},                // kiri dipalsukan penyerang
		{[]string{"0.0.0.0/32", "10.0.0.0/8"}, "1.2.3.4, 10.0.0.5", "1.2.3.4"}, // dua lapis proxy
		{nil, "1.2.3.4", "0.0.0.0"},                                            // koneksi langsung: XFF diabaikan
		{[]string{"0.0.0.0/32"}, "", "0.0.0.0"},
		{[]string{"0.0.0.0/32"}, "bukan-ip", "0.0.0.0"},
	}
	for _, tc := range cases {
		s := &Server{cfg: config.Config{TrustedProxies: cidrs(tc.trusted...)}}
		app := fiber.New()
		app.Get("/", func(c *fiber.Ctx) error { return c.SendString(s.clientIP(c)) })
		req := httptest.NewRequest("GET", "/", nil)
		if tc.xff != "" {
			req.Header.Set("X-Forwarded-For", tc.xff)
		}
		res, _ := app.Test(req)
		got, _ := io.ReadAll(res.Body)
		if string(got) != tc.want {
			t.Errorf("trusted=%v xff=%q: dapat %s, mau %s", tc.trusted, tc.xff, got, tc.want)
		}
	}
}

type fakeTurnstile struct {
	mu       sync.Mutex
	remoteIP string
	srv      *httptest.Server
}

func newFakeTurnstile(t *testing.T) *fakeTurnstile {
	f := &fakeTurnstile{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		f.mu.Lock()
		f.remoteIP = r.Form.Get("remoteip")
		f.mu.Unlock()
		ok := r.Form.Get("secret") == "ts-secret" && r.Form.Get("response") == "ok-token"
		codes := []string{}
		if !ok {
			codes = append(codes, "invalid-input-response")
		}
		json.NewEncoder(w).Encode(map[string]any{"success": ok, "error-codes": codes})
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func setupSubmit(t *testing.T, verifyURL string) (*fiber.App, string) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	_, _, pool := setup(t) // migrasi + pool
	ctx := context.Background()
	st := store.New(pool)

	var limiter ratelimit.Limiter = ratelimit.NewMemory()
	if u := os.Getenv("TEST_REDIS_URL"); u != "" {
		opt, _ := redis.ParseURL(u)
		rdb := redis.NewClient(opt)
		t.Cleanup(func() { rdb.Close() })
		limiter = ratelimit.NewRedis(rdb)
	}

	owner, err := st.UpsertUser(ctx, strings.ToLower("owner"+randB64(6)+"@a.com"), "")
	if err != nil {
		t.Fatal(err)
	}
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{
		{ID: "q1", Type: formschema.ShortAnswer, Title: "Nama", Required: true},
	}}}}
	id, err := st.CreateForm(ctx, owner, "Spam test", "", schema,
		formschema.Settings{AcceptingResponses: true}, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Publish(ctx, id, owner); err != nil {
		t.Fatal(err)
	}
	f, _ := st.GetForm(ctx, id, owner)

	cfg := config.Config{
		WebOrigin: web, AuthMode: "dev", SessionSecret: strings.Repeat("s", 32), SessionTTL: time.Hour,
		TrustedProxies:   cidrs("0.0.0.0/32"),
		TurnstileSiteKey: "ts-site", TurnstileSecret: "ts-secret", TurnstileVerifyURL: verifyURL,
	}
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
	return New(cfg, st, Options{HTTP: &http.Client{Timeout: 2 * time.Second}, Limiter: limiter}), f.Slug
}

func submit(t *testing.T, app *fiber.App, slug, ip, token string) (*http.Response, map[string]any) {
	body := fmt.Sprintf(`{"captchaToken":%q,"answers":{"q1":{"text":"Budi"}}}`, token)
	req := httptest.NewRequest("POST", "/api/public/forms/"+slug+"/responses", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Forwarded-For", ip)
	res := do(t, app, req)
	var out map[string]any
	json.NewDecoder(res.Body).Decode(&out)
	return res, out
}

func TestSubmitCaptchaAndRateLimit(t *testing.T) {
	ts := newFakeTurnstile(t)
	app, slug := setupSubmit(t, ts.srv.URL)
	ip := fmt.Sprintf("203.0.113.%d", time.Now().UnixNano()%250+1)

	// Halaman publik memberi tahu site key ke browser.
	res := do(t, app, httptest.NewRequest("GET", "/api/public/forms/"+slug, nil))
	var pf map[string]any
	json.NewDecoder(res.Body).Decode(&pf)
	if pf["captchaSiteKey"] != "ts-site" {
		t.Fatalf("captchaSiteKey tidak dikirim: %v", pf["captchaSiteKey"])
	}

	if res, out := submit(t, app, slug, ip, ""); res.StatusCode != 403 || out["captcha"] != true {
		t.Fatalf("tanpa token harus 403 captcha, dapat %d %v", res.StatusCode, out)
	}
	if res, _ := submit(t, app, slug, ip, "palsu"); res.StatusCode != 403 {
		t.Fatalf("token palsu harus 403, dapat %d", res.StatusCode)
	}
	if res, out := submit(t, app, slug, ip, "ok-token"); res.StatusCode != 201 {
		t.Fatalf("token valid harus 201, dapat %d %v", res.StatusCode, out)
	}
	if ts.remoteIP != ip {
		t.Errorf("remoteip ke Cloudflare = %q, seharusnya IP klien %q", ts.remoteIP, ip)
	}

	// Batas 10/menit per IP per form (3 request di atas ikut terhitung).
	var last *http.Response
	for i := 0; i < 8; i++ {
		last, _ = submit(t, app, slug, ip, "ok-token")
	}
	if last.StatusCode != 429 || last.Header.Get("Retry-After") == "" {
		t.Fatalf("request ke-11 harus 429 dengan Retry-After, dapat %d", last.StatusCode)
	}
	// IP lain tidak ikut terkena.
	if res, _ := submit(t, app, slug, ip+"9", "ok-token"); res.StatusCode == 429 {
		t.Fatal("IP lain tidak boleh ikut dibatasi")
	}
}

func TestCaptchaProviderDown(t *testing.T) {
	app, slug := setupSubmit(t, "http://127.0.0.1:1/siteverify")
	res, _ := submit(t, app, slug, "198.51.100.7", "ok-token")
	if res.StatusCode != 503 {
		t.Fatalf("Cloudflare tak terjangkau harus 503 (fail-closed), dapat %d", res.StatusCode)
	}
}

func TestProductionRequiresProtection(t *testing.T) {
	base := config.Config{
		WebOrigin: "https://forms.example.com", AuthMode: "google", SessionSecret: strings.Repeat("s", 32),
		GoogleClientID: "x", GoogleSecret: "y",
	}
	if base.Validate() == nil {
		t.Fatal("produksi tanpa Redis/Turnstile harus ditolak")
	}
	base.RedisURL = "redis://r:6379"
	base.TurnstileSiteKey, base.TurnstileSecret = "a", "b"
	if err := base.Validate(); err != nil {
		t.Fatalf("konfigurasi lengkap harus lolos: %v", err)
	}
}
