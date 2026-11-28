package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Hapus respons: hanya pemilik/Editor; statistik ringkasan dikurangi sesuai respons yang dihapus;
// "hapus semua" tidak menyentuh formulir lain.
func TestDeleteResponses(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	uniq := strings.ToLower(randB64(6))
	owner, _ := st.UpsertUser(ctx, "owner"+uniq+"@a.com", "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{
		{ID: "q1", Type: formschema.MultipleChoice, Title: "Warna", Options: []formschema.Option{{ID: "a", Label: "Merah"}, {ID: "b", Label: "Biru"}}},
	}}}}
	settings := formschema.Settings{AcceptingResponses: true}
	cfg := config.Config{WebOrigin: web, AuthMode: "dev", SessionSecret: strings.Repeat("s", 32), SessionTTL: time.Hour, TrustedProxies: cidrs("0.0.0.0/32")}
	app := New(cfg, st, Options{HTTP: &http.Client{Timeout: 2 * time.Second}})

	newForm := func() (string, string) {
		id, err := st.CreateForm(ctx, owner, "Survei", "", schema, settings, json.RawMessage(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.Publish(ctx, id, owner); err != nil {
			t.Fatal(err)
		}
		f, _ := st.GetForm(ctx, id, owner)
		return id, f.Slug
	}
	submit := func(slug, choice string) string {
		req := httptest.NewRequest("POST", "/api/public/forms/"+slug+"/responses",
			strings.NewReader(`{"answers":{"q1":{"choices":["`+choice+`"]}}}`))
		req.Header.Set("Content-Type", "application/json")
		res := do(t, app, req)
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		if res.StatusCode != 201 {
			t.Fatalf("submit: %d %v", res.StatusCode, out)
		}
		return out["id"].(string)
	}
	stats := func(formID string) map[string]int64 {
		list, err := st.Summary(ctx, formID, owner)
		if err != nil {
			t.Fatal(err)
		}
		m := map[string]int64{}
		for _, s := range list {
			m[s.OptionID] = s.Count
		}
		return m
	}

	id, slug := newForm()
	other, otherSlug := newForm()
	r1 := submit(slug, "a")
	submit(slug, "a")
	submit(slug, "b")
	submit(otherSlug, "b")

	ed, _, _ := st.AddCollaborator(ctx, id, owner, "editor"+uniq+"@a.com", "editor")
	vw, _, _ := st.AddCollaborator(ctx, id, owner, "viewer"+uniq+"@a.com", "viewer")
	stranger, _ := st.UpsertUser(ctx, "x"+uniq+"@a.com", "")

	if _, _, err := st.DeleteResponses(ctx, id, vw.UserID, []string{r1}); !errors.Is(err, store.ErrForbidden) {
		t.Fatalf("Pelihat tidak boleh menghapus, dapat %v", err)
	}
	if _, _, err := st.DeleteResponses(ctx, id, stranger, nil); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("pengguna lain tidak boleh menghapus, dapat %v", err)
	}
	if n, _, err := st.DeleteResponses(ctx, other, ed.UserID, []string{r1}); err == nil || n != 0 {
		t.Fatalf("Editor form lain tidak punya akses ke form ini: n=%d err=%v", n, err)
	}

	n, _, err := st.DeleteResponses(ctx, id, ed.UserID, []string{r1})
	if err != nil || n != 1 {
		t.Fatalf("Editor menghapus satu respons: n=%d err=%v", n, err)
	}
	if got := stats(id); got[""] != 2 || got["a"] != 1 || got["b"] != 1 {
		t.Fatalf("statistik setelah hapus satu: %v, mau total 2, a 1, b 1", got)
	}
	if n, _, _ := st.DeleteResponses(ctx, id, owner, []string{r1}); n != 0 {
		t.Fatalf("respons yang sudah terhapus tidak boleh terhitung lagi, n=%d", n)
	}

	n, _, err = st.DeleteResponses(ctx, id, owner, nil)
	if err != nil || n != 2 {
		t.Fatalf("hapus semua: n=%d err=%v", n, err)
	}
	if got := stats(id); got[""] != 0 || got["a"] != 0 || got["b"] != 0 {
		t.Fatalf("statistik setelah hapus semua: %v", got)
	}
	var left int
	pool.QueryRow(ctx, `SELECT count(*) FROM responses WHERE form_id = $1`, id).Scan(&left)
	if left != 0 {
		t.Fatalf("masih ada %d respons", left)
	}
	if got := stats(other); got[""] != 1 || got["b"] != 1 {
		t.Fatalf("formulir lain ikut berubah: %v", got)
	}
}
