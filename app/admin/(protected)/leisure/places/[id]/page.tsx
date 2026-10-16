import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { LeisurePlaceEditor } from "@/components/admin/leisure/LeisurePlaceEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { getLeisureEditorState } from "@/lib/leisureAdmin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Объект «Чем заняться»" };

export default async function AdminLeisurePlacePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const { id } = await params;
  const state = getLeisureEditorState(id);
  if (!state) {
    notFound();
  }
  return <LeisurePlaceEditor key={state.place.id} state={state} />;
}
