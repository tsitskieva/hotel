/**
 * Подборка категорий из каталога `/rooms` — «эти варианты мне интересны», а не выбранные номера:
 * на `/booking` счётчик каждой категории всё равно начинается с 0. Чистые правила без React и
 * хранилища: один формат для адреса `/booking` (`shortlist=standard,suite`) и для
 * `sessionStorage` каталога, поэтому их читает одна функция.
 *
 * Подборка не хранится в базе и не переживает вкладку. Неизвестные `id` здесь не отсеиваются —
 * что есть в продаже, решает страница по своему списку категорий.
 */

/** Технический предел длины подборки — защита адреса от мусора, а не продуктовый лимит */
export const MAX_SHORTLIST = 50;

/** `id` категории: конфиговые (`standard`) и созданные в админке (`room_<hex>`) */
const CATEGORY_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Строка `a,b,c` → список без мусора и повторов, в исходном порядке */
export function parseShortlist(value: string | null | undefined): string[] {
  if (!value) return [];
  const ids: string[] = [];
  for (const part of value.split(",")) {
    const id = part.trim();
    if (!CATEGORY_ID.test(id) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= MAX_SHORTLIST) break;
  }
  return ids;
}

/**
 * Список → `a,b,c`. Запятая не кодируется: `id` проверены тем же правилом, что при чтении,
 * в них нет символов, которым нужно кодирование, — адрес остаётся читаемым.
 */
export function serializeShortlist(ids: readonly string[]): string {
  return parseShortlist(ids.join(",")).join(",");
}

/** Добавить или убрать категорию: повторное нажатие на выбранное убирает её */
export function toggleShortlist(ids: readonly string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((current) => current !== id);
  if (!CATEGORY_ID.test(id) || ids.length >= MAX_SHORTLIST) return [...ids];
  return [...ids, id];
}

/**
 * Категории из подборки — первыми, остальные — следом в порядке `rooms`, как были. Подборка
 * идёт в порядке `pickedOrder` (страница передаёт канонический порядок каталога «Рекомендуемые»),
 * а не в порядке кликов и не по сортировке, которую гость выбрал на `/rooms`. `pickedOrder` —
 * те же категории, что `rooms`, в другом порядке; по умолчанию — порядок `rooms`.
 */
export function orderByShortlist<T extends { id: string }>(
  rooms: readonly T[],
  shortlist: readonly string[],
  pickedOrder: readonly T[] = rooms
): T[] {
  const picked = new Set(shortlist);
  return [...pickedOrder.filter((room) => picked.has(room.id)), ...rooms.filter((room) => !picked.has(room.id))];
}
