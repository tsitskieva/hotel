import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { RoomPageProvider } from "@/components/booking/RoomPageProvider";
import { RoomBreadcrumb } from "@/components/rooms/RoomBreadcrumb";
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
import { getActiveRooms } from "@/lib/rooms";


// Цены и состав номеров меняются в админке — страница собирается на каждый запрос,
// иначе гость видел бы цены, вмороженные в сборку.
export const dynamic = "force-dynamic";

export function generateStaticParams() {
  return siteConfig.rooms.map((room) => ({ roomId: room.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ roomId: string }>;
}): Promise<Metadata> {
  const { roomId } = await params;
  // Снятый с продажи номер отдаёт страницу «не найдено» — и заголовок вкладки ей под стать,
  // а не название номера, которого для гостя нет
  const room = getActiveRooms().find((r) => r.id === roomId);
  return {
    title: room
      ? `${room.name} — ${siteConfig.business.name}`
      : `${siteConfig.notFound.room.title} — ${siteConfig.business.name}`,
  };
}

export default async function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params;
  const rooms = getActiveRooms();
  // Снятый с продажи номер для гостя не существует
  const room = rooms.find((r) => r.id === roomId);

  if (!room) {
    notFound();
  }

  const otherRooms = rooms.filter((r) => r.id !== room.id);

  return (
    <>
      {/* Провайдер оборачивает только intro/галерею/story: этим блокам нужен useBooking()
          (кнопка "Проверить даты", breadcrumb "Главная", sticky-виджет). Amenities/Feature/
          Conditions/OtherRooms статичны и в контексте бронирования не нуждаются. */}
      <CatalogProvider rooms={rooms} services={listActiveServices()}>
      <RoomPageProvider roomId={room.id} bookingMode={getBookingMode()}>
        <div className="px-6 md:px-12 pt-10 md:pt-14">
          <div className="max-w-[var(--container-width)] mx-auto">
            <div className="mb-6 md:mb-8">
              <RoomBreadcrumb roomName={room.name} />
            </div>
            <RoomIntro room={room} />
            <RoomGallery room={room} />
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
