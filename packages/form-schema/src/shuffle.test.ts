import assert from "node:assert/strict";
import { test } from "node:test";
import { shuffleForm } from "./shuffle";
import type { FormSchema, Item } from "./index";

const q = (id: string, extra: Partial<Item> = {}): Item => ({ id, type: "short_answer", title: id, ...extra });
const ids = (items: Item[]) => items.map((i) => i.id);

const form: FormSchema = {
  sections: [
    {
      id: "s1",
      title: "Satu",
      items: [
        { id: "intro", type: "title", title: "Pengantar" },
        ...["a", "b", "c", "d", "e", "f"].map((id) => q(id)),
        { id: "img", type: "image", title: "", mediaUrl: "x" },
        q("g"),
        q("mc", {
          type: "multiple_choice",
          shuffle: true,
          hasOther: true,
          options: ["o1", "o2", "o3", "o4", "o5", "o6"].map((id) => ({ id, label: id })),
        }),
      ],
    },
    { id: "s2", title: "Dua", items: [q("x"), q("y"), q("z")] },
  ],
};

test("seed yang sama menghasilkan urutan yang sama", () => {
  const a = shuffleForm(form, { shuffleQuestions: true }, 42);
  const b = shuffleForm(form, { shuffleQuestions: true }, 42);
  assert.deepEqual(a, b);
});

test("pertanyaan diacak di dalam section; blok tampilan tetap di tempatnya", () => {
  const before = ids(form.sections[0].items);
  let changed = false;
  for (let seed = 1; seed <= 20; seed++) {
    const out = shuffleForm(form, { shuffleQuestions: true }, seed);
    const items = ids(out.sections[0].items);
    assert.equal(items[0], "intro");
    assert.equal(items[7], "img");
    assert.deepEqual([...items].sort(), [...before].sort());
    assert.deepEqual([...ids(out.sections[1].items)].sort(), ["x", "y", "z"]);
    assert.deepEqual(out.sections.map((s) => s.id), ["s1", "s2"]);
    if (items.join() !== before.join()) changed = true;
  }
  assert.ok(changed, "urutan seharusnya berubah untuk sebagian seed");
});

test("tanpa setelan acak pertanyaan, urutan pertanyaan tetap; opsi tetap diacak bila item.shuffle", () => {
  const out = shuffleForm(form, { shuffleQuestions: false }, 7);
  assert.deepEqual(ids(out.sections[0].items), ids(form.sections[0].items));
  const mc = out.sections[0].items.find((i) => i.id === "mc")!;
  assert.deepEqual(mc.options!.map((o) => o.id).sort(), ["o1", "o2", "o3", "o4", "o5", "o6"]);
  assert.equal(mc.hasOther, true);
  let changed = false;
  for (let seed = 1; seed <= 20 && !changed; seed++) {
    const opts = shuffleForm(form, { shuffleQuestions: false }, seed).sections[0].items.find((i) => i.id === "mc")!.options!;
    changed = opts.map((o) => o.id).join() !== "o1,o2,o3,o4,o5,o6";
  }
  assert.ok(changed);
});

test("skema asli tidak diubah", () => {
  const copy = structuredClone(form);
  shuffleForm(form, { shuffleQuestions: true }, 3);
  assert.deepEqual(form, copy);
});
