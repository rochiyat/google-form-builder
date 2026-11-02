package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Folder bersifat pribadi: penempatan form per user, form dibagikan bisa ditaruh di folder
// kolaborator, hapus folder tidak menghapus form, dan akses dicabut ikut membersihkan penempatan.
func TestFolders(t *testing.T) {
	_, _, pool := setup(t)
	ctx := context.Background()
	st := store.New(pool)
	uniq := strings.ToLower(randB64(6))
	owner, _ := st.UpsertUser(ctx, "fo"+uniq+"@a.com", "")
	other, _ := st.UpsertUser(ctx, "fx"+uniq+"@a.com", "")
	schema := formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{}}}}
	form, _ := st.CreateForm(ctx, owner, "Absensi", "", schema, formschema.Settings{}, json.RawMessage(`{}`))

	if _, err := st.CreateFolder(ctx, owner, "   "); !errors.Is(err, store.ErrInvalid) {
		t.Fatalf("nama kosong harus ditolak, dapat %v", err)
	}
	if _, err := st.CreateFolder(ctx, owner, strings.Repeat("a", 101)); !errors.Is(err, store.ErrInvalid) {
		t.Fatalf("nama > 100 karakter harus ditolak, dapat %v", err)
	}
	kelas, err := st.CreateFolder(ctx, owner, " Kelas 7 ")
	if err != nil || kelas.Name != "Kelas 7" {
		t.Fatalf("buat folder: %+v %v", kelas, err)
	}
	if err := st.MoveForm(ctx, owner, form, &kelas.ID); err != nil {
		t.Fatal(err)
	}
	list, _ := st.ListForms(ctx, owner)
	if len(list) != 1 || list[0].FolderID == nil || *list[0].FolderID != kelas.ID {
		t.Fatalf("form harus di folder: %+v", list)
	}

	// Orang lain tidak bisa memakai folder atau form yang bukan haknya.
	if err := st.MoveForm(ctx, other, form, nil); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("tanpa akses ke form harus not found, dapat %v", err)
	}
	if _, _, err := st.AddCollaborator(ctx, form, owner, "fx"+uniq+"@a.com", "viewer"); err != nil {
		t.Fatal(err)
	}
	if err := st.MoveForm(ctx, other, form, &kelas.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("folder milik orang lain harus not found, dapat %v", err)
	}
	if err := st.RenameFolder(ctx, other, kelas.ID, "Bajak"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("rename folder orang lain harus not found, dapat %v", err)
	}

	// Kolaborator menaruh form yang dibagikan ke folder pribadinya; susunan pemilik tidak berubah.
	arsip, _ := st.CreateFolder(ctx, other, "Arsip")
	if err := st.MoveForm(ctx, other, form, &arsip.ID); err != nil {
		t.Fatal(err)
	}
	ol, _ := st.ListForms(ctx, other)
	if len(ol) != 1 || *ol[0].FolderID != arsip.ID {
		t.Fatalf("dashboard kolaborator: %+v", ol)
	}
	list, _ = st.ListForms(ctx, owner)
	if *list[0].FolderID != kelas.ID {
		t.Fatalf("folder pemilik ikut berubah: %+v", list)
	}
	fs, _ := st.ListFolders(ctx, other)
	if len(fs) != 1 || fs[0].FormCount != 1 {
		t.Fatalf("folder kolaborator: %+v", fs)
	}

	// Akses dicabut: form hilang dari folder kolaborator.
	if err := st.RemoveCollaborator(ctx, form, owner, other); err != nil {
		t.Fatal(err)
	}
	fs, _ = st.ListFolders(ctx, other)
	if fs[0].FormCount != 0 {
		t.Fatalf("hitungan setelah akses dicabut: %+v", fs)
	}

	// Hapus folder: form kembali ke tanpa folder, tidak ikut terhapus.
	if err := st.DeleteFolder(ctx, owner, kelas.ID); err != nil {
		t.Fatal(err)
	}
	list, _ = st.ListForms(ctx, owner)
	if len(list) != 1 || list[0].FolderID != nil {
		t.Fatalf("setelah folder dihapus: %+v", list)
	}
}
