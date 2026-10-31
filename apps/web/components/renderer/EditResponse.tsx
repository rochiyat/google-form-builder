"use client";

import { useEffect, useState } from "react";
import type { Answers } from "@formbuilder/form-schema";
import { api, type PublicForm } from "@/lib/api";
import { FormRenderer } from "./FormRenderer";

/** Memuat respons lama memakai token di fragmen URL (#t=…), lalu menampilkan form dalam mode edit. */
export function EditResponse({ slug, responseId, form }: { slug: string; responseId: string; form: PublicForm }) {
  const [state, setState] = useState<{ token: string; answers: Answers } | { error: string } | null>(null);

  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get("t") ?? "";
    if (!token) {
      setState({ error: "Link edit tidak lengkap. Buka kembali link dari halaman konfirmasi." });
      return;
    }
    api<{ answers: Answers }>(`/public/forms/${encodeURIComponent(slug)}/responses/${responseId}/load`, {
      method: "POST",
      body: JSON.stringify({ token }),
    })
      .then((r) => setState({ token, answers: r.answers }))
      .catch((e) => setState({ error: (e as Error).message }));
  }, [slug, responseId]);

  if (!state) {
    return <main className="min-h-screen" style={{ background: form.theme.background }} aria-busy="true" />;
  }
  if ("error" in state) {
    return (
      <main
        className="min-h-screen px-2 py-3 sm:px-4 sm:py-6"
        style={{ background: form.theme.background, ["--brand" as string]: form.theme.color }}
      >
        <div className="mx-auto max-w-[640px] overflow-hidden rounded-lg border border-[var(--line)] bg-white">
          <div className="h-2.5 bg-[var(--brand)]" />
          <div className="p-4 sm:p-6">
            <h1 className="text-[26px] leading-tight sm:text-[32px]">{form.title}</h1>
            <p className="mt-3 text-sm">{state.error}</p>
          </div>
        </div>
      </main>
    );
  }
  return <FormRenderer slug={slug} form={form} initialAnswers={state.answers} edit={{ responseId, token: state.token }} />;
}
