package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Agregasi paralel (worker berkonkurensi 10) untuk satu formulir tidak boleh deadlock dan
// hitungannya harus tepat. Ditemukan lewat load test: urutan upsert question_stats sempat
// mengikuti urutan acak map Go sehingga dua transaksi saling mengunci.
func TestAggregateConcurrent(t *testing.T) {
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	owner, _ := st.UpsertUser(ctx, strings.ToLower("agg"+randB64(6)+"@a.com"), "")

	const questions, responses = 12, 60
	items := []formschema.Item{}
	for q := 0; q < questions; q++ {
		items = append(items, formschema.Item{ID: fmt.Sprintf("q%d", q), Type: formschema.Checkboxes, Title: "Q",
			Options: []formschema.Option{{ID: "a", Label: "A"}, {ID: "b", Label: "B"}, {ID: "c", Label: "C"}}})
	}
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: items}}}
	id, _ := st.CreateForm(ctx, owner, "Paralel", "", schema, formschema.Settings{AcceptingResponses: true}, json.RawMessage(`{}`))
	if _, err := st.Publish(ctx, id, owner); err != nil {
		t.Fatal(err)
	}
	f, _ := st.GetForm(ctx, id, owner)
	cfg := config.Config{WebOrigin: web, AuthMode: "dev", SessionSecret: strings.Repeat("s", 32), SessionTTL: time.Hour, TrustedProxies: cidrs("0.0.0.0/32")}
	app := New(cfg, st, Options{HTTP: &http.Client{Timeout: 2 * time.Second}})

	answers := map[string]any{}
	for q := 0; q < questions; q++ {
		answers[fmt.Sprintf("q%d", q)] = map[string]any{"choices": []string{"a", "b", "c"}}
	}
	body, _ := json.Marshal(map[string]any{"answers": answers})
	for i := 0; i < responses; i++ {
		req := httptest.NewRequest("POST", "/api/public/forms/"+f.Slug+"/responses", strings.NewReader(string(body)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-For", fmt.Sprintf("100.64.0.%d", i+1)) // hindari rate limit per IP
		if res := do(t, app, req); res.StatusCode != 201 {
			t.Fatalf("submit %d: %d", i, res.StatusCode)
		}
	}

	// Ulangi agregasi secara paralel seperti worker: hapus hasil inline dulu.
	if _, err := pool.Exec(ctx, `DELETE FROM question_stats WHERE form_id = $1`, id); err != nil {
		t.Fatal(err)
	}
	var ids []string
	rows, _ := pool.Query(ctx, `UPDATE responses SET aggregated_at = NULL WHERE form_id = $1 RETURNING id`, id)
	for rows.Next() {
		var rid string
		rows.Scan(&rid)
		ids = append(ids, rid)
	}
	if len(ids) != responses {
		t.Fatalf("respons tersimpan %d, mau %d", len(ids), responses)
	}

	var wg sync.WaitGroup
	errs := make(chan error, len(ids))
	sem := make(chan struct{}, 10)
	for _, rid := range ids {
		wg.Add(1)
		go func(rid string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			errs <- st.Aggregate(ctx, rid)
		}(rid)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("agregasi paralel gagal: %v", err)
		}
	}

	var bad int
	pool.QueryRow(ctx, `SELECT count(*) FROM question_stats WHERE form_id = $1 AND count <> $2`, id, responses).Scan(&bad)
	var total int
	pool.QueryRow(ctx, `SELECT count(*) FROM question_stats WHERE form_id = $1`, id).Scan(&total)
	if bad != 0 || total != questions*4 { // per pertanyaan: total + 3 opsi
		t.Fatalf("hitungan salah: %d baris tidak sama dengan %d (dari %d baris)", bad, responses, total)
	}
}
