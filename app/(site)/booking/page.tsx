import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { BookingFlow } from "@/components/booking-flow/BookingFlow";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { parseBookingQuery } from "@/lib/bookingDraft";
import { getRooms } from "@/lib/rooms";
import { orderByShortlist } from "@/lib/roomsShortlist";
import { sortRooms } from "@/components/rooms-catalog/catalogFilters";

export const metadata: Metadata = {
  title: `Бронирование — ${siteConfig.business.name}`,
};

// Состав, цены и вместимость категорий меняются в админке — страница собирается на каждый запрос
export const dynamic = "force-dynamic";

/**
 * Страница заявки (задача 11, этап 4а): выбор номеров и распределение гостей. Пока на неё нет
 * ссылок с остальных страниц, кроме каталога. Даты и гости приходят из адреса
 * (`checkIn`, `checkOut`, `adults`, `children`), `room=<id>` — категория, с которой гость пришёл,
 * `shortlist=a,b` — подборка из каталога `/rooms` (`lib/roomsShortlist.ts`): эти категории идут
 * первыми, отдельной группой, но счётчики, как и везде, начинаются с 0.
 */
export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseBookingQuery(await searchParams);

  const published = getRooms();
  const onSale = published.filter((room) => room.isActive);

  // Подборка — только категории в продаже. Снятую с продажи показать карточкой нельзя (заявку на
  // неё не примут), но и молча терять нельзя: её название уходит в короткое уведомление.
  // `id` без опубликованной категории отбрасываются — назвать их нечем.
  const shortlist = query.shortlist.filter((id) => onSale.some((room) => room.id === id));
  const withdrawnShortlist = query.shortlist.flatMap((id) => {
    const room = published.find((candidate) => candidate.id === id && !candidate.isActive);
    return room ? [room.name] : [];
  });

  // Клиенту уходит только то, что страница показывает и считает. Подборка — первой, в каноническом
  // порядке каталога /rooms («Рекомендуемые» без дат — та же функция sortRooms), чтобы после перехода
  // варианты не стояли иначе, чем гость их видел; остальные категории — в прежнем порядке
  const recommended = sortRooms(onSale, "recommended", []);
  const rooms: BookingRoom[] = orderByShortlist(onSale, shortlist, recommended).map((room) => ({
    id: room.id,
    slug: room.slug,
    name: room.name,
    contextLabel: room.contextLabel,
    description: room.description,
    capacity: room.capacity,
    pricePerNight: room.pricePerNight,
    unitsCount: room.unitsCount,
    photo: room.photo,
    gallery: room.gallery,
    cardSpecs: room.cardSpecs,
    amenities: room.amenities,
  }));

  // `room=` с адресом чужой или снятой категории — просто без подсветки
  const highlightRoomId = rooms.some((room) => room.id === query.roomId) ? query.roomId : null;

  return (
    <>
      <BookingFlow
        rooms={rooms}
        initialStay={query.stay}
        highlightRoomId={highlightRoomId}
        shortlist={shortlist}
        shortlistParam={query.shortlist}
        withdrawnShortlist={withdrawnShortlist}
      />
      <Footer />
    </>
  );
}
