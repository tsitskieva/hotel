import Image from "next/image";
import { isSvg } from "@/lib/roomPhotos";
import type { ResolvedRoom } from "@/types";

/**
 * Что страница заявки знает о категории: карточка номера (components/room-card/RoomCard) и то,
 * что нужно посчитать — вместимость, число номеров, цена
 */
export type BookingRoom = Pick<
  ResolvedRoom,
  | "id"
  | "slug"
  | "name"
  | "contextLabel"
  | "description"
  | "capacity"
  | "pricePerNight"
  | "unitsCount"
  | "photo"
  | "photos"
  | "cardSpecs"
  | "amenities"
>;

/** Фото категории в строке номера на шаге гостей — это не карточка категории, а строка заявки */
export function RoomPhoto({
  room,
  dimmed = false,
  priority = false,
  className = "",
}: {
  room: BookingRoom;
  dimmed?: boolean;
  priority?: boolean;
  className?: string;
}) {
  return (
    <div className={`relative overflow-hidden bg-accent-soft/30 ${className}`}>
      {/* Название стоит рядом заголовком: подпись фото его бы только повторила */}
      <Image
        src={room.photo}
        alt=""
        fill
        unoptimized={isSvg(room.photo)}
        priority={priority}
        sizes="(min-width: 768px) 200px, 100vw"
        className={`object-cover ${dimmed ? "opacity-60" : ""}`}
      />
    </div>
  );
}
