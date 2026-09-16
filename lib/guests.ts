import type { ContactType } from "@/types";

/**
 * Ключ, по которому разные брони узнаются как один гость. Гость и администратор пишут один и тот
 * же контакт по-разному: «+7 900 000-00-01», «8 900 000 00 01» и «9000000001» — один телефон,
 * «@Anna_M» и «anna_m» — один Telegram. Без нормализации постоянный гость выглядел бы новым.
 * Модуль без зависимостей от БД.
 */
export function normalizeContact(contactType: ContactType, contact: string): string {
  const trimmed = contact.trim();

  if (contactType === "phone") {
    let digits = trimmed.replace(/\D/g, "");
    // Российские номера: 8XXXXXXXXXX и XXXXXXXXXX (без кода страны) — то же, что 7XXXXXXXXXX
    if (digits.length === 11 && digits.startsWith("8")) digits = `7${digits.slice(1)}`;
    else if (digits.length === 10 && digits.startsWith("9")) digits = `7${digits}`;
    return digits || trimmed.toLowerCase();
  }

  return trimmed
    .toLowerCase()
    .replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//, "")
    .replace(/^@/, "");
}
