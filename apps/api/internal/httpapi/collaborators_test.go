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

// Aturan berbagi: hanya pemilik yang mengelola; editor bisa menyunting; viewer hanya membaca;
// kolaborator boleh keluar sendiri; pemilik tidak bisa ditambahkan sebagai kolaborator.
func TestCollaboratorPermissions(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("TEST_DATABASE_URL tidak diset")
	}
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	uniq := strings.ToLower(randB64(6))
	owner, _ := st.UpsertUser(ctx, "owner"+uniq+"@a.com", "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{}}}}
	id, err := st.CreateForm(ctx, owner, "Bersama", "", schema, formschema.Settings{AcceptingResponses: true}, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}

	ed, added, err := st.AddCollaborator(ctx, id, owner, "  Editor"+uniq+"@A.com ", "editor")
	if err != nil || !added || ed.Email != "editor"+uniq+"@a.com" {
		t.Fatalf("tambah editor: %+v added=%v err=%v", ed, added, err)
	}
	if _, added, _ := st.AddCollaborator(ctx, id, owner, "editor"+uniq+"@a.com", "editor"); added {
		t.Fatal("menambah email yang sama harus memperbarui, bukan menambah")
	}
	vw, _, _ := st.AddCollaborator(ctx, id, owner, "viewer"+uniq+"@a.com", "viewer")

	if _, _, err := st.AddCollaborator(ctx, id, owner, "owner"+uniq+"@a.com", "editor"); !errors.Is(err, store.ErrInvalid) {
		t.Fatalf("pemilik sebagai kolaborator harus ditolak, dapat %v", err)
	}
	if _, _, err := st.AddCollaborator(ctx, id, owner, "x"+uniq+"@a.com", "owner"); !errors.Is(err, store.ErrInvalid) {
		t.Fatalf("peran owner lewat berbagi harus ditolak, dapat %v", err)
	}
	if _, _, err := st.AddCollaborator(ctx, id, ed.UserID, "y"+uniq+"@a.com", "editor"); !errors.Is(err, store.ErrForbidden) {
		t.Fatalf("editor tidak boleh mengelola akses, dapat %v", err)
	}

	title := "Diubah editor"
	f, _ := st.GetForm(ctx, id, ed.UserID)
	if _, err := st.UpdateDraft(ctx, id, ed.UserID, store.DraftUpdate{Revision: f.Revision, Title: &title}); err != nil {
		t.Fatalf("editor harus bisa menyunting: %v", err)
	}
	f, _ = st.GetForm(ctx, id, vw.UserID)
	if _, err := st.UpdateDraft(ctx, id, vw.UserID, store.DraftUpdate{Revision: f.Revision, Title: &title}); !errors.Is(err, store.ErrForbidden) {
		t.Fatalf("viewer tidak boleh menyunting, dapat %v", err)
	}

	list, err := st.ListCollaborators(ctx, id, vw.UserID)
	if err != nil || len(list.People) != 3 || list.People[0].Role != "owner" || list.CanManage {
		t.Fatalf("daftar kolaborator untuk viewer: %+v err=%v", list, err)
	}

	if err := st.RemoveCollaborator(ctx, id, ed.UserID, vw.UserID); !errors.Is(err, store.ErrForbidden) {
		t.Fatalf("editor tidak boleh mencabut orang lain, dapat %v", err)
	}
	if err := st.RemoveCollaborator(ctx, id, vw.UserID, vw.UserID); err != nil {
		t.Fatalf("viewer harus bisa keluar sendiri: %v", err)
	}
	if _, err := st.GetForm(ctx, id, vw.UserID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("setelah keluar, form harus tidak terlihat, dapat %v", err)
	}
	if err := st.SetCollaboratorRole(ctx, id, owner, ed.UserID, "viewer"); err != nil {
		t.Fatal(err)
	}
	forms, _ := st.ListForms(ctx, ed.UserID)
	if len(forms) != 1 || forms[0].Role != "viewer" || forms[0].OwnerEmail != "owner"+uniq+"@a.com" {
		t.Fatalf("dashboard editor: %+v", forms)
	}
}
