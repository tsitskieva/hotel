import { siteConfig } from "@/config/site.config";
import { formatDateLong } from "@/components/booking/formatting";
import { fromSqliteTimestamp } from "@/lib/dates";
import {
  computeRequestHold,
  formatHoldDate,
  formatHoldTime,
  requestHoldExpired,
} from "@/lib/roomHold";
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
function pendingView(booking: BookingRecord, now: Date): GuestStatusView {
  const { guestPage } = siteConfig.booking;
  const created = fromSqliteTimestamp(booking.createdAt);
  const submitted = `Заявка отправлена ${formatHoldDate(created)} в ${formatHoldTime(created)}.`;

  if (requestHoldExpired(booking, now)) {
    return {
      ...guestPage.status.pendingExpired({ hotelPhone: siteConfig.contact.phone }),
      submitted,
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
      ...guestPage.status.pendingExtended({ holdTime, holdDate, hotelPhone: siteConfig.contact.phone }),
      submitted,
    };
  }

  const hold = computeRequestHold(created);

  if (hold.withinResponseTime) {
    return { ...guestPage.status.pendingHeld({ holdTime, holdDate }), submitted };
  }

  return {
    ...guestPage.status.pendingDeferred({
      replyDate: formatHoldDate(hold.replyWindowStart),
      windowStart: formatHoldTime(hold.replyWindowStart),
      holdTime,
      holdDate,
    }),
    submitted,
  };
}

export function guestStatusView(booking: BookingRecord, now: Date = new Date()): GuestStatusView {
  const { status } = siteConfig.booking.guestPage;
  const hotelPhone = siteConfig.contact.phone;

  switch (booking.status) {
    case "pending":
      return pendingView(booking, now);
    case "confirmed":
      return {
        ...status.confirmed({
          checkInDate: formatDateLong(booking.checkIn),
          checkInPolicy: siteConfig.stayPolicy.checkIn,
        }),
        submitted: null,
      };
    case "checked_in":
      return { ...status.checkedIn({ hotelPhone }), submitted: null };
    case "checked_out":
      return { ...status.checkedOut({ hotelName: siteConfig.business.name }), submitted: null };
    case "no_show":
      return { ...status.noShow({ hotelPhone }), submitted: null };
    case "cancelled":
      // Отказ по заявке и отмена подтверждённой брони дают один статус, и по данным записи
      // их не различить — поэтому текст нейтральный. Раздел 9 файла состояния.
      return { ...status.closed({ hotelPhone }), submitted: null };
  }
}
