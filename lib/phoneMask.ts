/**
 * Маска телефона «+7 (999) 999-99-99» — чистая логика без React и без библиотеки разбора номеров,
 * поэтому её читают поле ввода (components/ui/PhoneInput.tsx), редакторы админки и проверка
 * (`npm run check:field-input`).
 *
 * Значение поля — строка в маске («+7 (900) 123-45-67») либо пустая: префикс «+7 (» без цифр
 * значением не считается. Формат маски разбирается сервером тем же правилом, что и любой другой
 * вид записи номера (lib/phone.ts), поэтому контракт API и хранения маска не меняет.
 *
 * Поддерживается только код страны +7: выбора страны нет.
 */

export const PHONE_PREFIX = "+7 (";
export const PHONE_PLACEHOLDER = "+7 (000) 000-00-00";
/** Цифр номера после +7 */
export const PHONE_NATIONAL_LENGTH = 10;

const digitsOf = (text: string) => text.replace(/\D/g, "");

/** Цифры номера после +7 в показанном значении (маска начинается с префикса) */
export function phoneNationalDigits(display: string): string {
  return display.startsWith(PHONE_PREFIX) ? digitsOf(display.slice(PHONE_PREFIX.length)) : "";
}

/** Маска по цифрам номера; без цифр — пустая строка (префикс без цифр значением не считается) */
export function formatPhone(national: string): string {
  if (!national) return "";
  let text = `${PHONE_PREFIX}${national.slice(0, 3)}`;
  if (national.length > 3) text += `) ${national.slice(3, 6)}`;
  if (national.length > 6) text += `-${national.slice(6, 8)}`;
  if (national.length > 8) text += `-${national.slice(8, 10)}`;
  return text;
}

/** Позиция курсора сразу после k-й цифры номера (k = 0 — перед первой цифрой, сразу после префикса) */
export function caretAfterDigits(formatted: string, k: number): number {
  if (k <= 0 || !formatted) return PHONE_PREFIX.length;
  let seen = 0;
  for (let index = PHONE_PREFIX.length; index < formatted.length; index += 1) {
    if (/\d/.test(formatted[index])) {
      seen += 1;
      if (seen === k) return index + 1;
    }
  }
  return formatted.length;
}

/** Сколько цифр номера стоит левее позиции в показанном значении */
function digitsBefore(display: string, position: number): number {
  if (position <= PHONE_PREFIX.length || !display.startsWith(PHONE_PREFIX)) return 0;
  return digitsOf(display.slice(PHONE_PREFIX.length, position)).length;
}

/**
 * Текст — целый номер с кодом страны: 11 цифр, первая 7 или 8 («+7 900…», «7 900…», «8 (900)…»).
 * Возвращает 10 цифр номера. Десять цифр без кода — не «целый номер»: это обычный набор цифр.
 */
function wholeWithCountryCode(text: string): string | null {
  const digits = digitsOf(text);
  return digits.length === PHONE_NATIONAL_LENGTH + 1 && (digits[0] === "7" || digits[0] === "8") ? digits.slice(1) : null;
}

export interface PhoneEdit {
  /** Значение поля: маска или пустая строка */
  value: string;
  /** Где поставить курсор в показанном значении (при пустом значении показан префикс) */
  caret: number;
}

function result(national: string, digitCaret: number): PhoneEdit {
  const value = formatPhone(national);
  return { value, caret: caretAfterDigits(value || PHONE_PREFIX, digitCaret) };
}

function commonPrefix(a: string, b: string): number {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
}

function commonSuffix(a: string, b: string): number {
  let index = 0;
  while (index < a.length && index < b.length && a[a.length - 1 - index] === b[b.length - 1 - index]) index += 1;
  return index;
}

/**
 * Правка в поле (событие input): ввод, удаление, замена выделения, автозаполнение.
 *
 * `prev` — то, что было показано, `next` — что стало в поле после правки браузера, `caret` — курсор после неё.
 * null — правка отклонена (лишняя цифра): поле остаётся как было.
 *
 * Лишние цифры не принимаются, а не обрезаются с конца: вставка цифры в полный номер отклоняется целиком,
 * иначе последняя цифра пропала бы молча.
 */
