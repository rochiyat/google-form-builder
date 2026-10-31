import { notFound } from "next/navigation";
import { api, ApiError, type PublicForm } from "@/lib/api";
import { EditResponse } from "@/components/renderer/EditResponse";

type Props = { params: Promise<{ slug: string; response: string }> };

export const metadata = { title: "Edit respons", robots: { index: false } };

export default async function EditResponsePage({ params }: Props) {
  const { slug, response } = await params;
  let form: PublicForm;
  try {
    form = await api<PublicForm>(`/public/forms/${encodeURIComponent(slug)}`, { cache: "no-store" });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  return <EditResponse slug={slug} responseId={response} form={form} />;
}
