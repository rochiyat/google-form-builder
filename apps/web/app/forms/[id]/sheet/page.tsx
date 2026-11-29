import { ResponseSheet } from "@/components/editor/ResponseSheet";

export default async function SheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ResponseSheet id={id} />;
}
