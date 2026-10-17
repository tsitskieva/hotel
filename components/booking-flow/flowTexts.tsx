import type { ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { HotelContactText } from "@/components/booking/HotelContactText";
import { formatDateLong, nightsLabel, roomsWord, adultsWord, childrenWord, placesWord } from "@/components/booking/formatting";
import { MAX_STAY_NIGHTS, bookingHorizonEnd } from "@/lib/availability";
import { hotelToday } from "@/lib/dates";
import { distribution, guestsIssues, roomsIssues, type AddBlock, type DraftContext, type DraftState, type RoomsIssue } from "@/lib/bookingDraft";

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

/**
 * Причина заблокированного «+» — текст; метка `{phone}` становится ссылкой. `short` — для
 * карточки категории: подробное объяснение дат стоит один раз над списком, а не на каждой карточке.
 */
export function AddBlockText({ block, short = false }: { block: AddBlock; short?: boolean }): ReactNode {
  const texts = flow.addBlocked;
  switch (block.code) {
    case "no_dates":
      return texts.noDates;
    case "dates_rejected":
      return short ? texts.datesRejected : datesRejectedText(block.error);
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
      return texts.noFree;
    case "free_limit":
      return texts.freeLimit({ free: block.free, freeLabel: `${block.free} ${roomsWord(block.free)}` });
    case "max_rooms":
      return <HotelContactText text={texts.maxRooms({ max: block.max })} />;
  }
}

/**
 * Проблема шага «Номера» одной фразой — рядом с кнопкой, которая из-за неё не нажимается.
 * Проблемы наличия (даты, проверка) называет сама страница над списком, поэтому здесь у них
 * короткая форма; `over_free` подробно показан на карточке категории.
 */
export function roomsIssueText(
  issue: RoomsIssue,
  { guestsNeededLabel, roomName }: { guestsNeededLabel?: string; roomName?: (roomId: string) => string | undefined } = {}
): ReactNode {
  const summary = flow.summary;
  switch (issue.code) {
    case "no_dates":
      return flow.availability.noDates;
    case "dates_rejected":
      return datesRejectedText(issue.error);
    case "checking":
      return flow.availability.checking;
    case "check_failed":
      return flow.availability.failed;
    case "no_rooms":
      return guestsNeededLabel ? summary.need({ guestsLabel: guestsNeededLabel }) : summary.pickRooms;
    case "too_many_rooms":
      return summary.tooManyRooms({ max: issue.max });
    case "over_free": {
      const name = roomName?.(issue.roomId);
      return `${name ? `«${name}»: ` : ""}${flow.card.overFree({ selected: issue.selected, free: issue.free })}`;
    }
    case "no_guests":
      return summary.noGuestsReason;
    case "few_adults":
      return summary.fewAdults({
        adults: issue.adults,
        adultsLabel: `${issue.adults} ${adultsWord(issue.adults)}`,
        roomsLabel: `${issue.rooms} ${roomsWord(issue.rooms)}`,
      });
    case "capacity_short":
      return summary.short({ missingLabel: `${issue.missing} ${placesWord(issue.missing)}` });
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

/**
 * Короткая причина, по которой «Продолжить» на шаге «Размещение» недоступно, — первая по порядку
 * показа: наличие и выбор, затем конфликты, затем распределение гостей. `null` — можно продолжать.
 * `conflict` — реальный конфликт параметров (красным); иначе шаг просто не завершён (нейтрально).
 * Подробный текст проблемы стоит рядом с её блоком (карточка категории, заметка о конфликте,
 * распределение): здесь он не повторяется.
 */
export function placementBlock(state: DraftState, ctx: DraftContext): { text: string; conflict: boolean } | null {
  const texts = flow.placement.blocked;
  const rooms = roomsIssues(state, ctx);
  if (rooms.length > 0) {
    const first = rooms[0];
    switch (first.code) {
      case "no_dates":
        return { text: texts.noDates, conflict: false };
      case "dates_rejected":
        return { text: texts.datesRejected, conflict: true };
      case "checking":
        return { text: texts.checking, conflict: false };
      case "check_failed":
        return { text: texts.checkFailed, conflict: true };
      case "no_rooms":
        return { text: state.stay.party ? texts.noRooms : texts.noGuests, conflict: false };
      case "no_guests":
        return { text: texts.noGuests, conflict: false };
      case "over_free":
        return { text: texts.overFree, conflict: true };
      case "too_many_rooms":
        return { text: texts.tooManyRooms, conflict: true };
      case "few_adults":
        return { text: texts.fewAdults, conflict: true };
      case "capacity_short":
        return { text: texts.capacityShort, conflict: true };
    }
  }
  const first = guestsIssues(state, ctx)[0];
  if (!first) return null;
  if (first.code === "remaining") {
    const left = distribution(state);
    return left.remainingAdults < 0 || left.remainingChildren < 0
      ? { text: texts.excess, conflict: true }
      : { text: texts.remaining({ partsLabel: partsLabel(Math.max(0, left.remainingAdults), Math.max(0, left.remainingChildren)) }), conflict: false };
  }
  return first.code === "room_no_adult" ? { text: texts.roomNoAdult, conflict: false } : { text: texts.roomOverCapacity, conflict: true };
}
