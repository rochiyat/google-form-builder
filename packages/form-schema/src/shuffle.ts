// Acak urutan pertanyaan dan opsi untuk satu responden (tampilan saja; jawaban tetap memakai ID,
// jadi server tidak perlu tahu urutannya).

import type { FormSchema, FormSettings, Item } from "./index";

/** PRNG kecil (mulberry32): seed yang sama selalu menghasilkan urutan yang sama, server maupun browser. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(list: T[], rand: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const isDisplay = (it: Item) => it.type === "title" || it.type === "image" || it.type === "video";

/**
 * Mengacak urutan sesuai setelan:
 * - `settings.shuffleQuestions`: pertanyaan diacak di dalam section masing-masing. Blok judul,
 *   gambar, dan video tetap di posisinya, karena biasanya menjadi pengantar pertanyaan di bawahnya.
 *   Urutan section tidak berubah, jadi percabangan tetap berlaku.
 * - `item.shuffle`: opsi pilihan ganda, kotak centang, dan drop-down diacak. "Lainnya" tetap di akhir.
 * Skema asli tidak diubah.
 */
export function shuffleForm(schema: FormSchema, settings: Pick<FormSettings, "shuffleQuestions">, seed: number): FormSchema {
  const rand = random(seed);
  return {
    ...schema,
    sections: schema.sections.map((section) => {
      let items = section.items.map((it) =>
        it.shuffle && it.options && it.options.length > 1 ? { ...it, options: shuffled(it.options, rand) } : it,
      );
      if (settings.shuffleQuestions) {
        const questions = shuffled(items.filter((it) => !isDisplay(it)), rand);
        let next = 0;
        items = items.map((it) => (isDisplay(it) ? it : questions[next++]));
      }
      return { ...section, items };
    }),
  };
}

/** Seed acak 32-bit untuk satu kunjungan halaman. */
export const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
