package jobs

import (
	"context"
	"io"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

const sheet = "Respons"

// BuildXLSX menulis semua respons form ke w. Kolom mengikuti draft terbaru (seperti tab Respons);
// label opsi diambil dari versi yang diisi responden agar tetap benar setelah opsi diubah.
func BuildXLSX(ctx context.Context, st *store.Store, formID string, w io.Writer) (int, error) {
	src, err := st.LoadExportSource(ctx, formID)
	if err != nil {
		return 0, err
	}
	var questions []formschema.Item
	for _, s := range src.Schema.Sections {
		for _, it := range s.Items {
			if it.Type.IsQuestion() {
				questions = append(questions, it)
			}
		}
	}

	f := excelize.NewFile()
	defer f.Close()
	if err := f.SetSheetName("Sheet1", sheet); err != nil {
		return 0, err
	}
	sw, err := f.NewStreamWriter(sheet)
	if err != nil {
		return 0, err
	}
	bold, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"EDE7F6"}}})
	dateFmt := "yyyy-mm-dd hh:mm"
	stamp, _ := f.NewStyle(&excelize.Style{CustomNumFmt: &dateFmt})

	head := []any{excelize.Cell{StyleID: bold, Value: "Waktu"}}
	if src.HasEmail {
		head = append(head, excelize.Cell{StyleID: bold, Value: "Email"})
	}
	if src.IsQuiz {
		head = append(head, excelize.Cell{StyleID: bold, Value: "Skor"})
	}
	for _, q := range questions {
		head = append(head, excelize.Cell{StyleID: bold, Value: q.Title})
	}
	_ = sw.SetColWidth(1, 1, 18)
	_ = sw.SetColWidth(2, len(head), 28)
	if err := sw.SetRow("A1", head, excelize.RowOpts{Height: 20}); err != nil {
		return 0, err
	}

	n := 0
	err = st.EachResponse(ctx, formID, func(r store.ExportRow) error {
		version, ok := src.Versions[r.VersionID]
		if !ok {
			version = src.Schema
		}
		row := []any{excelize.Cell{StyleID: stamp, Value: r.SubmittedAt.In(time.Local)}}
		if src.HasEmail {
			row = append(row, deref(r.Email))
		}
		if src.IsQuiz {
			score := ""
			if r.Score != nil && r.MaxScore != nil {
				score = strconv.Itoa(*r.Score) + " / " + strconv.Itoa(*r.MaxScore)
			}
			row = append(row, score)
		}
		for _, q := range questions {
			a, ok := r.Answers[q.ID]
			if !ok {
				row = append(row, nil)
				continue
			}
			item := q
			if v := findItem(version, q.ID); v != nil {
				item = *v
			}
			row = append(row, cellValue(item, a))
		}
		n++
		cell, _ := excelize.CoordinatesToCellName(1, n+1)
		return sw.SetRow(cell, row)
	})
	if err != nil {
		return 0, err
	}
	if err := sw.Flush(); err != nil {
		return 0, err
	}
	_, err = f.WriteTo(w)
	return n, err
}

func cellValue(it formschema.Item, a formschema.Answer) any {
	switch {
	case a.Number != nil:
		return *a.Number
	case len(a.Choices) > 0:
		out := make([]string, 0, len(a.Choices))
		for _, c := range a.Choices {
			if c == formschema.Other {
				out = append(out, a.Other)
			} else {
				out = append(out, label(it.Options, c))
			}
		}
		return strings.Join(out, ", ")
	case len(a.Grid) > 0 && it.Grid != nil:
		var parts []string
		for _, r := range it.Grid.Rows {
			if cols, ok := a.Grid[r.ID]; ok {
				names := make([]string, len(cols))
				for i, c := range cols {
					names[i] = label(it.Grid.Columns, c)
				}
				parts = append(parts, r.Label+": "+strings.Join(names, "/"))
			}
		}
		return strings.Join(parts, "; ")
	case len(a.Files) > 0:
		names := make([]string, len(a.Files))
		for i, k := range a.Files {
			names[i] = path.Base(k)
		}
		sort.Strings(names)
		return strings.Join(names, ", ")
	}
	return a.Text
}

func label(opts []formschema.Option, id string) string {
	for _, o := range opts {
		if o.ID == id {
			return o.Label
		}
	}
	return id
}

func findItem(f formschema.Form, id string) *formschema.Item {
	for si := range f.Sections {
		for ii := range f.Sections[si].Items {
			if f.Sections[si].Items[ii].ID == id {
				return &f.Sections[si].Items[ii]
			}
		}
	}
	return nil
}

func deref(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}
