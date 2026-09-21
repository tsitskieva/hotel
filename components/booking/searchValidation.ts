import { siteConfig } from "@/config/site.config";
import { hotelToday } from "@/lib/dates";

/** Сколько гостей вообще можно разместить в одном номере — бронь на несколько
 *  номеров система не поддерживает, поэтому это жёсткий предел формы. */
export const MAX_ROOM_CAPACITY = Math.max(...siteConfig.rooms.map((room) => room.capacity));

export interface SearchValues {
  checkIn: string | null;
  checkOut: string | null;
  adults: number;
  children: number;
}

/** Ключ ошибки = поле, на которое переводится фокус. Порядок здесь = порядок проверок. */
export type SearchField = "checkIn" | "checkOut" | "guests";

export type SearchErrors = Partial<Record<SearchField, string>>;

export function validateSearch({ checkIn, checkOut, adults, children }: SearchValues): SearchErrors {
  const errors: SearchErrors = {};

  // Прошедшая дата — относительно «сегодня» ОТЕЛЯ, а не часов браузера гостя: гость из
  // Владивостока в 2 ночи не должен получать отказ на дату, которая по месту ещё
  // сегодняшняя, — и наоборот. Тот же предел проверяет сервер (notBefore в quoteStay).
  if (!checkIn) {
    errors.checkIn = "Укажите дату заезда";
  } else if (checkIn < hotelToday()) {
    errors.checkIn = "Дата заезда не может быть в прошлом";
  }

  if (!checkOut) {
    errors.checkOut = "Укажите дату выезда";
  } else if (checkIn && checkOut <= checkIn) {
    errors.checkOut = "Дата выезда должна быть позже даты заезда";
  }

  if (adults < 1) {
    errors.guests = "Нужен хотя бы один взрослый";
  } else if (adults + children > MAX_ROOM_CAPACITY) {
    errors.guests = `В одном номере размещаем до ${MAX_ROOM_CAPACITY} гостей — напишите нам, подберём несколько номеров`;
  }

  return errors;
}

export const SEARCH_FIELD_ORDER: SearchField[] = ["checkIn", "checkOut", "guests"];

export function firstInvalidField(errors: SearchErrors): SearchField | null {
  return SEARCH_FIELD_ORDER.find((field) => errors[field]) ?? null;
}
