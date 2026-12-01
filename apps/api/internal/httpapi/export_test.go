package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/jobs"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Kolom Email di export XLSX hanya ada bila email dikumpulkan (setelan aktif atau ada respons
// yang punya email), agar tidak muncul kolom kosong.
func TestExportEmailColumn(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	owner, _ := st.UpsertUser(ctx, strings.ToLower("owner"+randB64(6)+"@a.com"), "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{
		{ID: "q1", Type: formschema.ShortAnswer, Title: "Nama"},
	}}}}
	newForm := func(settings formschema.Settings, email any) string {
		id, err := st.CreateForm(ctx, owner, "F", "", schema, settings, json.RawMessage(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.Publish(ctx, id, owner); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO responses (form_id, version_id, answers, edit_token, email)
			SELECT id, current_version_id, '{"q1":{"text":"Budi"}}', 'x', $2 FROM forms WHERE id = $1`, id, email); err != nil {
			t.Fatal(err)
		}
		return id
	}
	header := func(id string) []string {
		var buf bytes.Buffer
		if _, err := jobs.BuildXLSX(ctx, st, id, &buf); err != nil {
			t.Fatal(err)
		}
		f, err := excelize.OpenReader(&buf)
		if err != nil {
			t.Fatal(err)
		}
		rows, err := f.GetRows("Respons")
		if err != nil || len(rows) < 2 {
			t.Fatalf("rows=%v err=%v", rows, err)
		}
		return rows[0]
	}

	cases := []struct {
		name     string
		settings formschema.Settings
		email    any
		want     string
	}{
		{"email tidak dikumpulkan", formschema.Settings{AcceptingResponses: true}, nil, "Waktu,Nama"},
		{"setelan aktif", formschema.Settings{AcceptingResponses: true, CollectEmail: true}, "budi@a.com", "Waktu,Email,Nama"},
		{"setelan dimatikan setelah ada email", formschema.Settings{AcceptingResponses: true}, "budi@a.com", "Waktu,Email,Nama"},
	}
	for _, c := range cases {
		if got := strings.Join(header(newForm(c.settings, c.email)), ","); got != c.want {
			t.Errorf("%s: header %q, mau %q", c.name, got, c.want)
		}
	}
}
