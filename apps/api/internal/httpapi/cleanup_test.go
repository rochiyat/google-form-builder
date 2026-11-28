package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/azfirazka/formbuilder/api/internal/blob"
	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/jobs"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Pembersihan storage terhadap S3 sungguhan: file jawaban yatim dan export lama dihapus, file
// yang dirujuk respons dan file yang masih baru tetap ada. Butuh bucket KHUSUS test karena
// pembersihan menyapu seluruh bucket (TEST_S3_BUCKET, mis. formbuilder-test).
func TestCleanupStorage(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" || os.Getenv("TEST_S3_BUCKET") == "" {
		t.Skip("TEST_DATABASE_URL / TEST_S3_* tidak diset")
	}
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	files, err := blob.New(blob.Config{
		Endpoint: os.Getenv("TEST_S3_ENDPOINT"), PublicURL: "http://" + os.Getenv("TEST_S3_ENDPOINT"), Region: "garage",
		Bucket: os.Getenv("TEST_S3_BUCKET"), AccessKey: os.Getenv("TEST_S3_ACCESS_KEY"), SecretKey: os.Getenv("TEST_S3_SECRET_KEY"),
	})
	if err != nil {
		t.Fatal(err)
	}

	owner, _ := st.UpsertUser(ctx, strings.ToLower("owner"+randB64(6)+"@a.com"), "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{}}}}
	id, err := st.CreateForm(ctx, owner, "F", "", schema, formschema.Settings{AcceptingResponses: true}, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Publish(ctx, id, owner); err != nil {
		t.Fatal(err)
	}
	put := func(key string) {
		if err := files.Put(ctx, key, bytes.NewReader([]byte("x")), 1, "text/plain"); err != nil {
			t.Fatal(err)
		}
	}
	exists := func(key string) bool {
		_, err := files.Stat(ctx, key)
		if err != nil && !errors.Is(err, blob.ErrNotFound) {
			t.Fatal(err)
		}
		return err == nil
	}
	known := "responses/" + id + "/" + randB64(8) + "/lamaran.pdf"
	orphan := "responses/" + id + "/" + randB64(8) + "/batal.pdf"
	export := "exports/" + id + "/" + randB64(8) + ".xlsx"
	for _, k := range []string{known, orphan, export} {
		put(k)
	}
	var rid string
	if err := pool.QueryRow(ctx, `INSERT INTO responses (form_id, version_id, answers, edit_token)
		SELECT id, current_version_id, '{}', 'x' FROM forms WHERE id = $1 RETURNING id`, id).Scan(&rid); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO response_files (response_id, question_id, s3_key, size, mime)
		VALUES ($1, 'q1', $2, 1, 'application/pdf')`, rid, known); err != nil {
		t.Fatal(err)
	}
	exp, err := st.CreateExport(ctx, id, owner)
	if err != nil {
		t.Fatal(err)
	}

	// Sekarang: semuanya masih baru, tidak ada yang dihapus.
	res, err := jobs.CleanupStorage(ctx, st, files, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !exists(known) || !exists(orphan) || !exists(export) {
		t.Fatalf("file baru tidak boleh dihapus: %+v", res)
	}
	if _, err := st.GetExport(ctx, id, exp.ID, owner); err != nil {
		t.Fatalf("catatan export baru tidak boleh dihapus: %v", err)
	}

	// Dua hari kemudian: yatim dan export lama dihapus, file yang dirujuk respons tetap ada.
	res, err = jobs.CleanupStorage(ctx, st, files, time.Now().Add(48*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if !exists(known) {
		t.Fatal("file yang dirujuk respons tidak boleh dihapus")
	}
	if exists(orphan) || exists(export) {
		t.Fatalf("file yatim dan export lama harus terhapus: %+v", res)
	}
	if _, err := st.GetExport(ctx, id, exp.ID, owner); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("catatan export lama harus terhapus, dapat %v", err)
	}
	if res.OrphanFiles < 1 || res.ExportFiles < 1 || res.ExportRows < 1 {
		t.Fatalf("hasil pembersihan: %+v", res)
	}
	_ = files.RemoveForm(ctx, id)
}
