"use client";

import { CircleCheck, Plus, X } from "lucide-react";
import type { Item, ItemType, Quiz } from "@formbuilder/form-schema";

/** Tipe pertanyaan yang bisa diberi kunci jawaban (cermin isCorrect di validate.go). */
export const QUIZ_TYPES: ItemType[] = ["multiple_choice", "checkboxes", "dropdown", "short_answer", "paragraph"];

type Props = { item: Item; edit: (fn: (it: Item) => void) => void };

/** Panel "Kunci jawaban": jawaban benar dan poin, seperti mode kuis Google Forms. */
export function AnswerKey({ item, edit }: Props) {
  const quiz: Quiz = item.quiz ?? { points: 0, correct: [] };
  const set = (patch: Partial<Quiz>) =>
    edit((it) => {
      const next = { ...quiz, ...patch };
      // Tanpa poin dan tanpa jawaban benar = bukan pertanyaan kuis.
      if (next.points === 0 && next.correct.length === 0) delete it.quiz;
      else it.quiz = next;
    });
  const choice = item.type !== "short_answer" && item.type !== "paragraph";
  const multi = item.type === "checkboxes";
  // Abaikan ID opsi yang sudah dihapus.
  const correct = choice ? quiz.correct.filter((c) => item.options?.some((o) => o.id === c)) : quiz.correct;

  const toggle = (id: string) =>
    set({ correct: multi ? (correct.includes(id) ? correct.filter((c) => c !== id) : [...correct, id]) : correct[0] === id ? [] : [id] });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium">
          {item.type === "paragraph" ? "Poin pertanyaan" : multi ? "Pilih semua jawaban yang benar" : "Pilih jawaban yang benar"}
        </p>
        <label className="flex items-center gap-2 text-sm text-[var(--muted)]">
          <input
            type="number"
            min={0}
            max={1000}
            inputMode="numeric"
            className="field w-16 text-center text-[var(--text)]"
            value={quiz.points}
            aria-label="Poin"
            onChange={(e) => set({ points: Math.min(1000, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })}
          />
          poin
        </label>
      </div>

      {choice && (
        <ul className="space-y-1">
          {item.options?.map((o) => {
            const on = correct.includes(o.id);
            return (
              <li key={o.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(o.id)}
                  className={`flex min-h-11 w-full items-center gap-3 rounded px-3 text-left text-sm transition ${
                    on ? "bg-green-50 text-green-800" : "hover:bg-gray-50"
                  }`}
                >
                  <span className="min-w-0 flex-1 break-words">{o.label}</span>
                  {on && <CircleCheck size={20} className="shrink-0 text-green-700" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {item.type === "short_answer" && (
        <div className="space-y-2">
          {correct.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                className="field text-sm"
                value={c}
                placeholder="Jawaban yang benar"
                aria-label={`Jawaban benar ${i + 1}`}
                onChange={(e) => set({ correct: correct.map((x, j) => (j === i ? e.target.value : x)) })}
              />
              <button type="button" className="icon-btn h-9 w-9 shrink-0" aria-label="Hapus jawaban" onClick={() => set({ correct: correct.filter((_, j) => j !== i) })}>
                <X size={18} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-text px-2 text-[#1a73e8]" onClick={() => set({ correct: [...correct, ""] })}>
            <Plus size={18} /> Tambahkan jawaban yang benar
          </button>
          <p className="text-xs text-[var(--muted)]">Huruf besar/kecil diabaikan. Jawaban lain dianggap salah dan bisa dinilai ulang di tab Respons.</p>
        </div>
      )}

      {item.type === "paragraph" && (
        <p className="text-sm text-[var(--muted)]">Jawaban paragraf dinilai manual di tab Respons.</p>
      )}
    </div>
  );
}
