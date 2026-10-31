import { Prefill } from "@/components/editor/Prefill";

export const metadata = { title: "Link isian otomatis" };

export default async function PrefillPage({ params }: { params: Promise<{ id: string }> }) {
  return <Prefill id={(await params).id} />;
}
