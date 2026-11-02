import { siteConfig } from "@/config/site.config";
import { adultsWord, childrenWord, formatDateLong, formatPrice, guestsGenitiveLabel, guestsWord, nightsLabel, roomsWord, servicesWord } from "@/components/booking/formatting";
import { MAX_STAY_NIGHTS, bookingHorizonEnd } from "@/lib/availability";
import { hotelToday } from "@/lib/dates";
import type { AddBlock, DraftState, PlacementStatus, RoomProblem } from "@/lib/bookingDraft";
import type { BookingService, ServiceSummaryLine } from "@/lib/bookingFlowTotals";
import { REQUEST_LEVEL_TITLE } from "@/lib/requestServices";

/**
 * Тексты страницы заявки для причин и проблем из `lib/bookingDraft.ts`. Само правило — там;
 * здесь только слова из конфига (`booking.flow`), склонённые числами.
 */

const flow = siteConfig.booking.flow;

type RejectedError = Extract<AddBlock, { code: "dates_rejected" }>["error"];

export function datesRejectedText(error: RejectedError): string {
  const texts = siteConfig.booking.unavailable.submit;
  if (error === "past_date") return texts.pastDate;
  if (error === "beyond_horizon") {
    const last = bookingHorizonEnd(hotelToday());
    return texts.beyondHorizon({ lastDateLabel: `${formatDateLong(last)} ${last.slice(0, 4)}` });
  }
  return texts.invalidDates({ nightsLabel: nightsLabel(MAX_STAY_NIGHTS) });
}

/** Подпись неактивной кнопки карточки: она сама называет причину */
export function addBlockLabel(block: AddBlock, count: number): string {
  const texts = flow.addBlocked;
  switch (block.code) {
    case "dates_rejected":
      return texts.datesRejected;
    case "checking":
      return texts.checking;
    case "check_failed":
      return texts.checkFailed;
    case "unknown_category":
      return texts.unknownCategory;
    case "no_guests":
      return texts.noGuests;
    case "adults_limit":
      return texts.adultsLimit;
    case "no_free":
      return count > 0 ? flow.card.noMoreFree : flow.card.noFree;
    case "free_limit":
      return flow.card.noMoreFree;
    case "max_rooms":
      return flow.card.maxRooms({ max: block.max, roomsLabel: roomsWord(block.max) });
  }
}

/**
 * «2 взрослых · 1 ребёнок» — только то, что не нулевое. `accusative` — после «уберите»: у единицы
 * винительный падеж одушевлённого другой («1 взрослого», «1 ребёнка»), у остальных чисел тот же.
 */
export function partsLabel(adults: number, children: number, accusative = false): string {
  const one = (n: number) => n % 10 === 1 && n % 100 !== 11;
  const adultsText = accusative && one(adults) ? "взрослого" : adultsWord(adults);
  const childrenText = accusative && one(children) ? "ребёнка" : childrenWord(children);
  return [adults > 0 ? `${adults} ${adultsText}` : null, children > 0 ? `${children} ${childrenText}` : null]
    .filter(Boolean)
    .join(" · ");
}

/** «2 взрослых, 1 ребёнок» — кто в номере или сколько гостей без номера: только не нулевое */
export function guestsShort(adults: number, children: number): string {
  return [adults > 0 ? `${adults} ${adultsWord(adults)}` : null, children > 0 ? `${children} ${childrenWord(children)}` : null].filter(Boolean).join(", ");
}

function roomProblemText(problem: RoomProblem, roomIndex: number): string {
  const index = roomIndex + 1;
  const texts = flow.banner;
  if (problem === "children_only") return texts.childrenOnly({ index });
  if (problem === "empty") return texts.emptyRoom({ index });
  return texts.overCapacity({ index });
}

/** Причина под главной кнопкой шага 1; `null` — можно продолжать. Порядок задаёт `placementStatus` */
export function placementReason(status: PlacementStatus, canAdd: boolean): string | null {
  const texts = flow.placement.blocked;
  switch (status.code) {
    case "no_dates":
      return texts.noDates;
    case "dates_rejected":
      return texts.datesRejected;
    case "checking":
      return texts.checking;
    case "check_failed":
      return texts.checkFailed;
    case "no_guests":
      return texts.noGuests;
    case "no_rooms":
      return texts.noRooms;
    case "over_free":
      return texts.overFree;
    case "too_many_rooms":
      return texts.tooManyRooms;
    case "capacity_short":
      return (canAdd ? texts.capacityShort : texts.capacityStuck)({ capacity: status.capacity, guestsLabel: guestsGenitiveLabel(status.need) });
    case "unplaced":
      return texts.unplaced({ partsLabel: guestsShort(status.adults, status.children) });
    case "room_problem":
      return roomProblemText(status.problem, status.roomIndex);
    case "ready":
      return null;
  }
}

export interface BannerText {
  title: string;
  text: string;
  tone: "action" | "ok";
}

