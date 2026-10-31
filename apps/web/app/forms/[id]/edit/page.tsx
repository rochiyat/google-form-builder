import { Suspense } from "react";
import { Editor } from "@/components/editor/Editor";

export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Editor membaca ?tab= lewat useSearchParams, yang butuh batas Suspense.
  return (
    <Suspense>
      <Editor id={id} />
    </Suspense>
  );
}
