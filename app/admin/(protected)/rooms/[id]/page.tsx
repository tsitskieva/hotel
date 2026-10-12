import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { RoomCategoryEditor } from "@/components/admin/rooms/RoomCategoryEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { listAmenityCatalog } from "@/lib/db/amenities";
import { getRoomCategoryForAdmin, listRoomCategoriesForAdmin } from "@/lib/db/rooms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Категория номера" };

export default async function AdminRoomCategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const { id } = await params;
  const category = getRoomCategoryForAdmin(id);
  if (!category) {
    notFound();
  }

  // Фото (C7), удобства (этап 7) и «Главное в номере» (этап 8) — из базы, в самой категории
  const amenityCatalog = listAmenityCatalog().map(({ id: amenityId, name, group }) => ({ id: amenityId, name, group }));
  const groupSuggestions = [
    ...new Set(listRoomCategoriesForAdmin().flatMap((c) => (c.fields.catalogGroup ? [c.fields.catalogGroup] : []))),
  ];

  return (
    <RoomCategoryEditor
      key={category.id}
      category={category}
      groupSuggestions={groupSuggestions}
      amenityCatalog={amenityCatalog}
    />
  );
}
