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
  adults: number;
  children: number;
}

/**
 * Даты и гости в виде query-строки — общий формат для ссылок между главной, каталогом
 * и страницами номеров. Его же читает BookingUrlSync в BookingProvider, поэтому переход
 * по такой ссылке восстанавливает поиск и сразу запускает проверку занятости.
 *
 * Без полной пары дат параметров нет вовсе: одно число гостей не описывает поиск,
 * а «половина» дат сделала бы ссылку неисполнимой.
 */
export function stayQuery({ checkIn, checkOut, adults, children }: StayParams): string {
  if (!checkIn || !checkOut) return "";

  const params = new URLSearchParams();
  params.set("checkIn", checkIn);
  params.set("checkOut", checkOut);
  params.set("adults", String(adults));
  params.set("children", String(children));
  return params.toString();
}

/** Тот же путь с сохранением поиска: withStay("/rooms/suite", stay) */
export function withStay(path: string, stay: StayParams): string {
  const query = stayQuery(stay);
  return query ? `${path}?${query}` : path;
}
