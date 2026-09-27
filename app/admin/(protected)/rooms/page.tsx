import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { RoomOverrideForm } from "@/components/admin/rooms/RoomOverrideForm";
import { requireSession } from "@/lib/auth/requireSession";
import { getRooms } from "@/lib/rooms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Номера и цены" };

export default async function AdminRoomsPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const rooms = getRooms();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-semibold">Номера и цены</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Цена и описание меняются здесь и сразу попадают на сайт и в расчёт новых броней. Уже
          созданные брони сохраняют свою сумму. Фотографии, вместимость и количество номеров задаются
          при настройке сайта под отель — здесь они только показаны.
        </p>
      </div>

      {rooms.map((room) => {
        const source = siteConfig.rooms.find((r) => r.id === room.id)!;
        return (
          <RoomOverrideForm
            key={room.id}
            room={room}
            defaults={{ pricePerNight: source.pricePerNight, description: source.description }}
          />
        );
      })}
    </div>
  );
}
