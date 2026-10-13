/**
 * Адрес страницы категории номера (/rooms/<slug>) — задача 20, этап 6; тем же правилом — адрес
 * страницы расширенной услуги (/services/<slug>, C8). Модуль без зависимостей
 * от БД: им же пользуется редактор в браузере, чтобы показать адрес до сохранения.
 *
 * Адрес предлагается из названия транслитерацией, у черновика его можно исправить, публикация
 * его закрепляет (lib/db/rooms.ts). Уникальность проверяет база.
 */

export const SLUG_MAX_LENGTH = 60;

/** Латиница в нижнем регистре, цифры и одиночные дефисы между ними */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Адрес, когда из названия не получилось ни одной латинской буквы или цифры */
const FALLBACK_SLUG = "room";

// Простая таблица: адрес читается, а не повторяет ГОСТ. Необычное название владелец поправит
// до публикации.
const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

export function slugify(name: string, fallback: string = FALLBACK_SLUG): string {
  const latin = [...name.toLowerCase()].map((char) => CYRILLIC[char] ?? char).join("");
  const slug = latin
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/, "");
  return slug || fallback;
}

/** Первый свободный вариант: base, base-2, base-3… — с запасом под суффикс в пределе длины */
export function uniqueSlug(base: string, isTaken: (slug: string) => boolean): string {
  if (!isTaken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, SLUG_MAX_LENGTH - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!isTaken(candidate)) return candidate;
  }
}
