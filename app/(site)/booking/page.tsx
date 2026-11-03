import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { BookingFlow } from "@/components/booking-flow/BookingFlow";
import { RoomsViewBootstrap } from "@/components/rooms-catalog/RoomsViewBootstrap";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { parseBookingQuery } from "@/lib/bookingDraft";
import { getBookingMode } from "@/lib/bookingMode";
import { getRoomsCatalogViewSetting } from "@/lib/db/roomsCatalogView";
import { getBookingFormSettings, listBookingFormServices } from "@/lib/db/bookingFormSettings";
import { listServiceCategories } from "@/lib/db/serviceCategories";
import { resolveCatalogDefaultView } from "@/lib/roomsCatalogView";
import { getBookingConsentDocuments } from "@/lib/siteDocuments";
import { contentLinkHref } from "@/lib/sitePages";
import "@/app/booking-flow.css";
import { getRooms } from "@/lib/rooms";
import { orderByShortlist } from "@/lib/roomsShortlist";
import { recommendedOrder } from "@/lib/roomOrder";

export const metadata: Metadata = {
  title: `Бронирование — ${siteConfig.business.name}`,
};

// Состав, цены и вместимость категорий меняются в админке — страница собирается на каждый запрос
export const dynamic = "force-dynamic";

/**
 * Страница заявки: «Номера и гости» → «Услуги и контакты» → «Проверка» и «Заявка отправлена» (components/booking-flow).
 * Сервер и правила бронирования — прежние (`POST /api/bookings`). Даты и гости приходят из адреса
 * (`checkIn`, `checkOut`, `adults`, `children`), `room=<id>` — категория, с которой гость пришёл (сразу в заявке, если
 * она пуста и номер свободен), `shortlist=a,b` — подборка из каталога `/rooms` (`lib/roomsShortlist.ts`): эти категории
 * идут первыми, отдельной группой, но сами в заявку не попадают.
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
  // порядке «Рекомендуемые» (lib/roomOrder.ts — тот же, что у каталога /rooms без дат), чтобы после перехода
  // варианты не стояли иначе, чем гость их видел; остальные категории — в прежнем порядке
  const recommended = recommendedOrder(onSale);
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
    photos: room.photos,
    cardSpecs: room.cardSpecs,
    amenities: room.amenities,
  }));

  // Услуги, которые гость добавляет к номеру, — предлагаемые, кроме скрытых категорий (`upsellIds` заявки): без своих
  // копий. Цена и способ расчёта те же, по которым сервер посчитает заявку
  const services = listBookingFormServices().map(({ id, name, description, price, unit, bookingScope, category }) => ({ id, name, description, price, unit, bookingScope, category }));
  const formSettings = getBookingFormSettings();

  // `room=` с адресом чужой или снятой категории — просто без подсветки
  const highlightRoomId = rooms.some((room) => room.id === query.roomId) ? query.roomId : null;

  return (
    <>
      <BookingFlow
        rooms={rooms}
        services={services}
        serviceMode={formSettings.mode}
        serviceCategories={listServiceCategories().map(({ key, name, icon }) => ({ key, name, icon }))}
        maxRooms={formSettings.maxRooms}
        initialStay={query.stay}
        highlightRoomId={highlightRoomId}
        shortlist={shortlist}
        shortlistParam={query.shortlist}
        withdrawnShortlist={withdrawnShortlist}
        defaultView={resolveCatalogDefaultView(getRoomsCatalogViewSetting(), onSale.length)}
        viewScript={<RoomsViewBootstrap />}
        bookingMode={getBookingMode()}
        consentDocuments={getBookingConsentDocuments()}
        contactsHref={contentLinkHref(siteConfig.sections.find((section) => section.key === "contacts")?.path ?? "") || null}
      />
      <Footer />
    </>
  );
}
