import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { answersFromParams, newSeed } from "@formbuilder/form-schema";
import { api, ApiError, type PublicForm } from "@/lib/api";
import { FormRenderer } from "@/components/renderer/FormRenderer";

async function load(slug: string): Promise<PublicForm> {
  try {
    return await api<PublicForm>(`/public/forms/${encodeURIComponent(slug)}`, {
      next: { revalidate: 30 },
    } as RequestInit);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
}

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const form = await load((await params).slug);
  return { title: form.title, description: form.description };
}

export default async function PublicFormPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const form = await load(slug);
  // Link isian otomatis: ?p.<idPertanyaan>=<nilai>
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) query.append(k, x);
  }
  // Seed dibuat per kunjungan di server, jadi urutan acak sama saat hydration dan tidak "meloncat".
  return (
    <FormRenderer slug={slug} form={form} initialAnswers={answersFromParams(form.schema, query)} seed={newSeed()} />
  );
}
