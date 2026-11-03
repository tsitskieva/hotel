import { calculateBreakdown } from "@/lib/pricing";
import type { BookingScope, ServiceRecord } from "@/types";

/**
 * Услуга «на всю заявку» в заявке из нескольких номеров (бронирование, этап 2). Модель заявки прежняя: услуга лежит
 * один раз в `upsell_ids` первой строки. Деньги от этого не зависят: услугу «на всю заявку» можно выбрать только у
 * «разово» и «за ночь», а их сумма не зависит от гостей номера. Здесь только разбор для показа, общий для админки,
 * писем и страницы гостя. Модуль без базы: его читают и браузер, и сервер.
 */

/**
 * «На всю заявку» — услуга с таким признаком, которая стоит в первой строке и больше нигде. Заявка, где та же услуга
 * стоит в нескольких номерах или не в первом, оплачена по номерам: так она и показывается (заявки до этого шага,
 * смена признака после приёма), сумма остаётся прежней.
 */
export function splitRequestServices(
  rows: readonly { upsellIds: readonly string[] }[],
  scopeOf: (id: string) => BookingScope | undefined
): { requestLevel: string[]; perRoom: string[][] } {
  const [first, ...others] = rows;
  if (!first) return { requestLevel: [], perRoom: [] };
  const elsewhere = new Set(others.flatMap((row) => row.upsellIds));
  const requestLevel = [...new Set(first.upsellIds)].filter((id) => scopeOf(id) === "request" && !elsewhere.has(id));
  const shared = new Set(requestLevel);
  return { requestLevel, perRoom: rows.map((row) => row.upsellIds.filter((id) => !shared.has(id))) };
}

/** Услуги номеров для записи: услуги всей заявки ложатся в первый номер, каким бы он сейчас ни был */
export function withRequestServices<T extends { upsellIds: string[] }>(rooms: readonly T[], requestLevel: readonly string[]): T[] {
  return rooms.map((room, index) => (index === 0 ? { ...room, upsellIds: [...new Set([...room.upsellIds, ...requestLevel])] } : room));
}

/**
 * Услуги всей заявки — по одному разу в первом номере: где бы они ни стояли. Одно правило для черновика на странице и
 * для `POST /api/bookings` (пока вкладка открыта, владелец мог сменить признак, и услуга окажется в каждом номере). Остальные
 * услуги и их порядок не меняются; неизвестный `id` не трогается: его отклонит проверка заявки.
 */
export function requestServicesToFirstRoom(lists: readonly (readonly string[])[], isRequestLevel: (id: string) => boolean): string[][] {
  const [first, ...others] = lists;
  if (!first) return [];
  const moved = new Set(others.flatMap((list) => list.filter(isRequestLevel)).filter((id) => !first.includes(id)));
  return [[...first, ...moved], ...others.map((list) => list.filter((id) => !isRequestLevel(id)))];
}

/** То же для номеров заявки с сайта: что `POST /api/bookings` записывает */
export function guestRequestRooms<T extends { upsellIds: string[] }>(rooms: readonly T[], isRequestLevel: (id: string) => boolean): T[] {
  const lists = requestServicesToFirstRoom(rooms.map((room) => room.upsellIds), isRequestLevel);
  return rooms.map((room, index) => ({ ...room, upsellIds: lists[index] }));
}

export interface RequestServicesView {
  /** `amount: null` — сумму не отделить: цены менялись после приёма, она внутри суммы первого номера */
  requestLevel: { id: string; amount: number | null }[];
  rooms: {
    serviceIds: string[];
    amount: number;
    /** В `amount` входят услуги всей заявки: первый номер, когда их сумму не отделить */
    includesRequestLevel: boolean;
  }[];
}

/**
 * Разбивка для показа. Снимка цены услуги в заявке нет, поэтому её сумма считается по текущим ценам, и только если
 * пересчёт первой строки совпал с записанной суммой; иначе сумму услуги не называем. Известное ограничение: если цены
 * изменились так, что итог первой строки случайно совпал (номер дороже на столько же, на сколько услуга дешевле),
 * слагаемые будут по новым ценам. Сумма показанных строк всегда равна сумме заявки. Второй арифметики нет: lib/pricing.ts.
 */
export function requestServicesView(
  rows: readonly { roomId: string; guests: number; upsellIds: readonly string[]; totalPrice: number }[],
  nights: number,
  lookup: { service: (id: string) => ServiceRecord | undefined; roomPrice: (roomId: string) => number | undefined }
): RequestServicesView {
  const { requestLevel, perRoom } = splitRequestServices(rows, (id) => lookup.service(id)?.bookingScope);
  const amounts = requestLevelAmounts(rows[0], requestLevel, nights, lookup);
  const separated = amounts ? [...amounts.values()].reduce((sum, amount) => sum + amount, 0) : 0;
  return {
    requestLevel: requestLevel.map((id) => ({ id, amount: amounts?.get(id) ?? null })),
    rooms: rows.map((row, index) => ({
      serviceIds: perRoom[index],
      amount: index === 0 ? row.totalPrice - separated : row.totalPrice,
      includesRequestLevel: index === 0 && requestLevel.length > 0 && amounts === null,
    })),
  };
}

function requestLevelAmounts(
  first: { roomId: string; guests: number; upsellIds: readonly string[]; totalPrice: number } | undefined,
  requestLevel: readonly string[],
  nights: number,
  lookup: { service: (id: string) => ServiceRecord | undefined; roomPrice: (roomId: string) => number | undefined }
): Map<string, number> | null {
  if (!first || requestLevel.length === 0) return null;
  const pricePerNight = lookup.roomPrice(first.roomId);
  const services = first.upsellIds.map(lookup.service);
  if (pricePerNight === undefined || services.some((service) => !service)) return null;
  const lines = calculateBreakdown({ pricePerNight, nights, guests: first.guests, services: services as ServiceRecord[] });
  if (lines.reduce((sum, line) => sum + line.amount, 0) !== first.totalPrice) return null;
  return new Map(requestLevel.map((id) => [id, lines.find((line) => line.serviceId === id)?.amount ?? 0]));
}

/** «Трансфер — 1 800 ₽», «Парковка — бесплатно», «Трансфер» (суммы нет) */
export function requestServiceLabel(name: string, amount: number | null, formatPrice: (value: number) => string): string {
  if (amount === null) return name;
  return `${name} — ${amount === 0 ? "бесплатно" : formatPrice(amount)}`;
}

/** Подпись к сумме первого номера, когда услуги всей заявки от неё не отделить */
export const INCLUDES_REQUEST_LEVEL = "с услугами для всей заявки";

export const REQUEST_LEVEL_TITLE = "Для всей заявки";
