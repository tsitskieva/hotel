/**
 * Подбор варианта на шаге 1: самая дешёвая комбинация свободных номеров, вмещающая всех гостей, не
 * больше лимита номеров и не больше номеров, чем взрослых (в каждом номере нужен взрослый). При равной
 * цене — меньше номеров. Чистая функция без React и базы; цену показа считает вызывающая сторона общим
 * `calculateRoomTotal`, здесь сравниваются только цены за ночь.
 *
 * Динамическое программирование, а не перебор: перебор растёт как произведение свободных номеров всех
 * категорий и на 10+ категориях зависает страницу.
 */

export interface SuggestionCategory {
  id: string;
  capacity: number;
  /** Свободно номеров на даты */
  free: number;
  pricePerNight: number;
}

export interface RoomSuggestion {
  /** В порядке каталога, только категории с номерами */
  counts: { roomId: string; count: number }[];
  /** Номера варианта по одному, в порядке каталога: их добавляет «Выбрать этот вариант» */
  roomIds: string[];
}

interface Combo {
  price: number;
  /** Сколько номеров каждой категории взято: неизменяемая цепочка, чтобы шаги не копировали массивы */
  pick: { index: number; previous: Combo["pick"] } | null;
}

export function suggestRooms(
  categories: readonly SuggestionCategory[],
  need: number,
  { maxRooms, adults }: { maxRooms: number; adults: number }
): RoomSuggestion | null {
  const roomLimit = Math.min(maxRooms, adults);
  if (need <= 0 || roomLimit <= 0) return null;

  // best[r][c] — самая дешёвая комбинация ровно из r номеров вместимостью c (всё, что не меньше need, считается как need)
  const best: (Combo | null)[][] = Array.from({ length: roomLimit + 1 }, () => Array<Combo | null>(need + 1).fill(null));
  best[0][0] = { price: 0, pick: null };

  categories.forEach((category, index) => {
    if (category.capacity <= 0) return;
    // Каждый свободный номер — отдельный предмет: проход от больших r к меньшим берёт его не больше одного раза
    for (let unit = 0; unit < Math.min(category.free, roomLimit); unit++) {
      for (let rooms = roomLimit - 1; rooms >= 0; rooms--) {
        for (let capacity = need; capacity >= 0; capacity--) {
          const current = best[rooms][capacity];
          if (!current) continue;
          const nextCapacity = Math.min(need, capacity + category.capacity);
          const price = current.price + category.pricePerNight;
          const target = best[rooms + 1][nextCapacity];
          if (!target || price < target.price) {
            best[rooms + 1][nextCapacity] = { price, pick: { index, previous: current.pick } };
          }
        }
      }
    }
  });

  let found: Combo | null = null;
  // От меньшего числа номеров к большему: при равной цене остаётся вариант с меньшим числом номеров
  for (let rooms = 1; rooms <= roomLimit; rooms++) {
    const candidate = best[rooms][need];
    if (candidate && (!found || candidate.price < found.price)) found = candidate;
  }
  if (!found) return null;

  const taken = new Map<number, number>();
  for (let step = found.pick; step; step = step.previous) taken.set(step.index, (taken.get(step.index) ?? 0) + 1);

  const counts = categories.flatMap((category, index) => {
    const count = taken.get(index) ?? 0;
    return count > 0 ? [{ roomId: category.id, count }] : [];
  });
  return { counts, roomIds: counts.flatMap(({ roomId, count }) => Array<string>(count).fill(roomId)) };
}
