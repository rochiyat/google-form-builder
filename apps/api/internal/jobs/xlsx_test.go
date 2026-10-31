package jobs

import (
	"testing"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
)

func TestCellValue(t *testing.T) {
	n := 4.0
	item := formschema.Item{
		Options: []formschema.Option{{ID: "a", Label: "Apel"}, {ID: "b", Label: "Jeruk"}},
		Grid: &formschema.Grid{
			Rows:    []formschema.Option{{ID: "r1", Label: "Senin"}, {ID: "r2", Label: "Selasa"}},
			Columns: []formschema.Option{{ID: "c1", Label: "Pagi"}, {ID: "c2", Label: "Sore"}},
		},
	}
	cases := []struct {
		name string
		a    formschema.Answer
		want any
	}{
		{"teks", formschema.Answer{Text: "halo"}, "halo"},
		{"angka tetap angka", formschema.Answer{Number: &n}, 4.0},
		{"label opsi + lainnya", formschema.Answer{Choices: []string{"b", formschema.Other}, Other: "Mangga"}, "Jeruk, Mangga"},
		{"opsi yang sudah dihapus pakai ID", formschema.Answer{Choices: []string{"x"}}, "x"},
		{"grid urut baris", formschema.Answer{Grid: map[string][]string{"r2": {"c2"}, "r1": {"c1", "c2"}}}, "Senin: Pagi/Sore; Selasa: Sore"},
		{"nama file", formschema.Answer{Files: []string{"responses/f/k2/b.pdf", "responses/f/k1/a.png"}}, "a.png, b.pdf"},
	}
	for _, tc := range cases {
		if got := cellValue(item, tc.a); got != tc.want {
			t.Errorf("%s: dapat %#v, ingin %#v", tc.name, got, tc.want)
		}
	}
}
