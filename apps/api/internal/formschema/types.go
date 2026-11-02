// Package formschema berisi tipe skema form dan validasinya di sisi server.
// Padanan TypeScript: packages/form-schema/src/index.ts. Jaga keduanya tetap sinkron.
package formschema

const (
	Submit = "submit"    // nilai khusus Section.Next / Option.GoTo
	Other  = "__other__" // ID pilihan untuk opsi "Other…"
)

type ItemType string

const (
	ShortAnswer    ItemType = "short_answer"
	Paragraph      ItemType = "paragraph"
	MultipleChoice ItemType = "multiple_choice"
	Checkboxes     ItemType = "checkboxes"
	Dropdown       ItemType = "dropdown"
	FileUpload     ItemType = "file_upload"
	LinearScale    ItemType = "linear_scale"
	Rating         ItemType = "rating"
	MCGrid         ItemType = "mc_grid"
	CheckboxGrid   ItemType = "checkbox_grid"
	Date           ItemType = "date"
	Time           ItemType = "time"
	TitleBlock     ItemType = "title"
	Image          ItemType = "image"
	Video          ItemType = "video"
)

var questionTypes = map[ItemType]bool{
	ShortAnswer: true, Paragraph: true, MultipleChoice: true, Checkboxes: true,
	Dropdown: true, FileUpload: true, LinearScale: true, Rating: true,
	MCGrid: true, CheckboxGrid: true, Date: true, Time: true,
}

var displayTypes = map[ItemType]bool{TitleBlock: true, Image: true, Video: true}

func (t ItemType) IsQuestion() bool { return questionTypes[t] }
func (t ItemType) IsChoice() bool {
	return t == MultipleChoice || t == Checkboxes || t == Dropdown
}

type Form struct {
	Sections []Section `json:"sections"`
}

type Section struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description,omitempty"`
	Next        string `json:"next,omitempty"`
	Items       []Item `json:"items"`
}

type Option struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	GoTo  string `json:"goTo,omitempty"`
}

type Scale struct {
	Min      int    `json:"min"`
	Max      int    `json:"max"`
	MinLabel string `json:"minLabel,omitempty"`
	MaxLabel string `json:"maxLabel,omitempty"`
}

type Grid struct {
	Rows    []Option `json:"rows"`
	Columns []Option `json:"columns"`
}

type Validation struct {
	Kind    string   `json:"kind"` // number | length | regex | email | url | count
	Min     *float64 `json:"min,omitempty"`
	Max     *float64 `json:"max,omitempty"`
	Integer bool     `json:"integer,omitempty"`
	Pattern string   `json:"pattern,omitempty"`
	Message string   `json:"message,omitempty"`
}

type Quiz struct {
	Points            int      `json:"points"`
	Correct           []string `json:"correct"`
	FeedbackCorrect   string   `json:"feedbackCorrect,omitempty"`
	FeedbackIncorrect string   `json:"feedbackIncorrect,omitempty"`
}

type FileRules struct {
	MaxFiles  int      `json:"maxFiles"`
	MaxSizeMb int      `json:"maxSizeMb"`
	Accept    []string `json:"accept,omitempty"`
}

type Item struct {
	ID          string      `json:"id"`
	Type        ItemType    `json:"type"`
	Title       string      `json:"title"`
	Description string      `json:"description,omitempty"`
	Required    bool        `json:"required,omitempty"`
	Options     []Option    `json:"options,omitempty"`
	HasOther    bool        `json:"hasOther,omitempty"`
	Shuffle     bool        `json:"shuffle,omitempty"`
	Validation  *Validation `json:"validation,omitempty"`
	Scale       *Scale      `json:"scale,omitempty"`
	Grid        *Grid       `json:"grid,omitempty"`
	Quiz        *Quiz       `json:"quiz,omitempty"`
	MediaURL    string      `json:"mediaUrl,omitempty"`
	File        *FileRules  `json:"file,omitempty"`
}

type Settings struct {
	AcceptingResponses   bool   `json:"acceptingResponses"`
	CollectEmail         bool   `json:"collectEmail"`
	LimitOneResponse     bool   `json:"limitOneResponse"`
	AllowEditAfterSubmit bool   `json:"allowEditAfterSubmit"`
	ShowProgress         bool   `json:"showProgress"`
	ShuffleQuestions     bool   `json:"shuffleQuestions"`
	IsQuiz               bool   `json:"isQuiz"`
	ConfirmationMessage  string `json:"confirmationMessage"`
	NotifyOnResponse     bool   `json:"notifyOnResponse"` // email ringkasan respons baru ke pemilik
	// ReleaseScore: "" / "immediate" = skor tampil setelah submit; "manual" = dirilis pemilik setelah ditinjau.
	ReleaseScore string `json:"releaseScore,omitempty"`
	// Language: bahasa halaman responden ("" / "id" = Indonesia, "en" = English).
	Language string `json:"language,omitempty"`
}

// Answer adalah jawaban satu pertanyaan. Hanya field yang relevan dengan tipe yang diisi.
type Answer struct {
	Text    string              `json:"text,omitempty"`
	Number  *float64            `json:"number,omitempty"`
	Choices []string            `json:"choices,omitempty"`
	Other   string              `json:"other,omitempty"`
	Grid    map[string][]string `json:"grid,omitempty"`
	Files   []string            `json:"files,omitempty"`
}

type Answers map[string]Answer

// FieldErrors memetakan ID pertanyaan (atau "_form") ke pesan error.
type FieldErrors map[string]string

func (e FieldErrors) Error() string { return "validation failed" }
