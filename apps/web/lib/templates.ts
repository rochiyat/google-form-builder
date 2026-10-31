import {
  defaultSettings,
  defaultTheme,
  emptyForm,
  newId,
  type FormSchema,
  type FormSettings,
  type FormTheme,
  type Item,
  type ItemType,
} from "@formbuilder/form-schema";
import { tint } from "@/components/editor/ThemeMenu";

export interface Template {
  id: string;
  name: string;
  build: () => { title: string; description: string; schema: FormSchema; settings: FormSettings; theme: FormTheme };
}

const opts = (...labels: string[]) => labels.map((label) => ({ id: newId(), label }));
const q = (type: ItemType, title: string, extra: Partial<Item> = {}): Item => ({ id: newId(), type, title, required: false, ...extra });
const theme = (color: string): FormTheme => ({ ...defaultTheme(), color, background: tint(color, 0.9) });
const one = (...items: Item[]): FormSchema => ({ sections: [{ id: newId(), title: "", items }] });

export const TEMPLATES: Template[] = [
  {
    id: "blank",
    name: "Formulir kosong",
    build: () => ({ title: "Formulir tanpa judul", description: "", schema: emptyForm(), settings: defaultSettings(), theme: defaultTheme() }),
  },
  {
    id: "contact",
    name: "Informasi kontak",
    build: () => ({
      title: "Informasi kontak",
      description: "",
      theme: theme("#4285f4"),
      settings: defaultSettings(),
      schema: one(
        q("short_answer", "Nama", { required: true }),
        q("short_answer", "Email", { required: true, validation: { kind: "email" } }),
        q("paragraph", "Alamat", { required: true }),
        q("short_answer", "Nomor telepon"),
        q("paragraph", "Komentar"),
      ),
    }),
  },
  {
    id: "rsvp",
    name: "Konfirmasi kehadiran",
    build: () => {
      const yes = { id: newId(), label: "Ya, saya akan hadir" };
      return {
        title: "Konfirmasi kehadiran acara",
        description: "Tanggal acara: \nLokasi: \nHubungi kami di ",
        theme: theme("#009688"),
        settings: defaultSettings(),
        schema: one(
          q("multiple_choice", "Apakah Anda bisa hadir?", { required: true, options: [yes, { id: newId(), label: "Maaf, saya tidak bisa hadir" }] }),
          q("short_answer", "Nama", { required: true }),
          q("short_answer", "Berapa orang yang ikut bersama Anda?", { validation: { kind: "number", min: 0, integer: true } }),
          q("paragraph", "Catatan untuk penyelenggara"),
        ),
      };
    },
  },
  {
    id: "feedback",
    name: "Umpan balik acara",
    build: () => ({
      title: "Umpan balik acara",
      description: "Terima kasih telah hadir. Kami ingin mendengar pendapat Anda.",
      theme: theme("#ff9800"),
      settings: defaultSettings(),
      schema: one(
        q("rating", "Secara keseluruhan, seberapa puas Anda dengan acara ini?", { required: true, scale: { min: 1, max: 5 } }),
        q("mc_grid", "Bagaimana penilaian Anda terhadap…", {
          grid: { rows: opts("Materi", "Pembicara", "Tempat", "Konsumsi"), columns: opts("Buruk", "Cukup", "Baik", "Sangat baik") },
        }),
        q("checkboxes", "Apa yang paling Anda sukai?", { options: opts("Materi", "Diskusi", "Networking", "Lokasi"), hasOther: true }),
        q("paragraph", "Saran untuk acara berikutnya"),
      ),
    }),
  },
  {
    id: "registration",
    name: "Pendaftaran",
    build: () => ({
      title: "Formulir pendaftaran",
      description: "",
      theme: theme("#673ab7"),
      settings: { ...defaultSettings(), collectEmail: true },
      schema: one(
        q("short_answer", "Nama lengkap", { required: true }),
        q("date", "Tanggal lahir", { required: true }),
        q("short_answer", "Nomor WhatsApp", { required: true, validation: { kind: "regex", pattern: "^(\\+62|0)8[0-9]{8,12}$", message: "Masukkan nomor WhatsApp yang valid" } }),
        q("dropdown", "Kelas yang dipilih", { required: true, options: opts("Pagi", "Siang", "Sore") }),
        q("file_upload", "Unggah kartu identitas", { file: { maxFiles: 1, maxSizeMb: 10, accept: ["image/*", ".pdf"] } }),
      ),
    }),
  },
  {
    id: "quiz",
    name: "Kuis",
    build: () => {
      const a = opts("Mars", "Jupiter", "Bumi");
      const b = opts("3", "4", "5");
      return {
        title: "Kuis tanpa judul",
        description: "",
        theme: theme("#db4437"),
        settings: { ...defaultSettings(), isQuiz: true, collectEmail: true },
        schema: one(
          q("multiple_choice", "Planet terbesar di tata surya adalah…", { required: true, options: a, quiz: { points: 1, correct: [a[1].id] } }),
          q("multiple_choice", "2 + 2 = ?", { required: true, options: b, quiz: { points: 1, correct: [b[1].id] } }),
          q("paragraph", "Jelaskan jawaban Anda dengan singkat", { quiz: { points: 2, correct: [] } }),
        ),
      };
    },
  },
];
