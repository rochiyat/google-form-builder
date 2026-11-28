package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Hapus permanen: hanya pemilik dan hanya formulir di Sampah; respons, versi, dan data terkait
// ikut terhapus. Kosongkan Sampah dan purge otomatis hanya menyentuh formulir yang tepat.
func TestPurgeTrash(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	uniq := strings.ToLower(randB64(6))
	owner, _ := st.UpsertUser(ctx, "owner"+uniq+"@a.com", "")
	other, _ := st.UpsertUser(ctx, "other"+uniq+"@a.com", "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{
		{ID: "q1", Type: formschema.ShortAnswer, Title: "Nama"},
	}}}}
	newForm := func(user string, trashedAgo time.Duration) string {
		id, err := st.CreateForm(ctx, user, "F", "", schema, formschema.Settings{AcceptingResponses: true}, json.RawMessage(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.Publish(ctx, id, user); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO responses (form_id, version_id, answers, edit_token)
			SELECT id, current_version_id, '{"q1":{"text":"a"}}', 'x' FROM forms WHERE id = $1`, id); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO question_stats (form_id, question_id, option_id, count) VALUES ($1, 'q1', '', 1)`, id); err != nil {
			t.Fatal(err)
		}
		if trashedAgo >= 0 {
			if _, err := pool.Exec(ctx, `UPDATE forms SET deleted_at = now() - $2::interval WHERE id = $1`,
				id, trashedAgo.String()); err != nil {
				t.Fatal(err)
			}
		}
		return id
	}
	exists := func(id string) bool {
		var n int
		pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM forms WHERE id = $1) + (SELECT count(*) FROM responses WHERE form_id = $1)
			+ (SELECT count(*) FROM form_versions WHERE form_id = $1) + (SELECT count(*) FROM question_stats WHERE form_id = $1)`, id).Scan(&n)
		return n > 0
	}

	active := newForm(owner, -1)
	trashed := newForm(owner, time.Hour)
	if err := st.PurgeForm(ctx, active, owner); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("formulir yang tidak di Sampah tidak boleh dihapus permanen, dapat %v", err)
	}
	if err := st.PurgeForm(ctx, trashed, other); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("pengguna lain tidak boleh menghapus permanen, dapat %v", err)
	}
	if err := st.PurgeForm(ctx, trashed, owner); err != nil {
		t.Fatalf("pemilik menghapus permanen: %v", err)
	}
	if exists(trashed) {
		t.Fatal("formulir, respons, versi, dan statistik harus ikut terhapus")
	}
	if !exists(active) {
		t.Fatal("formulir aktif tidak boleh tersentuh")
	}

	a, b := newForm(owner, time.Hour), newForm(owner, 2*time.Hour)
	othersTrash := newForm(other, time.Hour)
	ids, err := st.EmptyTrash(ctx, owner)
	if err != nil || len(ids) != 2 || exists(a) || exists(b) {
		t.Fatalf("kosongkan Sampah: %v err=%v", ids, err)
	}
	if !exists(othersTrash) || !exists(active) {
		t.Fatal("kosongkan Sampah hanya boleh menyentuh Sampah milik sendiri")
	}

	old := newForm(owner, 31*24*time.Hour)
	recent := newForm(owner, 29*24*time.Hour)
	ids, err = st.PurgeExpiredTrash(ctx, time.Now().Add(-30*24*time.Hour), 100)
	if err != nil {
		t.Fatal(err)
	}
	if exists(old) || !exists(recent) || !exists(active) || !exists(othersTrash) {
		t.Fatalf("purge otomatis harus hanya menghapus yang lewat masa simpan: %v", ids)
	}
	for _, id := range ids {
		if id == recent || id == active {
			t.Fatalf("purge otomatis menghapus %s", id)
		}
	}
}
