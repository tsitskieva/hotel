import { siteConfig } from "@/config/site.config";
import { formatDateLong } from "@/components/booking/formatting";
import { fromSqliteTimestamp } from "@/lib/dates";
import { getHotelContacts } from "@/lib/hotelContacts";
import {
  computeRequestHold,
  formatHoldDate,
  formatHoldTime,
  requestHoldExpired,
} from "@/lib/roomHold";
import { getRoomById } from "@/lib/rooms";
import type { BookingRecord, BookingStatus, GuestStatusText } from "@/types";

/**
 * Что гость видит на странице своей заявки — раздел 9 файла состояния проекта.
 *
 * Здесь только выбор текста и подстановки; сами формулировки живут в данных отеля
 * (config/site.config.ts → booking.guestPage.status). Тексты отдельные от админки:
 * там статусы написаны от лица отеля, гостю такое показывать нельзя.
 *
 * Все моменты абсолютные и по времени отеля: страницу открывают когда угодно, и «сегодня»
 * на ней означало бы разные дни для разных читателей.
 */

export interface GuestStatusView extends GuestStatusText {
  /** «Заявка отправлена 21 сентября в 13:40.» — пока заявку не разобрали */
  submitted: string | null;
  /** Что гостю сделать дальше — кнопка под текстом. Только у отклонённой заявки */
  action: { label: string; href: string } | null;
}

/** Заявка ещё в работе: напоминание в браузере имеет смысл, ссылка нужна гостю */
const ACTIVE_STATUSES: readonly BookingStatus[] = ["pending", "confirmed", "checked_in"];

export function isActiveForGuest(status: BookingStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

/**
 * Текст новой заявки. Развилка та же, что на экране после отправки: обещание «свяжемся
 * в течение срока ответа» правда только тогда, когда весь ближайший срок ответа —
 * рабочее время администратора (подробности — в lib/roomHold.ts).
 *
 * Развилка и начало окна ответа считаются от момента приёма заявки, а не от «сейчас»:
 * страница обязана повторять то обещание, которое гость уже прочитал при отправке, а не
 * выдавать новое при каждом открытии. Сам срок удержания при этом берётся из колонки —
 * записанное значение, а не пересчёт: расписание отеля могли поменять после приёма заявки.
 */
function pendingView(booking: BookingRecord, now: Date, roomsCount: number): GuestStatusView {
  const { guestPage } = siteConfig.booking;
  const created = fromSqliteTimestamp(booking.createdAt);
  const submitted = `Заявка отправлена ${formatHoldDate(created)} в ${formatHoldTime(created)}.`;

  if (requestHoldExpired(booking, now)) {
    return {
      ...guestPage.status.pendingExpired({ hotelPhone: getHotelContacts().phone, roomsCount }),
      submitted,
      action: null,
    };
  }

  // Срок не истёк — значит он есть: пустой срок requestHoldExpired считает истёкшим
  const until = fromSqliteTimestamp(booking.holdUntil!);
  const holdTime = formatHoldTime(until);
  const holdDate = formatHoldDate(until);

  // Срок продлил администратор — значит, с гостем уже говорили, и обещание «свяжемся»,
  // выведенное из момента приёма, устарело. Остаётся срок и телефон (задача 6).
  if (booking.holdExtensions.length > 0) {
    return {
      ...guestPage.status.pendingExtended({
        holdTime,
        holdDate,
        hotelPhone: getHotelContacts().phone,
        roomsCount,
      }),
      submitted,
      action: null,
    };
  }

  const hold = computeRequestHold(created);

  if (hold.withinResponseTime) {
    return { ...guestPage.status.pendingHeld({ holdTime, holdDate, roomsCount }), submitted, action: null };
  }

  return {
    ...guestPage.status.pendingDeferred({
      replyDate: formatHoldDate(hold.replyWindowStart),
      windowStart: formatHoldTime(hold.replyWindowStart),
      holdTime,
      holdDate,
      roomsCount,
    }),
    submitted,
    action: null,
  };
}

/**
 * `roomsCount` — сколько номеров в заявке (задача 11, этап 2): тексты об удержании номера
 * («Номер придержан» / «Номера придержаны») зависят от числа. По умолчанию 1 — вызывающие,
 * которые ещё не умеют работать с несколькими номерами (проверочный скрипт), получают прежний
 * единственный текст без изменений.
 */
export function guestStatusView(booking: BookingRecord, now: Date = new Date(), roomsCount = 1): GuestStatusView {
  const { status } = siteConfig.booking.guestPage;
  const hotelPhone = getHotelContacts().phone;

  switch (booking.status) {
    case "pending":
      return pendingView(booking, now, roomsCount);
    case "confirmed":
      return {
        ...status.confirmed({
          checkInDate: formatDateLong(booking.checkIn),
          checkInPolicy: siteConfig.stayPolicy.checkIn,
        }),
        submitted: null,
        action: null,
      };
    case "checked_in":
      return { ...status.checkedIn({ hotelPhone }), submitted: null, action: null };
    case "checked_out":
      return { ...status.checkedOut({ hotelName: siteConfig.business.name }), submitted: null, action: null };
    case "no_show":
      return { ...status.noShow({ hotelPhone }), submitted: null, action: null };
    case "cancelled":
      // Так закрываются отменённая бронь и заявка, от которой отказался сам гость, а до
      // задачи 10 — и отказ отеля. Текст нейтральный: другие даты предлагаются только отказу.
      return { ...status.closed({ hotelPhone }), submitted: null, action: null };
    case "declined":
      return {
        ...status.declined({ hotelPhone }),
        submitted: null,
        action: { label: siteConfig.booking.guestPage.declinedAction, href: newRequestHref(booking.roomId) },
      };
  }
}

/**
 * Куда вести гостя после отказа: на форму заявки на главной, с той же категорией, если она
 * ещё в продаже. Даты и гостей не переносим — гость указывает их заново. Снятую с продажи
 * категорию форма выбрать не даст, поэтому тогда — просто на форму.
 */
function newRequestHref(roomId: string): string {
  const room = getRoomById(roomId);
  return room?.isActive ? `/?room=${encodeURIComponent(room.id)}#booking` : "/#booking";
}
