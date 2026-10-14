import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RoomsTabs } from "@/components/admin/rooms/RoomsTabs";
import { AmenityCatalog } from "@/components/admin/rooms/AmenityCatalog";
import { requireSession } from "@/lib/auth/requireSession";
import { listAmenityCatalog } from "@/lib/db/amenities";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Удобства номеров" };

/**
 * Каталог удобств номеров — раздел «Номера», вкладка «Удобства номеров». Тот же каталог, из которого
 * выбирают удобства в категориях (вкладка «Категории»). Раньше он был в разделе «Услуги и удобства»
 * (/admin/amenities, теперь перенаправляет сюда).
 */
export default async function AdminRoomAmenitiesPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold">Номера</h1>
        <RoomsTabs current="amenities" />
      </div>
      <div>
        <h2 className="text-xl font-semibold">Удобства номеров</h2>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Общий список удобств отеля. Каждое заводится здесь один раз, а в категориях номеров его
          только выбирают — на вкладке «Категории». Это не услуги: удобства не продаются и в заявку не
          добавляются. Название и группа общие: если их изменить, изменение сразу увидят все
          категории, где удобство выбрано, и их страницы на сайте. Порядок здесь — порядок списка и
          порядок по умолчанию; свой порядок удобств на карточке и странице номера задаётся в категории.
          Удалить можно только удобство, которое не выбрано ни в одной категории.
        </p>
      </div>

      <AmenityCatalog amenities={listAmenityCatalog()} />
    </div>
  );
}