/** Заголовок и пояснение плашки расселения. Тем же заголовком называет проблему «Ваша заявка» */
export function bannerText(status: PlacementStatus, state: DraftState, canAdd: boolean): BannerText | null {
  const texts = flow.banner;
  switch (status.code) {
    case "capacity_short": {
      const parts = { capacity: status.capacity, guestsLabel: guestsGenitiveLabel(status.need) };
      // Добавить номер нельзя (кончились свободные, взрослых или предел заявки) — не советуем то, чего не сделать
      const advice = !canAdd ? texts.capacityStuck(parts) : state.rooms.length > 1 ? texts.capacityMany(parts) : texts.capacityOne(parts);
      return { title: texts.capacityTitle, text: advice, tone: "action" };
    }
    case "unplaced": {
      const party = state.stay.party;
      return {
        title: texts.unplacedTitle({ partsLabel: guestsShort(status.adults, status.children) }),
        text: texts.unplacedText({ totalLabel: party ? guestsShort(party.adults, party.children) : "" }),
        tone: "action",
      };
    }
    case "room_problem":
      return { title: texts.checkTitle, text: roomProblemText(status.problem, status.roomIndex), tone: "action" };
    case "over_free":
      return { title: texts.checkTitle, text: flow.card.overFree({ selected: status.selected, free: status.free }), tone: "action" };
    case "too_many_rooms":
      return { title: texts.checkTitle, text: texts.tooManyRooms({ max: status.max }), tone: "action" };
    case "ready":
      return {
        title: texts.readyTitle,
        text: state.rooms.map((room, index) => texts.readyLine({ index: index + 1, guestsLabel: guestsShort(room.adults, room.children) })).join(" · "),
        tone: "ok",
      };
    default:
      return null;
  }
}

/** Расчёт услуги мелким шрифтом в сводке: «Все номера · 500 ₽ × 5 гостей × 4 ночи». Только подпись: сумма — из строк расчёта */
export function serviceLineDetail(line: ServiceSummaryLine, nights: number, totalRooms: number): string {
  const texts = flow.aside;
  const { service, guests, roomNumbers } = line;
  const scope = totalRooms <= 1 ? null : line.requestLevel ? REQUEST_LEVEL_TITLE : line.allRooms ? texts.allRooms : texts.someRooms({ numbersLabel: roomNumbers.join(", ") });
  const roomsCount = roomNumbers.length;
  const factors: string[] = [];
  if (service.price > 0) {
    if (service.unit === "per_person" || service.unit === "per_person_per_night") factors.push(`${guests} ${guestsWord(guests)}`);
    if (service.unit === "per_person_per_night" || service.unit === "per_night") factors.push(nightsLabel(nights));
    if ((service.unit === "once" || service.unit === "per_night") && roomsCount > 1) factors.push(`${roomsCount} ${roomsWord(roomsCount)}`);
  }
  const calc = factors.length > 0 ? [formatPrice(service.price), ...factors].join(" × ") : null;
  return [scope, calc].filter(Boolean).join(" · ");
}

/** Цена в строке услуги: «500 ₽» жирным и «с человека в сутки» обычным. Бесплатная — без единицы. «За номер» — разовая услуга номера */
export function servicePriceParts(service: Pick<BookingService, "price" | "unit" | "bookingScope">): { price: string; unit: string | null } {
  if (service.price === 0) return { price: flow.aside.free, unit: null };
  const units = flow.extras.unit;
  const unit = { per_person: units.perPerson, per_person_per_night: units.perPersonPerNight, per_night: units.perNight, once: service.bookingScope === "room" ? units.perRoom : null }[service.unit];
  return { price: formatPrice(service.price), unit };
}

/** Расчёт под выбранной услугой: «500 ₽ × 2 гостя × 4 ночи = 4 000 ₽». Сумма — готовая строка расчёта; разовой и бесплатной пояснять нечего */
export function serviceCalcLabel(service: Pick<BookingService, "price" | "unit">, amount: number, guests: number, nights: number): string | null {
  if (service.price === 0 || service.unit === "once") return null;
  const factors: string[] = [];
  if (service.unit === "per_person" || service.unit === "per_person_per_night") factors.push(`${guests} ${guestsWord(guests)}`);
  if (service.unit === "per_person_per_night" || service.unit === "per_night") factors.push(nightsLabel(nights));
  return `${[formatPrice(service.price), ...factors].join(" × ")} = ${formatPrice(amount)}`;
}

/** Подпись шапки категории: что выбрано, иначе «2 услуги · от 500 ₽» */
export function groupSummaryLabel(count: number, lowest: number | null, selectedNames: readonly string[]): string {
  const texts = flow.extras;
  if (selectedNames.length > 0) return texts.selected({ namesLabel: selectedNames.join(", ") });
  return texts.groupSummary({ countLabel: `${count} ${servicesWord(count)}`, priceLabel: lowest === null ? null : formatPrice(lowest) });
}
