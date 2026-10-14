import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RoomsTabs } from "@/components/admin/rooms/RoomsTabs";
import { AmenityCatalog } from "@/components/admin/rooms/AmenityCatalog";
import { requireSession } from "@/lib/auth/requireSession";
import { listAmenityCatalog } from "@/lib/db/amenities";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Удобства номеров" };

/**
 * Справочник удобств номеров — раздел «Номера», вкладка «Удобства номеров». Тот же справочник, из
 * которого выбирают удобства в категориях (вкладка «Категории»). Заголовок, описание и действия — в
 * AmenityCatalog. Раньше он был в разделе «Услуги и удобства» (/admin/amenities, теперь
 * перенаправляет сюда).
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
      <AmenityCatalog amenities={listAmenityCatalog()} />
    </div>
  );
}
