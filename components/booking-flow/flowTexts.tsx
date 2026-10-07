import type { ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { HotelContactText } from "@/components/booking/HotelContactText";
import { formatDateLong, nightsLabel, roomsWord, adultsWord, placesWord } from "@/components/booking/formatting";
import { MAX_STAY_NIGHTS, bookingHorizonEnd } from "@/lib/availability";
import { hotelToday } from "@/lib/dates";
import type { AddBlock, RoomsIssue } from "@/lib/bookingDraft";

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
