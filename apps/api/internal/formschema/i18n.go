package formschema

import (
	"fmt"
	"regexp"
)

// Pesan validasi dibuat dalam bahasa Indonesia; Localize menerjemahkannya ke bahasa formulir
// (Settings.Language) tepat sebelum dikirim ke responden. Pesan kustom pemilik tidak ada di
// tabel sehingga dikirim apa adanya. Padanan teks web: packages/form-schema/src/i18n.ts.
var english = map[string]string{
	"Pertanyaan ini wajib diisi":                "This is a required question",
	"Email wajib diisi":                         "Email is required",
	"Jawaban terlalu panjang":                   "Answer is too long",
	"Pilih satu opsi":                           "Choose one option",
	"Isi jawaban lainnya":                       "Fill in your other answer",
	"Opsi tidak valid":                          "Invalid option",
	"Opsi duplikat":                             "Duplicate option",
	"Jumlah pilihan tidak sesuai":               "Number of selections doesn't match the requirement",
	"Pilih nilai":                               "Choose a value",
	"Nilai di luar skala":                       "Value is outside the scale",
	"Grid tidak valid":                          "Invalid grid answer",
	"Baris tidak valid":                         "Invalid row",
	"Pilih satu kolom per baris":                "Choose one column per row",
	"Kolom tidak valid":                         "Invalid column",
	"Isi setiap baris":                          "Answer every row",
	"Tanggal tidak valid":                       "Invalid date",
	"Waktu tidak valid":                         "Invalid time",
	"File ganda":                                "Duplicate file",
	"Harus berupa angka":                        "Must be a number",
	"Angka di luar rentang":                     "Number is out of range",
	"Panjang teks tidak sesuai":                 "Text length doesn't match the requirement",
	"Format tidak sesuai":                       "Doesn't match the required format",
	"Email tidak valid":                         "Invalid email address",
	"URL tidak valid":                           "Invalid URL",
	"File tidak valid, unggah ulang":            "Invalid file, upload it again",
	"File belum selesai diunggah, unggah ulang": "The file didn't finish uploading, upload it again",
	"File terlalu besar":                        "File is too large",
}

var maxFiles = regexp.MustCompile(`^Maksimal (\d+) file$`)

// Localize mengembalikan salinan errs dalam bahasa lang ("id" atau kosong = tanpa perubahan).
func Localize(errs FieldErrors, lang string) FieldErrors {
	if lang != "en" || errs == nil {
		return errs
	}
	out := make(FieldErrors, len(errs))
	for k, msg := range errs {
		out[k] = localize(msg)
	}
	return out
}

func localize(msg string) string {
	if t, ok := english[msg]; ok {
		return t
	}
	if m := maxFiles.FindStringSubmatch(msg); m != nil {
		return fmt.Sprintf("Maximum %s files", m[1])
	}
	return msg
}
