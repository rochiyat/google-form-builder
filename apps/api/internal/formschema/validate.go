package formschema

import (
	"fmt"
	"math"
	"net/mail"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
)

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// ValidateForm memeriksa struktur skema sebelum disimpan/dipublikasikan.
func ValidateForm(f Form) FieldErrors {
	errs := FieldErrors{}
	if len(f.Sections) == 0 {
		errs["_form"] = "form harus punya minimal satu section"
		return errs
	}
	seen := map[string]bool{}
	sectionIDs := map[string]bool{}
	for _, s := range f.Sections {
		sectionIDs[s.ID] = true
	}
	checkTarget := func(key, target string) {
		if target != "" && target != Submit && !sectionIDs[target] {
			errs[key] = fmt.Sprintf("tujuan section %q tidak ditemukan", target)
		}
	}
	checkID := func(key, id string) {
		if !idPattern.MatchString(id) {
			errs[key] = fmt.Sprintf("ID %q tidak valid", id)
		} else if seen[id] {
			errs[key] = fmt.Sprintf("ID %q duplikat", id)
		}
		seen[id] = true
	}

	for _, s := range f.Sections {
		checkID(s.ID, s.ID)
		checkTarget(s.ID, s.Next)
		for _, it := range s.Items {
			checkID(it.ID, it.ID)
			if !questionTypes[it.Type] && !displayTypes[it.Type] {
				errs[it.ID] = fmt.Sprintf("tipe %q tidak dikenal", it.Type)
				continue
			}
			switch {
			case it.Type.IsChoice():
				if len(it.Options) == 0 {
					errs[it.ID] = "pertanyaan pilihan butuh minimal satu opsi"
				}
				for _, o := range it.Options {
					checkID(it.ID, o.ID)
					if o.GoTo != "" && it.Type == Checkboxes {
						errs[it.ID] = "percabangan hanya untuk multiple choice dan dropdown"
					}
					checkTarget(it.ID, o.GoTo)
				}
			case it.Type == LinearScale:
				if it.Scale == nil || it.Scale.Min < 0 || it.Scale.Min > 1 || it.Scale.Max < 2 || it.Scale.Max > 10 {
					errs[it.ID] = "skala harus min 0..1 dan max 2..10"
				}
			case it.Type == Rating:
				if it.Scale == nil || it.Scale.Max < 3 || it.Scale.Max > 10 {
					errs[it.ID] = "rating harus 3..10"
				}
			case it.Type == MCGrid || it.Type == CheckboxGrid:
				if it.Grid == nil || len(it.Grid.Rows) == 0 || len(it.Grid.Columns) == 0 {
					errs[it.ID] = "grid butuh minimal satu baris dan satu kolom"
				}
			}
			if v := it.Validation; v != nil && v.Kind == "regex" {
				if _, err := regexp.Compile(v.Pattern); err != nil {
					errs[it.ID] = "pola regex tidak valid"
				}
			}
		}
	}
	if len(errs) == 0 {
		return nil
	}
	return errs
}

// NextSection mengembalikan index section berikutnya, atau -1 untuk submit.
// HARUS identik dengan nextSectionIndex di packages/form-schema.
func NextSection(f Form, current int, answers Answers) int {
	if current < 0 || current >= len(f.Sections) {
		return -1
	}
	s := f.Sections[current]
	target := ""
	for _, it := range s.Items {
		if it.Type != MultipleChoice && it.Type != Dropdown {
			continue
		}
		a, ok := answers[it.ID]
		if !ok || len(a.Choices) == 0 {
			continue
		}
		if i := slices.IndexFunc(it.Options, func(o Option) bool { return o.ID == a.Choices[0] }); i >= 0 && it.Options[i].GoTo != "" {
			target = it.Options[i].GoTo
			break
		}
	}
	if target == "" {
		target = s.Next
	}
	switch target {
	case "":
		if current+1 < len(f.Sections) {
			return current + 1
		}
		return -1
	case Submit:
		return -1
	}
	return slices.IndexFunc(f.Sections, func(x Section) bool { return x.ID == target })
}

// VisitedSections menelusuri jalur yang dilalui responden berdasarkan jawabannya.
func VisitedSections(f Form, answers Answers) []int {
	var path []int
	visited := map[int]bool{}
	for i := 0; i >= 0 && !visited[i]; i = NextSection(f, i, answers) {
		visited[i] = true
		path = append(path, i)
	}
	return path
}

// Result adalah hasil validasi submission.
type Result struct {
	Answers  Answers // hanya jawaban dari section yang benar-benar dilalui
	Score    int
	MaxScore int
	// Points: poin otomatis per pertanyaan kuis yang dijawab (0 = salah atau menunggu dinilai manual).
	Points map[string]int
}

// ValidateSubmission memvalidasi jawaban terhadap skema versi yang dipublikasikan.
func ValidateSubmission(f Form, answers Answers) (Result, FieldErrors) {
	res := Result{Answers: Answers{}, Points: map[string]int{}}
	errs := FieldErrors{}
	for _, si := range VisitedSections(f, answers) {
		for _, it := range f.Sections[si].Items {
			if !it.Type.IsQuestion() {
				continue
			}
			if it.Quiz != nil {
				res.MaxScore += it.Quiz.Points // pertanyaan kosong tetap dihitung di nilai maksimum
			}
			a, ok := answers[it.ID]
			if !ok || isEmpty(a) {
				if it.Required {
					errs[it.ID] = "Pertanyaan ini wajib diisi"
				}
				continue
			}
			if msg := validateAnswer(it, a); msg != "" {
				errs[it.ID] = msg
				continue
			}
			res.Answers[it.ID] = a
			if it.Quiz != nil {
				p := 0
				if isCorrect(it, a) {
					p = it.Quiz.Points
				}
				res.Points[it.ID] = p
				res.Score += p
			}
		}
	}
	if len(errs) > 0 {
		return res, errs
	}
	return res, nil
}

