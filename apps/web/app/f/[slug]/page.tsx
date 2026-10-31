import { notFound } from "next/navigation";
import type { Metadata } from "next";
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

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const form = await load((await params).slug);
  return { title: form.title, description: form.description };
}

export default async function PublicFormPage({ params }: Props) {
  const { slug } = await params;
  const form = await load(slug);
  return <FormRenderer slug={slug} form={form} />;
}
