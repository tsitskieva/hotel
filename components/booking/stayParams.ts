import type { Party } from "@/lib/bookingDraft";

/** Параметры поиска в адресе — их несут ссылки между главной, каталогом и страницами номеров */
export const STAY_PARAM_KEYS = ["checkIn", "checkOut", "adults", "children"] as const;

/**
 * Поиск из адреса текущей страницы — в момент клика, а не при отрисовке: адрес дописывает
 * BookingUrlWriter через history.replaceState, и читать его нужно свежим. Пусто — поиска нет.
 */
export function currentStayQuery(): string {
  const current = new URLSearchParams(window.location.search);
  const carried = new URLSearchParams();
  for (const key of STAY_PARAM_KEYS) {
    const value = current.get(key);
    if (value) carried.set(key, value);
  }
  return carried.toString();
}

export interface StayParams {
  checkIn: string | null;
  checkOut: string | null;
  /** Состав гостей, если гость его выбрал; без него в ссылке только даты */
  party?: Party | null;
}

/**
 * Даты (и состав гостей, если он выбран) в виде query-строки — общий формат для ссылок между
 * главной, каталогом и страницами номеров. Его же читает BookingUrlSync в BookingProvider, поэтому
 * переход по такой ссылке восстанавливает поиск и сразу запускает проверку занятости.
 *
 * Без полной пары дат параметров нет вовсе: одно число гостей не описывает поиск,
 * а «половина» дат сделала бы ссылку неисполнимой. Гости в ссылку попадают только из явного
 * выбора: поиск по датам не обрастает `adults=1&children=0`.
 */
export function stayQuery({ checkIn, checkOut, party }: StayParams): string {
  if (!checkIn || !checkOut) return "";

  const params = new URLSearchParams();
  params.set("checkIn", checkIn);
  params.set("checkOut", checkOut);
  if (party) {
    params.set("adults", String(party.adults));
    params.set("children", String(party.children));
  }
  return params.toString();
}

/** Тот же путь с сохранением поиска: withStay("/rooms/suite", stay) */
export function withStay(path: string, stay: StayParams): string {
  const query = stayQuery(stay);
  return query ? `${path}?${query}` : path;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Есть ли в адресе (произвольном источнике параметров — текущий URL или ссылка на переход)
 * полная пара дат заезда/выезда. Общая проверка для BookingUrlSync (подставляет даты в
 * состояние формы) и DirectBookingForm (решает, открывать ли календарь по `#booking`
 * автоматически, — см. задачу 15): обе стороны обязаны видеть «есть ли даты» одинаково,
 * иначе форма на миг считает даты пустыми, хотя они уже есть в адресе, и раскрывает календарь
 * поверх списка вариантов, который появится мгновением позже.
 */
export function hasStayDatesInSearch(params: Pick<URLSearchParams, "get">): boolean {
  const checkIn = params.get("checkIn");
  const checkOut = params.get("checkOut");
  return (
    checkIn !== null &&
    checkOut !== null &&
    ISO_DATE.test(checkIn) &&
    ISO_DATE.test(checkOut) &&
    checkIn < checkOut
  );
}
