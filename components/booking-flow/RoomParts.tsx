import Image from "next/image";
import { guestsGenitive } from "@/components/booking/formatting";
import { bedValueForDisplay } from "@/components/rooms/formatting";
import { AreaIcon, BedIcon, CapacityIcon } from "@/components/rooms/RoomIcons";
import type { ResolvedRoom } from "@/types";

/** Что страница заявки знает о категории: ровно то, что нужно показать и посчитать */
export type BookingRoom = Pick<
  ResolvedRoom,
  | "id"
  | "slug"
  | "name"
  | "tagline"
  | "area"
  | "capacity"
  | "layoutDetail"
  | "layoutLabel"
  | "keyFeatures"
  | "pricePerNight"
  | "unitsCount"
  | "photo"
>;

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
        unoptimized
        priority={priority}
        sizes="(min-width: 1024px) 280px, (min-width: 768px) 260px, 100vw"
        className={`object-cover ${dimmed ? "opacity-60" : ""}`}
      />
    </div>
  );
}

/** Площадь, вместимость, кровать — строка значков, как в каталоге */
export function RoomSpecs({ room }: { room: BookingRoom }) {
  const iconClass = "h-4 w-4 shrink-0 text-accent";
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <li className="flex items-center gap-1.5">
        <AreaIcon className={iconClass} aria-hidden />
        {room.area} м²
      </li>
      <li className="flex items-center gap-1.5">
        <CapacityIcon className={iconClass} aria-hidden />
        До {room.capacity} {guestsGenitive(room.capacity)}
      </li>
      <li className="flex items-center gap-1.5">
        <BedIcon className={iconClass} aria-hidden />
        {bedValueForDisplay(room.layoutDetail)}
      </li>
    </ul>
  );
}

export function KeyFeatures({ room }: { room: BookingRoom }) {
  if (room.keyFeatures.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {room.keyFeatures.slice(0, 4).map((feature) => (
        <li key={feature} className="rounded-full border border-black/10 px-3 py-1 text-xs">
          {feature}
        </li>
      ))}
    </ul>
  );
}
