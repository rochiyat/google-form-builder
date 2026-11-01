import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { applyDoc, initDoc, readDoc, share, type FormDoc } from "@formbuilder/form-collab";

const item = (id: string, title: string) => ({ id, type: "short_answer", title, required: false }) as FormDoc["schema"]["sections"][0]["items"][0];

const base = (): FormDoc => ({
  title: "Survei",
  description: "",
  settings: {
    acceptingResponses: true,
    collectEmail: false,
    limitOneResponse: false,
    allowEditAfterSubmit: false,
    showProgress: false,
    shuffleQuestions: false,
    isQuiz: false,
    confirmationMessage: "",
  },
  theme: { color: "#673ab7", background: "#f0ebf8", font: "sans" },
  schema: { sections: [{ id: "s1", title: "", items: [item("a", "A"), item("b", "B"), item("c", "C")] }] },
});

function sync(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

test("init lalu read menghasilkan snapshot yang sama", () => {
  const doc = new Y.Doc();
  initDoc(doc, base());
  assert.deepEqual(readDoc(doc), base());
});

test("applyDoc menyamakan dokumen dengan snapshot baru, termasuk pindah dan hapus", () => {
  const doc = new Y.Doc();
  const prev = base();
  initDoc(doc, prev);
  const next: FormDoc = {
    ...prev,
    title: "Survei baru",
    theme: { ...prev.theme, headerImageUrl: "/x.png" },
    schema: {
      sections: [
        { id: "s1", title: "Satu", items: [item("c", "C"), item("a", "A2")] },
        { id: "s2", title: "", items: [item("d", "D")] },
      ],
    },
  };
  applyDoc(doc, prev, next);
  assert.deepEqual(readDoc(doc), next);

  // Hapus field opsional.
  const after: FormDoc = { ...next, theme: { ...next.theme, headerImageUrl: undefined } };
  applyDoc(doc, next, after);
  assert.equal("headerImageUrl" in readDoc(doc).theme, false);
});

test("memindahkan satu kartu hanya membuat ulang kartu itu", () => {
  const doc = new Y.Doc();
  const prev = base();
  initDoc(doc, prev);
  const items = (doc.getMap("form").get("sections") as Y.Array<Y.Map<unknown>>).get(0).get("items") as Y.Array<Y.Map<unknown>>;
  const [ma, mb, mc] = items.toArray();
  applyDoc(doc, prev, { ...prev, schema: { sections: [{ ...prev.schema.sections[0], items: [item("b", "B"), item("c", "C"), item("a", "A")] }] } });
  const now = items.toArray();
  assert.equal(now[0], mb);
  assert.equal(now[1], mc);
  assert.notEqual(now[2], ma);
});

test("dua editor mengubah pertanyaan berbeda secara bersamaan: keduanya tersimpan", () => {
  const a = new Y.Doc();
  initDoc(a, base());
  const b = new Y.Doc();
  sync(a, b);

  const sa = readDoc(a);
  applyDoc(a, sa, { ...sa, schema: { sections: [{ ...sa.schema.sections[0], items: [item("a", "A dari Ani"), item("b", "B"), item("c", "C")] }] } });
  const sb = readDoc(b);
  applyDoc(b, sb, {
    ...sb,
    settings: { ...sb.settings, isQuiz: true },
    schema: { sections: [{ ...sb.schema.sections[0], items: [item("a", "A"), item("b", "B"), item("c", "C dari Budi"), item("e", "E")] }] },
  });
  sync(a, b);

  const ra = readDoc(a);
  assert.deepEqual(ra, readDoc(b));
  assert.deepEqual(
    ra.schema.sections[0].items.map((i) => i.title),
    ["A dari Ani", "B", "C dari Budi", "E"],
  );
  assert.equal(ra.settings.isQuiz, true);
});

test("share mempertahankan referensi bagian yang tidak berubah", () => {
  const prev = base();
  const next = structuredClone(prev);
  next.schema.sections[0].items[1].title = "B2";
  const out = share(prev, next);
  assert.equal(out.settings, prev.settings);
  assert.equal(out.schema.sections[0].items[0], prev.schema.sections[0].items[0]);
  assert.notEqual(out.schema.sections[0].items[1], prev.schema.sections[0].items[1]);
  assert.equal(share(prev, structuredClone(prev)), prev);
});
