import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { BookingFlow } from "@/components/booking-flow/BookingFlow";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { parseBookingQuery } from "@/lib/bookingDraft";
import { getActiveRooms } from "@/lib/rooms";

export const metadata: Metadata = {
  title: `Бронирование — ${siteConfig.business.name}`,
};

// Состав, цены и вместимость категорий меняются в админке — страница собирается на каждый запрос
export const dynamic = "force-dynamic";

/**
 * Страница заявки (задача 11, этап 4а): выбор номеров и распределение гостей. Пока на неё нет
 * ссылок с остальных страниц — открывается по адресу. Даты и гости приходят из адреса
 * (`checkIn`, `checkOut`, `adults`, `children`), `room=<id>` — категория, с которой гость пришёл.
 */
export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseBookingQuery(await searchParams);

  // Клиенту уходит только то, что страница показывает и считает
  const rooms: BookingRoom[] = getActiveRooms().map((room) => ({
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
      <BookingFlow rooms={rooms} initialStay={query.stay} highlightRoomId={highlightRoomId} />
      <Footer />
    </>
  );
}