export function applyPhoneInput(prev: string, next: string, caret: number, inputType = ""): PhoneEdit | null {
  const prevNational = phoneNationalDigits(prev);

  // Автозаполнение и правка, после которой в поле целый номер («+7 …», «8 …», «79…»)
  // (если цифры не изменились, а убран лишь знак маски, это удаление скобки/дефиса — оно разбирается ниже)
  const whole = wholeWithCountryCode(next);
  if (whole && digitsOf(next) !== `7${prevNational}`) {
    const typed = next.trimStart().startsWith("+7");
    const before = typed ? Math.max(0, digitsOf(next.slice(0, caret)).length - 1) : whole.length;
    return result(whole, Math.min(before, whole.length));
  }

  // Прежнее значение не в маске (старая запись): правка заменяет его целиком теми цифрами, что остались
  if (prev && !prev.startsWith(PHONE_PREFIX)) {
    const national = digitsOf(next);
    return national.length > PHONE_NATIONAL_LENGTH ? null : result(national, national.length);
  }

  // Где именно изменилась строка: общее начало и общий конец, конец привязан к курсору
  const tail = Math.min(commonSuffix(prev, next), next.length - caret);
  const head = Math.min(commonPrefix(prev, next), prev.length - tail, next.length - tail);
  const removedFrom = digitsBefore(prev, head);
  const removedTo = digitsBefore(prev, prev.length - tail);
  const inserted = digitsOf(next.slice(head, next.length - tail));

  // Backspace/Delete удалили только знак маски (скобку, пробел, дефис) — удаляем соседнюю цифру
  if (!inserted && removedFrom === removedTo) {
    const removedSomething = prev.length - tail > head;
    if (!removedSomething) return result(prevNational, removedFrom);
    if (inputType.includes("Forward")) {
      if (removedTo >= prevNational.length) return result(prevNational, removedTo);
      return result(prevNational.slice(0, removedTo) + prevNational.slice(removedTo + 1), removedTo);
    }
    if (removedFrom === 0) return result(prevNational, 0);
    return result(prevNational.slice(0, removedFrom - 1) + prevNational.slice(removedTo), removedFrom - 1);
  }

  const national = prevNational.slice(0, removedFrom) + inserted + prevNational.slice(removedTo);
  if (national.length > PHONE_NATIONAL_LENGTH) return null;
  return result(national, removedFrom + inserted.length);
}

/**
 * Вставка из буфера. Целый номер с кодом страны (+7…, 7…, 8…) заменяет значение; остальное — набор цифр,
 * который встаёт на место выделения. Не помещается в десять цифр или цифр нет — вставка отклоняется (null),
 * слишком длинный номер никогда не становится валидным молча.
 */
export function applyPhonePaste(prev: string, text: string, selectionStart: number, selectionEnd: number): PhoneEdit | null {
  const whole = wholeWithCountryCode(text);
  if (whole) return result(whole, whole.length);

  const trimmed = text.trim();
  const pasted = trimmed.startsWith("+7") ? digitsOf(trimmed).slice(1) : digitsOf(trimmed);
  if (!pasted) return null;

  const prevNational = phoneNationalDigits(prev);
  const from = digitsBefore(prev, selectionStart);
  const to = digitsBefore(prev, selectionEnd);
  const national = prevNational.slice(0, from) + pasted + prevNational.slice(to);
  if (national.length > PHONE_NATIONAL_LENGTH) return null;
  return result(national, from + pasted.length);
}

/**
 * Сохранённый номер → значение поля в маске. Номер не +7 (старая запись) остаётся как есть: показывать
 * его в маске значило бы исказить цифры. Пустой — пустая строка.
 */
export function toPhoneMask(stored: string | null | undefined): string {
  const text = (stored ?? "").trim();
  if (!text) return "";
  const digits = digitsOf(text);
  if (digits.length === PHONE_NATIONAL_LENGTH + 1 && (digits[0] === "7" || digits[0] === "8") && (!text.startsWith("+") || digits[0] === "7")) {
    return formatPhone(digits.slice(1));
  }
  if (digits.length === PHONE_NATIONAL_LENGTH && !text.startsWith("+")) return formatPhone(digits);
  return text;
}

/** Значение не в маске: старая запись с чужим кодом страны, её поле показывает как есть */
export function isLegacyPhone(value: string): boolean {
  return value.trim() !== "" && !value.startsWith(PHONE_PREFIX);
}

export type PhoneProblem = "empty" | "incomplete";

/**
 * Что не так с номером в поле. `keep` — прежняя запись не в маске, которую владелец не менял: она остаётся
 * допустимой (сервер её принимает), иначе старую бронь иностранного гостя нельзя было бы сохранить.
 */
export function phoneProblem(value: string, options: { required?: boolean; keep?: string } = {}): PhoneProblem | null {
  if (options.keep && value === options.keep && isLegacyPhone(value)) return null;
  const length = phoneNationalDigits(value).length;
  if (length === 0) return options.required ? "empty" : null;
  return length < PHONE_NATIONAL_LENGTH ? "incomplete" : null;
}
