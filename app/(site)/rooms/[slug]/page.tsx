import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { RoomPageProvider } from "@/components/booking/RoomPageProvider";
import { RoomIntro } from "@/components/rooms/RoomIntro";
import { RoomGallery } from "@/components/rooms/RoomGallery";
import { RoomStory } from "@/components/rooms/RoomStory";
import { RoomAmenities } from "@/components/rooms/RoomAmenities";
import { RoomFeature } from "@/components/rooms/RoomFeature";
import { RoomConditions } from "@/components/rooms/RoomConditions";
import { OtherRooms } from "@/components/rooms/OtherRooms";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { getBookingMode } from "@/lib/bookingMode";
import { listActiveServices } from "@/lib/db/services";
import { otherRoomsFor } from "@/lib/otherRooms";
import { getActiveRoomBySlug, getActiveRooms } from "@/lib/rooms";


// Цены и состав номеров меняются в админке — страница собирается на каждый запрос,
// иначе гость видел бы цены, вмороженные в сборку. Поэтому и generateStaticParams нет:
// список категорий живёт в базе, а не в сборке.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  // Снятый с продажи номер отдаёт страницу «не найдено» — и заголовок вкладки ей под стать,
  // а не название номера, которого для гостя нет
  const room = getActiveRoomBySlug(slug);
  return {
    title: room
      ? `${room.name} — ${siteConfig.business.name}`
      : `${siteConfig.notFound.room.title} — ${siteConfig.business.name}`,
  };
}

export default async function RoomPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const rooms = getActiveRooms();
  // Адрес — slug категории; снятый с продажи номер для гостя не существует
  const room = rooms.find((r) => r.slug === slug);

  if (!room) {
    notFound();
  }

  const otherRooms = otherRoomsFor(rooms, room.id);

  return (
    <>
      {/* Провайдер оборачивает только intro/галерею/story: этим блокам нужен useBooking()
          (кнопка "Проверить даты", крошки внутри intro, sticky-виджет). Amenities/Feature/
          Conditions/OtherRooms статичны и в контексте бронирования не нуждаются. */}
      <CatalogProvider rooms={rooms} services={listActiveServices()}>
      <RoomPageProvider roomId={room.id} bookingMode={getBookingMode()}>
        {/* Плашка и галерея стоят в общей внешней колонке .site-frame (как шапка и первые экраны вторичных страниц); история номера
            ниже остаётся в прежнем контейнере страницы */}
        <div className="site-frame">
          <RoomIntro room={room} />
          <div className="mt-3 md:mt-4">
            <RoomGallery room={room} />
          </div>
        </div>
        <div className="px-6 md:px-12">
          <div className="max-w-[var(--container-width)] mx-auto">
            <RoomStory room={room} />
          </div>
        </div>
      </RoomPageProvider>
      </CatalogProvider>

      <div className="px-6 md:px-12">
        <div className="max-w-[var(--container-width)] mx-auto">
          <RoomAmenities room={room} />
          <RoomFeature room={room} />
          <RoomConditions room={room} />
          <OtherRooms rooms={otherRooms} />
        </div>
      </div>

      <Footer />
    </>
  );
}
