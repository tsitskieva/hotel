import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CatalogViewSettingBlock } from "@/components/admin/rooms/CatalogViewSetting";
import { RoomsTabs } from "@/components/admin/rooms/RoomsTabs";
import { RoomCategoryList } from "@/components/admin/rooms/RoomCategoryList";
import { recommendedOrder } from "@/lib/roomOrder";
import { requireSession } from "@/lib/auth/requireSession";
import { listRoomCategoriesForAdmin, type RoomCategoryAdmin } from "@/lib/db/rooms";
import { getRoomsCatalogViewSetting } from "@/lib/db/roomsCatalogView";
import { homeRoomIds, type CategoryListItem } from "@/lib/roomsListView";
import { getActiveRooms, getRooms } from "@/lib/rooms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Номера" };

function listItem(category: RoomCategoryAdmin): CategoryListItem {
  const { name, pricePerNight, capacity, unitsCount } = category.fields;
  return {
    id: category.id,
    name,
    status: category.status,
    isActive: category.isActive,
    pricePerNight,
    capacity,
    unitsCount,
    cover: category.images[0]?.path ?? null,
  };
}

export default async function AdminRoomsPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const categories = listRoomCategoriesForAdmin();
  const byId = new Map(categories.map((category) => [category.id, category]));
  // Порядок «Рекомендуемых» — тот же канонический порядок, что на сайте (lib/roomOrder.ts), а не своя копия
  const recommended = recommendedOrder(getRooms()).flatMap((room) => {
    const category = byId.get(room.id);
    return category ? [listItem(category)] : [];
  });

  // «На главной» — по тому же читателю и порядку, что главная: рекомендуемые среди категорий в продаже
  const homeIds = homeRoomIds(getActiveRooms());

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold">Номера</h1>
        <RoomsTabs current="categories" />
      </div>

      <CatalogViewSettingBlock setting={getRoomsCatalogViewSetting()} roomsCount={getActiveRooms().length} />

      <RoomCategoryList categories={categories.map(listItem)} recommended={recommended} homeIds={homeIds} />
    </div>
  );
}
