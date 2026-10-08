import type { Room } from "@/types";

/**
 * Канонический порядок категорий «Рекомендуемые» — ручная настройка отеля, а не скрытый алгоритм:
 * «Приоритет в рекомендациях» (`sortPriority`) в админке «Номера и цены». Один порядок для всех,
 * кому нужен порядок отеля: главная (первые три), подборка на `/booking`, список в админке.
 *
 *  1. категория с `sortPriority` — раньше категории без него;
 *  2. меньший `sortPriority` — раньше большего;
 *  3. без приоритета и при равном — входной порядок (у `lib/rooms.ts` это `sort_order`).
 *
 * Без дат, наличия и выбора гостя: сортировка каталога `/rooms` — отдельная функция каталога, она
 * может опираться на этот порядок, но её правка сюда не доходит. Входной массив не меняется.
 */
export function recommendedOrder<T extends Pick<Room, "id" | "sortPriority">>(rooms: readonly T[]): T[] {
  const inputOrder = new Map(rooms.map((room, index) => [room.id, index]));

  return [...rooms].sort((a, b) => {
    const priorityA = a.sortPriority ?? Number.MAX_SAFE_INTEGER;
    const priorityB = b.sortPriority ?? Number.MAX_SAFE_INTEGER;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return (inputOrder.get(a.id) ?? 0) - (inputOrder.get(b.id) ?? 0);
  });
}
