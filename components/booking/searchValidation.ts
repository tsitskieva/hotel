import { hotelToday } from "@/lib/dates";

export interface SearchValues {
  checkIn: string | null;
  checkOut: string | null;
}

/** Ключ ошибки = поле, на которое переводится фокус. Порядок здесь = порядок проверок. */
export type SearchField = "checkIn" | "checkOut";

export type SearchErrors = Partial<Record<SearchField, string>>;

export function validateSearch({ checkIn, checkOut }: SearchValues): SearchErrors {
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

  return errors;
}

export const SEARCH_FIELD_ORDER: SearchField[] = ["checkIn", "checkOut"];

export function firstInvalidField(errors: SearchErrors): SearchField | null {
  return SEARCH_FIELD_ORDER.find((field) => errors[field]) ?? null;
}
