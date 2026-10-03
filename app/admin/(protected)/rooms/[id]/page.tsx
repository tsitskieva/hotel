import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { RoomCategoryEditor, type CategoryExtras } from "@/components/admin/rooms/RoomCategoryEditor";
import { requireSession } from "@/lib/auth/requireSession";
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

  // Фото, удобства и «Главное в номере» до этапов 11, 7 и 8 берутся из конфига (lib/rooms.ts):
  // здесь только сказать владельцу, что у категории есть, а чего нет
  const legacy = siteConfig.rooms.find((room) => room.id === id);
  const extras: CategoryExtras = legacy
    ? { photos: 1 + legacy.gallery.length, amenities: legacy.amenityCategories.length, hasFeature: Boolean(legacy.feature) }
    : { photos: 0, amenities: 0, hasFeature: false };
  const groupSuggestions = [
    ...new Set(listRoomCategoriesForAdmin().flatMap((c) => (c.fields.catalogGroup ? [c.fields.catalogGroup] : []))),
  ];

  return <RoomCategoryEditor key={category.id} category={category} extras={extras} groupSuggestions={groupSuggestions} />;
}
