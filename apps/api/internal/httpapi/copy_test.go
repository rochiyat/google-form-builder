package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Salinan: siapa pun yang punya akses boleh menyalin; salinan milik penyalin, berstatus draft,
// tanpa respons/kolaborator, dan ikut masuk ke folder penyalin. Sampah: hanya pemilik yang
// melihat dan memulihkan; setelah dipulihkan, link publik dan respons kembali.
func TestCopyAndRestoreForm(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	uniq := strings.ToLower(randB64(6))
	owner, _ := st.UpsertUser(ctx, "owner"+uniq+"@a.com", "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{
		{ID: "q1", Type: formschema.ShortAnswer, Title: "Nama"},
		{ID: "img", Type: formschema.Image, MediaURL: "/api/public/assets/OLD/abc.png"},
	}}}}
	settings := formschema.Settings{AcceptingResponses: true, IsQuiz: true}
	src, err := st.CreateForm(ctx, owner, "Pendaftaran", "Deskripsi", schema, settings, json.RawMessage(`{"color":"#123456"}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Publish(ctx, src, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO responses (form_id, version_id, answers, edit_token)
		SELECT id, current_version_id, '{}', 'x' FROM forms WHERE id = $1`, src); err != nil {
		t.Fatal(err)
	}
	vw, _, _ := st.AddCollaborator(ctx, src, owner, "viewer"+uniq+"@a.com", "viewer")
	stranger, _ := st.UpsertUser(ctx, "x"+uniq+"@a.com", "")

	// Pelihat menyalin ke foldernya sendiri.
	folder, err := st.CreateFolder(ctx, vw.UserID, "Arsip")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.MoveForm(ctx, vw.UserID, src, &folder.ID); err != nil {
		t.Fatal(err)
	}
	cp, err := st.CopyForm(ctx, src, vw.UserID)
	if err != nil {
		t.Fatalf("Pelihat boleh menyalin: %v", err)
	}
	f, err := st.GetForm(ctx, cp, vw.UserID)
	if err != nil {
		t.Fatal(err)
	}
	if f.Role != "owner" || f.Title != "Salinan dari Pendaftaran" || f.Description != "Deskripsi" ||
		f.Status != "draft" || f.CurrentVersionID != nil || !f.Settings.IsQuiz || len(f.Schema.Sections[0].Items) != 2 {
		t.Fatalf("salinan: %+v", f)
	}
	orig, _ := st.GetForm(ctx, src, owner)
	if f.Slug == orig.Slug {
		t.Fatal("salinan harus punya slug sendiri")
	}
	var responses, collaborators int
	pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM responses WHERE form_id = $1),
		(SELECT count(*) FROM form_permissions WHERE form_id = $1)`, cp).Scan(&responses, &collaborators)
	if responses != 0 || collaborators != 0 {
		t.Fatalf("salinan tidak boleh membawa respons (%d) atau kolaborator (%d)", responses, collaborators)
	}
	forms, _ := st.ListForms(ctx, vw.UserID)
	for _, x := range forms {
		if x.ID == cp && (x.FolderID == nil || *x.FolderID != folder.ID) {
			t.Fatalf("salinan harus masuk folder penyalin, dapat %v", x.FolderID)
		}
	}
	if _, err := st.CopyForm(ctx, src, stranger); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("pengguna tanpa akses tidak boleh menyalin, dapat %v", err)
	}

	if err := st.RewriteAssetURLs(ctx, cp, "/api/public/assets/OLD/", "/api/public/assets/NEW/"); err != nil {
		t.Fatal(err)
	}
	f, _ = st.GetForm(ctx, cp, vw.UserID)
	if f.Schema.Sections[0].Items[1].MediaURL != "/api/public/assets/NEW/abc.png" {
		t.Fatalf("URL aset salinan: %q", f.Schema.Sections[0].Items[1].MediaURL)
	}

	// Sampah dan pulihkan.
	if err := st.DeleteForm(ctx, src, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := st.GetPublished(ctx, orig.Slug); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("formulir di Sampah tidak boleh bisa diisi, dapat %v", err)
	}
	trash, err := st.ListTrash(ctx, owner)
	if err != nil || len(trash) != 1 || trash[0].ID != src || trash[0].ResponseCount != 1 {
		t.Fatalf("Sampah pemilik: %+v err=%v", trash, err)
	}
	if trash, _ := st.ListTrash(ctx, vw.UserID); len(trash) != 0 {
		t.Fatalf("Sampah pemilik tidak boleh terlihat kolaborator: %+v", trash)
	}
	if err := st.RestoreForm(ctx, src, vw.UserID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("kolaborator tidak boleh memulihkan, dapat %v", err)
	}
	if err := st.RestoreForm(ctx, src, owner); err != nil {
		t.Fatal(err)
	}
	if err := st.RestoreForm(ctx, src, owner); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("memulihkan formulir yang tidak di Sampah harus 404, dapat %v", err)
	}
	if _, err := st.GetPublished(ctx, orig.Slug); err != nil {
		t.Fatalf("link publik harus kembali setelah dipulihkan: %v", err)
	}
	if forms, _ := st.ListForms(ctx, vw.UserID); len(forms) != 2 {
		t.Fatalf("Pelihat harus melihat lagi formulir yang dipulihkan beserta salinannya, dapat %d", len(forms))
	}
}
