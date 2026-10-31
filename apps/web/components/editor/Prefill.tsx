"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { prefillParams, type Answers } from "@formbuilder/form-schema";
import { api, type EditableForm, type PublicForm } from "@/lib/api";
import { Dialog } from "@/components/ui/Dialog";
import { FormRenderer } from "@/components/renderer/FormRenderer";

/** Pemilik mengisi jawaban contoh pada versi terbit, lalu mendapat link yang mengisinya otomatis. */
export function Prefill({ id }: { id: string }) {
  const [form, setForm] = useState<{ slug: string; data: PublicForm } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api<EditableForm>(`/forms/${id}`)
      .then(async (f) => {
        if (f.status !== "published") throw new Error("Publikasikan formulir terlebih dahulu untuk membuat link isian otomatis.");
        setForm({ slug: f.slug, data: await api<PublicForm>(`/public/forms/${encodeURIComponent(f.slug)}`) });
      })
      .catch((e) => setError((e as Error).message));
  }, [id]);

  function done(answers: Answers) {
    if (!form) return;
    const q = prefillParams(form.data.schema, answers).toString();
    setCopied(false);
    setLink(`${location.origin}/f/${encodeURIComponent(form.slug)}${q ? `?${q}` : ""}`);
  }

  function copy() {
    navigator.clipboard
      ?.writeText(link ?? "")
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  }

  return (
    <>
      <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-[var(--line)] bg-white px-2 py-2 sm:px-4">
        <Link href={`/forms/${id}/edit`} className="icon-btn shrink-0" aria-label="Kembali ke editor">
          <ArrowLeft size={20} />
        </Link>
        <p className="text-sm">
          <span className="font-medium">Link isian otomatis.</span>{" "}
          <span className="text-[var(--muted)]">Isi jawaban yang ingin diisikan, lalu klik &quot;Dapatkan link&quot;.</span>
        </p>
      </div>
      {error && <p className="m-4 rounded-md bg-amber-100 px-4 py-3 text-sm text-amber-900">{error}</p>}
      {form && <FormRenderer slug={form.slug} form={form.data} onPrefill={done} />}
      <Dialog
        open={!!link}
        title="Link isian otomatis"
        onClose={() => setLink(null)}
        actions={
          <>
            <button className="btn btn-text" onClick={() => setLink(null)}>
              Tutup
            </button>
            <button className="btn btn-primary" onClick={copy}>
              {copied ? "Disalin" : "Salin link"}
            </button>
          </>
        }
      >
        <p className="mb-3 text-sm text-[var(--muted)]">
          Responden yang membuka link ini melihat jawaban yang sudah terisi dan tetap bisa mengubahnya.
        </p>
        <textarea
          readOnly
          rows={4}
          className="field resize-none break-all text-sm"
          value={link ?? ""}
          onFocus={(e) => e.target.select()}
          aria-label="Link isian otomatis"
        />
      </Dialog>
    </>
  );
}
