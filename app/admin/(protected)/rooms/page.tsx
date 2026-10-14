import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RoomsTabs } from "@/components/admin/rooms/RoomsTabs";
import { RoomCategoryList, type CategoryListItem } from "@/components/admin/rooms/RoomCategoryList";
import { recommendedOrder } from "@/lib/roomOrder";
import { requireSession } from "@/lib/auth/requireSession";
import { listRoomCategoriesForAdmin, type RoomCategoryAdmin } from "@/lib/db/rooms";
import { getRooms } from "@/lib/rooms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Номера" };

function listItem(category: RoomCategoryAdmin): CategoryListItem {
  const { name, pricePerNight, capacity, unitsCount } = category.fields;
  return { id: category.id, name, status: category.status, isActive: category.isActive, pricePerNight, capacity, unitsCount };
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

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold">Номера</h1>
        <RoomsTabs current="categories" />
      </div>
      <p className="text-sm opacity-60 max-w-3xl">
        Категории номеров отеля. Новая категория сначала сохраняется черновиком и не видна гостям;
        после публикации она сразу появляется на сайте и в бронировании. Цена применяется к новым
        заявкам — у уже созданных сумма не меняется. Общий список удобств — на вкладке «Удобства номеров».
      </p>

      <RoomCategoryList categories={categories.map(listItem)} recommended={recommended} />
    </div>
  );
}
