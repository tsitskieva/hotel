import Image from "next/image";
import Link from "next/link";
import type { Room } from "@/types";

/* Проще RoomCollectionCard с главной: фото/название/факты/цена/ссылка, без кнопки бронирования —
   смена номера со страницы номера идёт только через переход на другую страницу номера. */
export function OtherRoomCard({ room }: { room: Room }) {
  return (
    <Link
      href={`/rooms/${room.id}`}
      className="group flex gap-4 rounded-2xl border border-black/8 p-3 hover:border-accent/40 transition"
    >
      <div className="relative w-32 md:w-40 shrink-0 rounded-xl overflow-hidden aspect-[4/3]">
        <Image src={room.photo} alt={room.name} fill unoptimized className="object-cover" />
      </div>
      <div className="flex-1 min-w-0 flex flex-col justify-center py-1">
        <h3 className="text-lg font-semibold group-hover:text-accent transition">{room.name}</h3>
        <p className="mt-1 text-sm opacity-70">
          {room.area} м² · {room.layoutDetail}
        </p>
        <p className="mt-1 text-sm opacity-70 truncate">{room.highlight}</p>
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="text-base font-semibold whitespace-nowrap">
            от {room.pricePerNight.toLocaleString("ru-RU")} ₽
            <span className="text-xs font-normal opacity-60"> /ночь</span>
          </p>
          <span className="text-sm text-accent font-medium shrink-0">Смотреть номер →</span>
        </div>
      </div>
    </Link>
  );
}
