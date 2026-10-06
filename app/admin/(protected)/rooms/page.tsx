import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RoomCategoryList, type CategoryListItem } from "@/components/admin/rooms/RoomCategoryList";
import { sortRooms } from "@/components/rooms-catalog/catalogFilters";
import { requireSession } from "@/lib/auth/requireSession";
import { listRoomCategoriesForAdmin, type RoomCategoryAdmin } from "@/lib/db/rooms";
import { getRooms } from "@/lib/rooms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Номера и цены" };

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
  // Порядок «Рекомендуемых» — та же сортировка, что на сайте (каталог, главная), а не своя копия
  const recommended = sortRooms(getRooms(), "recommended", []).flatMap((room) => {
    const category = byId.get(room.id);
    return category ? [listItem(category)] : [];
  });

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-semibold">Номера и цены</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Категории номеров отеля. Новая категория сначала сохраняется черновиком и не видна гостям;
          после публикации она сразу появляется на сайте и в бронировании. Цена применяется к новым
          заявкам — у уже созданных сумма не меняется.
        </p>
        <p className="mt-3 text-sm">
          <Link href="/admin/amenities" className="underline underline-offset-2 hover:no-underline">
            Удобства номеров
          </Link>
          <span className="opacity-60"> — общий список удобств, из которого их выбирают в категориях (раздел «Услуги и удобства»)</span>
        </p>
      </div>

      <RoomCategoryList categories={categories.map(listItem)} recommended={recommended} />
    </div>
  );
}
