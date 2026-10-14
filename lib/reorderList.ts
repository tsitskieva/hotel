/**
 * Перестановка в списке порядка — одна на «↑/↓» и перетаскивание (экран «Страница „Услуги“»): оба пути
 * отдают на сервер один и тот же список, поэтому дают одинаковый результат.
 */

/** Список с элементом с места `from`, перенесённым на место `to`; null — если переносить некуда */
export function moveTo(ids: string[], from: number, to: number): string[] | null {
  if (from < 0 || from >= ids.length || to < 0 || to >= ids.length || to === from) return null;
  const next = [...ids];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Сдвиг на одно место вверх (−1) или вниз (+1) — кнопки ↑/↓ */
export function moveBy(ids: string[], index: number, delta: -1 | 1): string[] | null {
  return moveTo(ids, index, index + delta);
}

/**
 * Список в порядке `ids`: элементы, которых нет в `ids` (например, пришли, пока шёл перенос), остаются в конце, а
 * идентификаторов, которых в списке уже нет, — нет. Нужна черновикам, куда элементы добавляются асинхронно (загрузка фото).
 */
export function reorderByIds<T>(items: readonly T[], ids: readonly string[], idOf: (item: T) => string): T[] {
  const byId = new Map(items.map((item) => [idOf(item), item]));
  const ordered = ids.flatMap((id) => byId.get(id) ?? []);
  const known = new Set(ids);
  return [...ordered, ...items.filter((item) => !known.has(idOf(item)))];
}
