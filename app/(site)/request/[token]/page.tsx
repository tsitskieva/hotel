import { notFound } from "next/navigation";
import { Footer } from "@/components/landing/Footer";
import { GuestContacts } from "@/components/request/GuestContacts";
import { HotelContacts } from "@/components/request/HotelContacts";
import { StatusPanel } from "@/components/request/StatusPanel";
import {
  formatDateRange,
  formatPrice,
  guestsWord,
  nightsWord,
} from "@/components/booking/formatting";
import { getBookingByGuestToken, getRequestRows } from "@/lib/db/bookings";
import { getServiceById } from "@/lib/db/services";
import { guestLinkValid } from "@/lib/guestLink";
import { guestStatusView } from "@/lib/guestStatus";
import { nightsBetween } from "@/lib/pricing";
import { INCLUDES_REQUEST_LEVEL, REQUEST_LEVEL_TITLE, requestServiceLabel, requestServicesView } from "@/lib/requestServices";
import { getRoomById } from "@/lib/rooms";
import type { BookingRecord } from "@/types";

/**
 * Страница заявки для гостя — раздел 9 файла состояния проекта.
 *
 * Между отправкой заявки и ответом администратора гость остаётся без обратной связи: он не
 * знает, дошла ли заявка, верно ли записаны даты и не забыли ли про него. Эта страница —
 * ответ на все три вопроса. Регистрации нет: она была бы барьером ровно в тот момент, когда
 * гость и так нервничает.
 *
 * Доступ — по случайному токену (lib/guestLink.ts), а не по номеру заявки: по номеру чужая
 * заявка открывалась бы перебором, а здесь видны имя, телефон и даты поездки.
 *
 * Действий с заявкой на странице нет — только связь с отелем. Отменить или исправить бронь
 * гость не может: это решение администратора, и кнопка обещала бы то, чего за ней нет.
 */

// Статус меняется в админке — страница собирается на каждый запрос
export const dynamic = "force-dynamic";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6">
      <h2 className="font-sans! text-sm font-medium opacity-65 mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5">
      <dt className="opacity-65 shrink-0">{label}</dt>
      <dd className="font-medium text-right">{value}</dd>
    </div>
  );
}

/**
 * Названия услуг одного номера заявки. Услугу могли снять с предложения или удалить — в заявке
 * гостя она всё равно остаётся: он её заказывал, и молча убирать строку из его же заявки нельзя.
 */
function serviceNames(room: Pick<BookingRecord, "upsellIds">): string[] {
  return room.upsellIds.map((id) => getServiceById(id)?.name ?? "Дополнительная услуга");
}

