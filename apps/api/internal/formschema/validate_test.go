package formschema

import "testing"

func f64(v float64) *float64 { return &v }

// Form uji: s1 bertanya status; mahasiswa -> s2, karyawan -> s3, lalu submit.
func sampleForm() Form {
	return Form{Sections: []Section{
		{ID: "s1", Title: "Data diri", Items: []Item{
			{ID: "q1", Type: MultipleChoice, Title: "Status", Required: true, Options: []Option{
				{ID: "o1", Label: "Mahasiswa", GoTo: "s2"},
				{ID: "o2", Label: "Karyawan", GoTo: "s3"},
			}},
			{ID: "q_email", Type: ShortAnswer, Title: "Email", Validation: &Validation{Kind: "email"}},
		}},
		{ID: "s2", Title: "Kampus", Next: Submit, Items: []Item{
			{ID: "q2", Type: ShortAnswer, Title: "Nama kampus", Required: true},
		}},
		{ID: "s3", Title: "Kantor", Items: []Item{
			{ID: "q3", Type: LinearScale, Title: "Kepuasan", Required: true, Scale: &Scale{Min: 1, Max: 5}},
			{ID: "q4", Type: Checkboxes, Title: "Tools", Options: []Option{{ID: "a", Label: "A"}, {ID: "b", Label: "B"}},
				Validation: &Validation{Kind: "count", Max: f64(1)}},
		}},
	}}
}

func TestValidateForm(t *testing.T) {
	if errs := ValidateForm(sampleForm()); errs != nil {
		t.Fatalf("form valid dianggap invalid: %v", errs)
	}
	bad := sampleForm()
	bad.Sections[0].Items[0].Options[0].GoTo = "tidak_ada"
	bad.Sections[1].Items = append(bad.Sections[1].Items, Item{ID: "q1", Type: Paragraph})
	errs := ValidateForm(bad)
	if errs["q1"] == "" {
		t.Fatalf("harus menangkap goTo invalid / ID duplikat, dapat %v", errs)
	}
}

func TestBranchingSkipsUnvisitedRequired(t *testing.T) {
	f := sampleForm()
	// Mahasiswa: s1 -> s2 -> submit. q3 (wajib di s3) tidak boleh dituntut.
	res, errs := ValidateSubmission(f, Answers{
		"q1": {Choices: []string{"o1"}},
		"q2": {Text: "UI"},
		"q3": {Number: f64(4)}, // dari section yang tidak dilalui -> dibuang
	})
	if errs != nil {
		t.Fatalf("unexpected errors: %v", errs)
	}
	if _, ok := res.Answers["q3"]; ok {
		t.Fatal("jawaban dari section yang dilewati harus dibuang")
	}
	if got := VisitedSections(f, Answers{"q1": {Choices: []string{"o2"}}}); len(got) != 2 || got[1] != 2 {
		t.Fatalf("jalur karyawan salah: %v", got)
	}
}

func TestAnswerValidation(t *testing.T) {
	f := sampleForm()
	_, errs := ValidateSubmission(f, Answers{
		"q1":      {Choices: []string{"o2"}},
		"q_email": {Text: "bukan-email"},
		"q3":      {Number: f64(9)},
		"q4":      {Choices: []string{"a", "b"}},
	})
	for _, id := range []string{"q_email", "q3", "q4"} {
		if errs[id] == "" {
			t.Errorf("%s seharusnya error, errs=%v", id, errs)
		}
	}
	_, errs = ValidateSubmission(f, Answers{"q1": {Choices: []string{"zzz"}}})
	if errs["q1"] == "" {
		t.Error("opsi tidak dikenal harus ditolak")
	}
}

func TestQuizScore(t *testing.T) {
	f := sampleForm()
	f.Sections[0].Items[0].Quiz = &Quiz{Points: 2, Correct: []string{"o1"}}
	res, errs := ValidateSubmission(f, Answers{"q1": {Choices: []string{"o1"}}, "q2": {Text: "ITB"}})
	if errs != nil || res.Score != 2 || res.MaxScore != 2 {
		t.Fatalf("score=%d/%d errs=%v", res.Score, res.MaxScore, errs)
	}
}

// Pertanyaan kuis yang tidak dijawab tetap masuk nilai maksimum; poin dicatat per pertanyaan.
func TestQuizUnansweredCountsInMax(t *testing.T) {
	f := sampleForm()
	f.Sections[0].Items[0].Quiz = &Quiz{Points: 2, Correct: []string{"o2"}}
	f.Sections[0].Items[1].Quiz = &Quiz{Points: 4, Correct: []string{"a@b.c"}} // tidak dijawab
	f.Sections[1].Items[0].Quiz = &Quiz{Points: 3}                             // tanpa kunci: dinilai manual
	res, errs := ValidateSubmission(f, Answers{"q1": {Choices: []string{"o1"}}, "q2": {Text: "ITB"}})
	if errs != nil || res.Score != 0 || res.MaxScore != 9 {
		t.Fatalf("score=%d/%d errs=%v", res.Score, res.MaxScore, errs)
	}
	if p, ok := res.Points["q2"]; !ok || p != 0 || res.Points["q1"] != 0 {
		t.Fatalf("points=%v", res.Points)
	}
}

func TestLoopGuard(t *testing.T) {
	f := Form{Sections: []Section{{ID: "a", Next: "b"}, {ID: "b", Next: "a"}}}
	if got := VisitedSections(f, nil); len(got) != 2 {
		t.Fatalf("loop harus berhenti, dapat %v", got)
	}
}
