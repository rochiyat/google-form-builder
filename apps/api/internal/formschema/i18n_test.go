package formschema

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestLocalize(t *testing.T) {
	errs := FieldErrors{"a": "Pertanyaan ini wajib diisi", "b": "Maksimal 3 file", "c": "Isi NIS 6 digit"}
	if got := Localize(errs, "id"); got["a"] != "Pertanyaan ini wajib diisi" {
		t.Fatalf("id harus apa adanya: %v", got)
	}
	got := Localize(errs, "en")
	if got["a"] != "This is a required question" || got["b"] != "Maximum 3 files" || got["c"] != "Isi NIS 6 digit" {
		t.Fatalf("en: %v", got)
	}
	if errs["a"] != "Pertanyaan ini wajib diisi" {
		t.Fatal("Localize tidak boleh mengubah map asal")
	}
}

// Setiap pesan bawaan di validasi dan pemeriksaan file harus punya terjemahan, agar menambah
// pesan baru tanpa terjemahan langsung ketahuan.
func TestEveryMessageTranslated(t *testing.T) {
	msg := regexp.MustCompile(`(?:errs\[[^\]]+\] = |return |msgOr\([^,]+, |FieldErrors\{"[^"]+": )"([A-Z][^"]+)"`)
	for _, file := range []string{"validate.go", "../httpapi/upload.go", "../httpapi/httpapi.go"} {
		src, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range msg.FindAllStringSubmatch(string(src), -1) {
			if strings.Contains(m[1], "%") {
				continue
			}
			if _, ok := english[m[1]]; !ok {
				t.Errorf("%s: pesan %q belum diterjemahkan di i18n.go", file, m[1])
			}
		}
	}
}
