import { addDay } from "@/lib/availability";
import { hotelDateOf } from "@/lib/dates";
import { requestHoldExpired } from "@/lib/roomHold";
import type { BookingRecord, BookingStatus, ResolvedRoom } from "@/types";

/**
 * Шахматка: раскладка броней по «дорожкам» — местам внутри типа номера.
 *
 * Брони не привязаны к конкретному номеру, поэтому дорожки вычисляются при каждом рендере
 * жадной упаковкой: брони по дате заезда, каждая — в первую дорожку, где предыдущая бронь уже
 * выехала. Для интервалов это оптимально: дорожек нужно ровно столько, сколько броней
 * пересекаются в самую загруженную ночь, — то же правило, по которому принимаются брони
 * (lib/availability.ts). Бронь, для которой дорожки не нашлось, — реальное перебронирование
 * (например, в старых данных); она попадает в отдельную строку, а не пропадает молча.
 *
 * Дорожка — не физический номер: при появлении новой брони гость может «переехать» в соседнюю
 * строку. Номер 1 в шахматке — это «одно из мест этого типа», а не комната 101.
 */

/**
 * Какие брони видны в шахматке: ожидаемые, живущие и уже выехавшие (контекст прошлых дней).
 * Список задан здесь целиком и намеренно не собирается из занимающих номер (lib/roomHold.ts):
 * шахматка показывает работу администратора, а не занятость. Бронь, отпустившая номер,
 * из сетки исчезать не должна. Порядок значим — по нему строится легенда над шахматкой.
 * Закрытых отказом, отменой и неявкой здесь нет: их работа закончена, в сетке им делать нечего.
 */
export const CHESSBOARD_STATUSES: readonly BookingStatus[] = [
  "pending",
  "confirmed",
  "checked_in",
  "checked_out",
];

export interface ChessboardBar {
  booking: BookingRecord;
  /** Фактический период на шахматке [start, end): у раннего выезда end — дата выезда */
  start: string;
  end: string;
  /**
   * Заявка с истёкшим сроком удержания: остаётся в сетке, но номер уже отпустила
   * (раздел 9.1). Считается один раз здесь, на сервере: браузер администратора не должен
   * считать это по своим часам — иначе разметка после гидратации разойдётся с серверной.
   */
  holdExpired: boolean;
  /**
   * Позиция этой строки среди всех номеров её заявки и их общее число (задача 11, этап 2) —
   * «номер 2 из 3» в подсказке и для скринридера. total === 1 у обычной одиночной заявки.
   * Считается из уже полученных `bookings`: у всех строк заявки общие даты, поэтому период
   * шахматки либо включает их все, либо ни одной — искать в базе отдельно не нужно.
   */
  roomPosition: { index: number; total: number };
}

export interface ChessboardRoomType {
  room: ResolvedRoom;
  /** unitsCount дорожек; пустая дорожка — свободное место на весь период */
  lanes: ChessboardBar[][];
  /** Брони сверх вместимости типа — тоже по дорожкам, чтобы пересекающиеся не накладывались */
  overflow: ChessboardBar[][];
  /**
   * Сколько мест занято в каждый день из `days` (включая переполнение). Просроченные
   * заявки сюда не входят: число под названием типа — это занятость, а заявка,
   * отпустившая номер, его не занимает. Иначе администратор видел бы 0 свободных там,
   * где сайт уже принимает заявки, и шахматка разошлась бы с дашбордом.
   */
  occupied: number[];
}

/**
 * Период брони на шахматке. Выехавший раньше срока гость занимает номер только до дня
 * фактического выезда — дальше номер свободен (так же считает проверка свободных мест).
 */
export function effectiveRange(booking: BookingRecord): { start: string; end: string } {
  if (booking.status !== "checked_out" || !booking.checkedOutAt) {
    return { start: booking.checkIn, end: booking.checkOut };
  }
  // Дата фактического выезда — по времени отеля: выезд в 00:30 по месту при сервере в UTC
  // иначе попал бы в предыдущие сутки и полоса в шахматке кончилась бы на день раньше
  const departed = hotelDateOf(new Date(`${booking.checkedOutAt.replace(" ", "T")}Z`));
  // Хотя бы одна ночь: заехал и выехал в один день — всё равно был в номере
  const end = departed < booking.checkOut ? departed : booking.checkOut;
  return { start: booking.checkIn, end: end > booking.checkIn ? end : addDay(booking.checkIn) };
}

/**
 * @param bookings брони, пересекающие период `days` (любые статусы — лишние отфильтруются)
 * @param days     дни шахматки подряд, ГГГГ-ММ-ДД
 * @param now      момент, на который проверяются сроки удержания заявок
 */
export function buildChessboard(
  rooms: ResolvedRoom[],
  bookings: BookingRecord[],
  days: string[],
  now: Date = new Date()
): ChessboardRoomType[] {
  const first = days[0];
  const afterLast = days.length > 0 ? addDay(days[days.length - 1]) : first;

  // Позиция «номер k из N» — по всем переданным строкам заявки разом, а не по одному типу
  // номера: у заявки могут быть номера разных категорий, и её видно целиком независимо от
  // фильтра по типу номера на странице (lib/db/bookings.ts возвращает все строки периода).
  const byRequest = new Map<number, BookingRecord[]>();
  for (const booking of bookings) {
    const group = byRequest.get(booking.requestId);
    if (group) group.push(booking);
    else byRequest.set(booking.requestId, [booking]);
  }
  for (const group of byRequest.values()) group.sort((a, b) => a.id - b.id);

  function roomPositionOf(booking: BookingRecord): { index: number; total: number } {
    const group = byRequest.get(booking.requestId)!;
    return { index: group.findIndex((b) => b.id === booking.id) + 1, total: group.length };
  }

  const bars: ChessboardBar[] = bookings
    .filter((b) => CHESSBOARD_STATUSES.includes(b.status))
    .map((booking) => ({
      booking,
      ...effectiveRange(booking),
      holdExpired: requestHoldExpired(booking, now),
      roomPosition: roomPositionOf(booking),
    }))
    .filter((bar) => bar.start < afterLast && bar.end > first)
    .sort((a, b) => (a.start === b.start ? a.booking.id - b.booking.id : a.start < b.start ? -1 : 1));

  return rooms.map((room) => {
    const lanes: ChessboardBar[][] = Array.from({ length: room.unitsCount }, () => []);
    const overflow: ChessboardBar[][] = [];
    const fits = (lane: ChessboardBar[], bar: ChessboardBar) =>
      lane.length === 0 || lane[lane.length - 1].end <= bar.start;

    for (const bar of bars) {
      if (bar.booking.roomId !== room.id) continue;
      const lane = lanes.find((l) => fits(l, bar)) ?? overflow.find((l) => fits(l, bar));
      if (lane) lane.push(bar);
      else overflow.push([bar]);
    }

    const placed = [...lanes, ...overflow].flat();
    const occupied = days.map(
      (day) =>
        placed.filter((bar) => !bar.holdExpired && bar.start <= day && day < bar.end).length
    );

    return { room, lanes, overflow, occupied };
  });
}

/** Дни шахматки: `count` дней подряд начиная с `from` */
export function chessboardDays(from: string, count: number): string[] {
  const days = [from];
  while (days.length < count) days.push(addDay(days[days.length - 1]));
  return days;
}
