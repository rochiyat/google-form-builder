package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Endpoint internal collab: wajib rahasia; simpan menulis draft + state; PATCH biasa menaikkan
// epoch sehingga simpan dari dokumen lama ditolak 409 dan state lama tidak dimuat lagi.
func TestCollabInternal(t *testing.T) {
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	const secret = "rahasia-collab-uji-123"
	app := NewWithClient(config.Config{
		WebOrigin: web, AuthMode: "dev", SessionSecret: strings.Repeat("s", 32), SessionTTL: time.Hour, CollabSecret: secret,
	}, st, http.DefaultClient)

	owner, _ := st.UpsertUser(ctx, "collab"+strings.ToLower(randB64(6))+"@a.com", "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{}}}}
	id, err := st.CreateForm(ctx, owner, "Awal", "", schema, formschema.Settings{AcceptingResponses: true}, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}

	call := func(method, key, body string) (*http.Response, map[string]any) {
		req := httptest.NewRequest(method, "/internal/collab/forms/"+id, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if key != "" {
			req.Header.Set("X-Collab-Secret", key)
		}
		res := do(t, app, req)
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return res, out
	}

	if res, _ := call("GET", "salah", ""); res.StatusCode != 404 {
		t.Fatalf("rahasia salah harus 404, dapat %d", res.StatusCode)
	}
	res, doc := call("GET", secret, "")
	if res.StatusCode != 200 || doc["state"] != nil || doc["title"] != "Awal" {
		t.Fatalf("muat awal: %d %v", res.StatusCode, doc)
	}
	epoch := int(doc["epoch"].(float64))

	save := func(e int, title string) *http.Response {
		b, _ := json.Marshal(map[string]any{
			"epoch": e, "title": title, "description": "", "schema": schema,
			"settings": map[string]any{"acceptingResponses": true}, "theme": map[string]any{}, "state": []byte{1, 2, 3},
		})
		r, _ := call("PUT", secret, string(b))
		return r
	}
	if r := save(epoch, "Dari collab"); r.StatusCode != 200 {
		t.Fatalf("simpan: %d", r.StatusCode)
	}
	_, doc = call("GET", secret, "")
	if doc["title"] != "Dari collab" || doc["state"] != "AQID" {
		t.Fatalf("setelah simpan: %v", doc)
	}

	// Simpan collab tidak menaikkan epoch; PATCH biasa menaikkannya.
	f, _ := st.GetForm(ctx, id, owner)
	if f.CollabEpoch != epoch {
		t.Fatalf("epoch berubah oleh simpan collab: %d", f.CollabEpoch)
	}
	title := "Dari PATCH"
	if _, err := st.UpdateDraft(ctx, id, owner, store.DraftUpdate{Revision: f.Revision, Title: &title}); err != nil {
		t.Fatal(err)
	}
	if r := save(epoch, "Dokumen usang"); r.StatusCode != 409 {
		t.Fatalf("simpan dari epoch lama harus 409, dapat %d", r.StatusCode)
	}
	_, doc = call("GET", secret, "")
	if int(doc["epoch"].(float64)) != epoch+1 || doc["state"] != nil || doc["title"] != "Dari PATCH" {
		t.Fatalf("epoch baru harus dibangun dari draft: %v", doc)
	}
}