func isEmpty(a Answer) bool {
	return strings.TrimSpace(a.Text) == "" && a.Number == nil && len(a.Choices) == 0 &&
		len(a.Grid) == 0 && len(a.Files) == 0
}

func optionIDs(opts []Option) map[string]bool {
	m := make(map[string]bool, len(opts))
	for _, o := range opts {
		m[o.ID] = true
	}
	return m
}

func validateAnswer(it Item, a Answer) string {
	switch it.Type {
	case ShortAnswer, Paragraph:
		if len(a.Text) > 10000 {
			return "Jawaban terlalu panjang"
		}
		return validateText(it.Validation, a.Text)
	case MultipleChoice, Dropdown, Checkboxes:
		if it.Type != Checkboxes && len(a.Choices) != 1 {
			return "Pilih satu opsi"
		}
		valid := optionIDs(it.Options)
		for _, c := range a.Choices {
			if c == Other && it.HasOther && it.Type != Dropdown {
				if strings.TrimSpace(a.Other) == "" {
					return "Isi jawaban lainnya"
				}
				continue
			}
			if !valid[c] {
				return "Opsi tidak valid"
			}
		}
		if hasDup(a.Choices) {
			return "Opsi duplikat"
		}
		if it.Type == Checkboxes && it.Validation != nil && it.Validation.Kind == "count" {
			n := float64(len(a.Choices))
			if (it.Validation.Min != nil && n < *it.Validation.Min) || (it.Validation.Max != nil && n > *it.Validation.Max) {
				return msgOr(it.Validation, "Jumlah pilihan tidak sesuai")
			}
		}
	case LinearScale, Rating:
		if a.Number == nil || it.Scale == nil {
			return "Pilih nilai"
		}
		n := *a.Number
		lo := float64(it.Scale.Min)
		if it.Type == Rating {
			lo = 1
		}
		if n != math.Trunc(n) || n < lo || n > float64(it.Scale.Max) {
			return "Nilai di luar skala"
		}
	case MCGrid, CheckboxGrid:
		if it.Grid == nil {
			return "Grid tidak valid"
		}
		rows, cols := optionIDs(it.Grid.Rows), optionIDs(it.Grid.Columns)
		for r, cs := range a.Grid {
			if !rows[r] {
				return "Baris tidak valid"
			}
			if it.Type == MCGrid && len(cs) > 1 {
				return "Pilih satu kolom per baris"
			}
			for _, c := range cs {
				if !cols[c] {
					return "Kolom tidak valid"
				}
			}
		}
		if it.Required {
			for _, r := range it.Grid.Rows {
				if len(a.Grid[r.ID]) == 0 {
					return "Isi setiap baris"
				}
			}
		}
	case Date:
		if _, err := time.Parse("2006-01-02", a.Text); err != nil {
			return "Tanggal tidak valid"
		}
	case Time:
		if _, err := time.Parse("15:04", a.Text); err != nil {
			return "Waktu tidak valid"
		}
	case FileUpload:
		max := 1
		if it.File != nil {
			max = it.File.MaxFiles
		}
		if len(a.Files) > max {
			return fmt.Sprintf("Maksimal %d file", max)
		}
		if hasDup(a.Files) {
			return "File ganda"
		}
		// Keberadaan dan ukuran setiap file di storage diperiksa handler submit.
	}
	return ""
}

func hasDup(xs []string) bool {
	seen := map[string]bool{}
	for _, x := range xs {
		if seen[x] {
			return true
		}
		seen[x] = true
	}
	return false
}

func msgOr(v *Validation, def string) string {
	if v != nil && v.Message != "" {
		return v.Message
	}
	return def
}

func validateText(v *Validation, s string) string {
	if v == nil {
		return ""
	}
	switch v.Kind {
	case "number":
		var n float64
		if _, err := fmt.Sscan(strings.TrimSpace(s), &n); err != nil {
			return msgOr(v, "Harus berupa angka")
		}
		if (v.Integer && n != math.Trunc(n)) || (v.Min != nil && n < *v.Min) || (v.Max != nil && n > *v.Max) {
			return msgOr(v, "Angka di luar rentang")
		}
	case "length":
		n := float64(len([]rune(s)))
		if (v.Min != nil && n < *v.Min) || (v.Max != nil && n > *v.Max) {
			return msgOr(v, "Panjang teks tidak sesuai")
		}
	case "regex":
		re, err := regexp.Compile(v.Pattern)
		if err != nil || !re.MatchString(s) {
			return msgOr(v, "Format tidak sesuai")
		}
	case "email":
		if _, err := mail.ParseAddress(s); err != nil {
			return msgOr(v, "Email tidak valid")
		}
	case "url":
		u, err := url.ParseRequestURI(s)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
			return msgOr(v, "URL tidak valid")
		}
	}
	return ""
}

func isCorrect(it Item, a Answer) bool {
	q := it.Quiz
	if it.Type.IsChoice() {
		return slices.Equal(slices.Sorted(slices.Values(a.Choices)), slices.Sorted(slices.Values(q.Correct)))
	}
	for _, c := range q.Correct {
		if strings.EqualFold(strings.TrimSpace(a.Text), strings.TrimSpace(c)) {
			return true
		}
	}
	return false
}