export default async function GuestRequestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const booking = getBookingByGuestToken(token);

  // Неверный токен и просроченная ссылка отвечают одинаково — тем же 404 и тем же экраном
  // (not-found.tsx рядом). По ответу нельзя понять, существует ли такая заявка.
  if (!booking || !guestLinkValid(booking)) notFound();

  // Все номера заявки (задача 11, этап 2) — токен мог принадлежать любой её строке, а не
  // только якорю, но показывать нужно всю заявку целиком.
  const rooms = getRequestRows(booking.requestId);
  const isMultiRoom = rooms.length > 1;
  const servicesView = requestServicesView(rooms, nightsBetween(booking.checkIn, booking.checkOut), {
    service: getServiceById,
    roomPrice: (id) => getRoomById(id)?.pricePerNight,
  });
  const totalPriceSum = rooms.reduce((sum, room) => sum + room.totalPrice, 0);

  const view = guestStatusView(booking, new Date(), rooms.length);
  const nights = nightsBetween(booking.checkIn, booking.checkOut);
  // Только для одного номера — в многономерной ветке категория и услуги считаются на каждый
  // номер отдельно, внутри списка ниже
  const singleRoom = isMultiRoom ? null : getRoomById(booking.roomId);
  const singleServices = isMultiRoom ? [] : serviceNames(booking);

  return (
    <>
      <main className="px-6 md:px-12 pt-10 md:pt-14 pb-20 md:pb-28">
        {/* Узкая колонка: это документ о поездке, а не страница сайта, и на телефоне
            она должна читаться одним столбцом без переключения внимания. */}
        <div className="max-w-2xl mx-auto flex flex-col gap-4 md:gap-5">
          <StatusPanel status={booking.status} holdUntil={booking.holdUntil} view={view} />

          {isMultiRoom ? (
            <Card title="Что в заявке">
              <dl className="text-sm">
                <Row
                  label="Даты"
                  value={`${formatDateRange(booking.checkIn, booking.checkOut)} · ${nights} ${nightsWord(nights)}`}
                />
              </dl>
              <ul className="mt-3 flex flex-col divide-y divide-black/5">
                {rooms.map((room, index) => {
                  // Категорию берём даже снятую с продажи: гость забронировал именно её
                  const roomInfo = getRoomById(room.roomId);
                  const shown = servicesView.rooms[index];
                  const services = serviceNames({ upsellIds: shown.serviceIds });
                  return (
                    <li key={room.id} className="py-3 first:pt-0 last:pb-0">
                      <p className="font-medium">
                        Номер {index + 1} · {roomInfo?.name ?? room.roomId}
                      </p>
                      <p className="mt-1 text-sm opacity-65">
                        {room.guests} {guestsWord(room.guests)}
                        {services.length > 0 && ` · ${services.join(", ")}`}
                      </p>
                      <p className="mt-1 text-sm font-medium">
                        {formatPrice(shown.amount)}
                        {shown.includesRequestLevel && <span className="font-normal opacity-65"> ({INCLUDES_REQUEST_LEVEL})</span>}
                      </p>
                    </li>
                  );
                })}
                {servicesView.requestLevel.length > 0 && (
                  <li className="py-3 first:pt-0 last:pb-0">
                    <p className="font-medium">{REQUEST_LEVEL_TITLE}</p>
                    <ul className="mt-1 text-sm">
                      {servicesView.requestLevel.map(({ id, amount }) => (
                        <li key={id}>{requestServiceLabel(getServiceById(id)?.name ?? "Дополнительная услуга", amount, formatPrice)}</li>
                      ))}
                    </ul>
                  </li>
                )}
              </ul>
              <div className="flex justify-between gap-4 pt-3 mt-3 border-t border-black/5">
                <dt className="opacity-65">Предварительная стоимость</dt>
                <dd className="text-lg font-semibold whitespace-nowrap">{formatPrice(totalPriceSum)}</dd>
              </div>
            </Card>
          ) : (
            <Card title="Что в заявке">
              <dl className="text-sm divide-y divide-black/5">
                {singleRoom && <Row label="Номер" value={singleRoom.name} />}
                <Row
                  label="Даты"
                  value={`${formatDateRange(booking.checkIn, booking.checkOut)} · ${nights} ${nightsWord(nights)}`}
                />
                <Row label="Гости" value={`${booking.guests} ${guestsWord(booking.guests)}`} />
                {singleServices.length > 0 && <Row label="Услуги" value={singleServices.join(", ")} />}
                <div className="flex justify-between gap-4 pt-3 mt-1.5">
                  <dt className="opacity-65">Предварительная стоимость</dt>
                  <dd className="text-lg font-semibold whitespace-nowrap">
                    {formatPrice(booking.totalPrice)}
                  </dd>
                </div>
              </dl>
            </Card>
          )}

          <GuestContacts booking={booking} />

          <Card title="Номер заявки">
            <p className="text-2xl font-semibold">№{booking.requestId}</p>
            <p className="mt-1 text-sm opacity-65">Назовите его, когда будете звонить в отель.</p>
          </Card>

          <Card title="Отель">
            <HotelContacts />
          </Card>
        </div>
      </main>
      <Footer />
    </>
  );
}
