/**
 * Заявка, запомненная в браузере гостя — раздел 9 файла состояния проекта.
 *
 * Email не собирается, писем нет: закрыв вкладку, гость теряет ссылку на свою заявку.
 * Поэтому она остаётся в самом браузере, и при следующем заходе сайт напоминает о ней
 * (components/booking/RequestReminder.tsx).
 *
 * Хранится ровно одна, последняя: заявок у гостя обычно одна, а список из них превратил бы
 * ненавязчивое напоминание в отдельный интерфейс, которого задача не просила.
 *
 * Всё обёрнуто в try/catch: в приватном окне и при запрещённых данных сайта обращение к
 * localStorage бросает исключение. Без данных браузера сайт обязан работать как раньше —
 * напоминание просто не появится.
 */

import { isGuestToken } from "@/lib/guestLink";

const KEY = "hotel.request";

export interface RememberedRequest {
  /** Номер заявки — его видно в напоминании */
  id: number;
  /** Токен заявки; адреса страницы и проверки собирает lib/guestLink.ts */
  token: string;
}

function isRemembered(value: unknown): value is RememberedRequest {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<RememberedRequest>;
  // Форма токена проверяется тем же правилом, что и на сервере: в хранилище мог остаться
  // мусор или чужая запись, а из неё получилась бы ссылка неизвестно куда
  return typeof entry.id === "number" && typeof entry.token === "string" && isGuestToken(entry.token);
}

export function rememberRequest(entry: RememberedRequest): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(entry));
  } catch {
    // Хранилище недоступно — напоминания не будет, но заявка отправлена и ссылка на экране
  }
}

export function readRememberedRequest(): RememberedRequest | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRemembered(parsed)) {
      forgetRequest();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function forgetRequest(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Нечего забывать
  }
}
