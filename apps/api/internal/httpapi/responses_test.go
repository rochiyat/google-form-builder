package httpapi

import (
	"context"
	"encoding/json"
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

// Edit respons lewat token: token salah ditolak, statistik lama dikurangi, skor dihitung ulang,
// lalu pemilik menilai pertanyaan paragraf secara manual dalam batas poinnya.
func TestEditResponseAndGrades(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	owner, err := st.UpsertUser(ctx, strings.ToLower("owner"+randB64(6)+"@a.com"), "")
	if err != nil {
		t.Fatal(err)
	}
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{
		{ID: "q1", Type: formschema.MultipleChoice, Title: "2+2", Options: []formschema.Option{{ID: "a", Label: "3"}, {ID: "b", Label: "4"}},
			Quiz: &formschema.Quiz{Points: 1, Correct: []string{"b"}}},
		{ID: "q2", Type: formschema.Paragraph, Title: "Jelaskan", Quiz: &formschema.Quiz{Points: 3}},
	}}}}
	settings := formschema.Settings{AcceptingResponses: true, AllowEditAfterSubmit: true, IsQuiz: true, ReleaseScore: "manual"}
	id, err := st.CreateForm(ctx, owner, "Kuis", "", schema, settings, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Publish(ctx, id, owner); err != nil {
		t.Fatal(err)
	}
	f, _ := st.GetForm(ctx, id, owner)
	cfg := config.Config{WebOrigin: web, AuthMode: "dev", SessionSecret: strings.Repeat("s", 32), SessionTTL: time.Hour, TrustedProxies: cidrs("0.0.0.0/32")}
	app := New(cfg, st, Options{HTTP: &http.Client{Timeout: 2 * time.Second}})

	call := func(method, path, body string) (int, map[string]any) {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := do(t, app, req)
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}
	base := "/api/public/forms/" + f.Slug + "/responses"

	code, out := call("POST", base, `{"answers":{"q1":{"choices":["a"]},"q2":{"text":"karena"}}}`)
	if code != 201 || out["scorePending"] != true || out["score"] != nil {
		t.Fatalf("submit kuis manual harus menyembunyikan skor: %d %v", code, out)
	}
	rid, token := out["id"].(string), out["editToken"].(string)

	if code, _ := call("POST", base+"/"+rid+"/load", `{"token":"salah"}`); code != 403 {
		t.Fatalf("token salah harus 403, dapat %d", code)
	}
	code, out = call("POST", base+"/"+rid+"/load", `{"token":"`+token+`"}`)
	if code != 200 || !strings.Contains(mustJSON(out["answers"]), `"a"`) {
		t.Fatalf("muat jawaban lama gagal: %d %v", code, out)
	}
	if code, out := call("PUT", base+"/"+rid, `{"token":"`+token+`","answers":{"q1":{"choices":["b"]},"q2":{"text":"karena"}}}`); code != 200 {
		t.Fatalf("edit gagal: %d %v", code, out)
	}

	var score int
	var grades map[string]int
	pool.QueryRow(ctx, `SELECT score, grades FROM responses WHERE id = $1`, rid).Scan(&score, &grades)
	if score != 1 || grades["q1"] != 1 {
		t.Fatalf("skor setelah edit = %d %v, mau 1", score, grades)
	}
	var countA, countB int
	pool.QueryRow(ctx, `SELECT
		COALESCE((SELECT count FROM question_stats WHERE form_id=$1 AND question_id='q1' AND option_id='a'), 0),
		COALESCE((SELECT count FROM question_stats WHERE form_id=$1 AND question_id='q1' AND option_id='b'), 0)`, id).Scan(&countA, &countB)
	if countA != 0 || countB != 1 {
		t.Fatalf("statistik setelah edit a=%d b=%d, mau 0 dan 1", countA, countB)
	}

	if _, err := st.SetGrades(ctx, id, rid, owner, map[string]int{"q2": 4}); err == nil {
		t.Fatal("poin di atas maksimum harus ditolak")
	}
	if s, err := st.SetGrades(ctx, id, rid, owner, map[string]int{"q2": 3}); err != nil || s != 4 {
		t.Fatalf("nilai manual: skor %d err %v, mau 4", s, err)
	}
	other, _ := st.UpsertUser(ctx, strings.ToLower("x"+randB64(6)+"@a.com"), "")
	if _, err := st.SetGrades(ctx, id, rid, other, map[string]int{"q2": 0}); err == nil {
		t.Fatal("user lain tidak boleh menilai")
	}
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
