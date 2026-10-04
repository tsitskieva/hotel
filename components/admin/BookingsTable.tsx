"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatPrice, guestsWord, roomsWord } from "@/components/booking/formatting";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { useCatalog, type Catalog } from "@/components/catalog/CatalogProvider";
import {
  holdLabel,
  roomName,
  stayLabel,
} from "@/components/admin/bookings/bookingFormat";
import { recordNoun } from "@/lib/bookingLifecycle";
import type { BookingRecord, RequestSummary } from "@/types";

/**
 * «Номер» для строки списка/карточки: у обычной заявки — название категории, как раньше;
 * у заявки на несколько номеров — «N номеров: Категория1, Категория2» (уникальные категории
 * по порядку номеров, задача 11 этап 2). Один номер — видимых отличий от прежнего текста нет.
 */
function roomsSummary(catalog: Catalog, booking: RequestSummary): string {
  if (booking.roomsCount === 1) return roomName(catalog, booking.roomId);
  const names = [...new Set(booking.roomIds.map((id) => roomName(catalog, id)))];
  return `${booking.roomsCount} ${roomsWord(booking.roomsCount)}: ${names.join(", ")}`;
}

/**
 * Список заявок и броней: от 1280px — таблица, уже — карточки. Таблица из семи колонок рядом с меню
 * помещается только с этой ширины, иначе обрезается справа. Статус здесь только показывается:
 * действия — в карточке записи, где видны все данные и правила переходов.
 * В карточке гостя колонка гостя не нужна (showGuest={false}) — ссылкой становится номер записи.
 *
 * Срок удержания стоит под бейджем статуса, а не отдельной колонкой: восьмая колонка в эту
 * таблицу не помещается. Момент `nowIso` приходит с сервера — часы браузера здесь не годятся,
 * разметка после гидратации разошлась бы с серверной.
 */
/** Срок удержания заявки под бейджем статуса. У броней срока нет — ничего не рисуется. */
function HoldNote({ booking, now }: { booking: BookingRecord; now: Date }) {
  const hold = holdLabel(booking, now);
  if (!hold) return null;
  return (
    <p className={`mt-1 text-xs ${hold.expired ? "text-amber-800 font-medium" : "opacity-60"}`}>
      {hold.expired && <span aria-hidden="true" className="mr-1">⌛</span>}
      {hold.short}
    </p>
  );
}

export function BookingsTable({
  bookings,
  showGuest = true,
  nowIso,
}: {
  bookings: RequestSummary[];
  showGuest?: boolean;
  nowIso: string;
}) {
  const router = useRouter();
  const catalog = useCatalog();
  const now = new Date(nowIso);

  return (
    <>
      <div className="hidden xl:block overflow-x-auto rounded-2xl bg-card shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b border-black/10">
              <th className="px-4 py-3 font-medium">№</th>
              {showGuest && <th className="px-4 py-3 font-medium">Гость</th>}
              <th className="px-4 py-3 font-medium">Номер</th>
              <th className="px-4 py-3 font-medium">Проживание</th>
              <th className="px-4 py-3 font-medium">Гостей</th>
              <th className="px-4 py-3 font-medium">Сумма</th>
              <th className="px-4 py-3 font-medium">Статус</th>
            </tr>
          </thead>
          <tbody>
            {bookings.map((booking) => (
              <tr
                key={booking.id}
                // Клик по строке — для мыши; с клавиатуры в карточку ведёт ссылка (имя гостя или номер записи)
                onClick={() => router.push(`/admin/bookings/${booking.id}`)}
                className="border-b border-black/5 last:border-0 cursor-pointer hover:bg-accent-soft/30 transition"
              >
                <td className="px-4 py-3 tabular-nums">
                  {showGuest ? (
                    <span className="opacity-60">{booking.id}</span>
                  ) : (
                    <Link
                      href={`/admin/bookings/${booking.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="font-medium hover:text-accent"
                    >
                      №{booking.id}
                    </Link>
                  )}
                </td>
                {showGuest && (
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/bookings/${booking.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="font-medium hover:text-accent"
                    >
                      {booking.guestName}
                    </Link>
                    <p className="text-xs opacity-60">
                      Телефон: {booking.contact}
                    </p>
                  </td>
                )}
                <td className="px-4 py-3">{roomsSummary(catalog, booking)}</td>
                <td className="px-4 py-3">{stayLabel(booking.checkIn, booking.checkOut)}</td>
                <td className="px-4 py-3">{booking.guestsTotal}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatPrice(booking.totalPriceSum)}</td>
                <td className="px-4 py-3">
                  <StatusBadge status={booking.status} />
                  <HoldNote booking={booking} now={now} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="xl:hidden grid gap-3 md:grid-cols-2">
        {bookings.map((booking) => (
          <li key={booking.id}>
            <Link
              href={`/admin/bookings/${booking.id}`}
              className="block bg-card rounded-2xl shadow-sm p-4 hover:bg-accent-soft/30 transition"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {showGuest ? booking.guestName : `${recordNoun(booking)} №${booking.id}`}
                  </p>
                  {showGuest && (
                    <p className="text-xs opacity-60 break-words">
                      Телефон: {booking.contact}
                    </p>
                  )}
                </div>
                <StatusBadge status={booking.status} />
              </div>
              {/* В карточке срок стоит отдельной строкой: рядом с бейджем он на телефоне
                  переносится на две строки и сжимает имя гостя */}
              <HoldNote booking={booking} now={now} />
              <p className="mt-3 text-sm">
                {roomsSummary(catalog, booking)} · {booking.guestsTotal} {guestsWord(booking.guestsTotal)}
              </p>
              <p className="text-sm opacity-80">{stayLabel(booking.checkIn, booking.checkOut)}</p>
              <p className="mt-2 text-sm font-medium">
                {formatPrice(booking.totalPriceSum)}
                {showGuest && <span className="opacity-50 font-normal"> · №{booking.id}</span>}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
