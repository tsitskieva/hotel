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

/**
 * Проверка сразу после выбора: пока выбрана одна дата (или ни одной), ошибки нет — гость в процессе выбора; ошибка появляется,
 * только когда диапазон выбран целиком и не годится. Отсутствие обязательных дат проверяет попытка поиска (`validateSearch`).
 * Правила дат те же, что у поиска, — новых нет.
 */
export function validateCompletedRange(values: SearchValues): SearchErrors {
  return values.checkIn && values.checkOut ? validateSearch(values) : {};
}

/** Дети без взрослого состав не образуют; пустой выбор (0 и 0) — состав не выбран, и это нормально */
export function guestsProblem(counts: { adults: number; children: number }): boolean {
  return counts.adults < 1 && counts.children > 0;
}
