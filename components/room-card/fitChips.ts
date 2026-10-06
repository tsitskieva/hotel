/**
 * Сколько чипов удобств поместится в `maxRows` строк, если после них нужна кнопка «Ещё N».
 * Чистая функция без DOM: ширины меряет компонент, здесь — только раскладка, как у flex-wrap
 * (элемент переносится на новую строку, если не влезает в остаток текущей). Проверяется
 * `npm run check:room-card`.
 *
 * - все чипы помещаются в `maxRows` строк без кнопки — все, кнопки нет;
 * - иначе — наибольшее k, при котором k первых чипов и кнопка (ширина зависит от N = total − k)
 *   укладываются в `maxRows` строк. Порядок не меняется: чип, который не влез, не пропускается
 *   ради следующего, более короткого, — показ идёт строго по приоритету;
 * - чип шире контейнера не помещается никогда (его название не прочитать целиком): он и всё после
 *   него уходят за кнопку, где список полный. Если такой чип первый — видна только кнопка.
 */
export function fitChips({
  widths,
  moreWidth,
  containerWidth,
  gap,
  maxRows,
}: {
  /** Ширины чипов по порядку, px */
  widths: readonly number[];
  /** Ширина кнопки «Ещё N» при данном N, px */
  moreWidth: (hidden: number) => number;
  containerWidth: number;
  /** Зазор между чипами по горизонтали, px */
  gap: number;
  maxRows: number;
}): { visible: number; hidden: number } {
  const total = widths.length;
  if (total === 0) return { visible: 0, hidden: 0 };
  if (rowsFor(widths, containerWidth, gap) <= maxRows) return { visible: total, hidden: 0 };

  for (let k = total - 1; k >= 0; k -= 1) {
    const items = [...widths.slice(0, k), moreWidth(total - k)];
    if (rowsFor(items, containerWidth, gap) <= maxRows) return { visible: k, hidden: total - k };
  }
  return { visible: 0, hidden: total };
}

/** Число строк flex-wrap; элемент шире контейнера не помещается ни в какое число строк */
function rowsFor(items: readonly number[], containerWidth: number, gap: number): number {
  let rows = 0;
  let used = 0;
  for (const width of items) {
    if (width > containerWidth) return Number.POSITIVE_INFINITY;
    if (rows === 0 || used + gap + width > containerWidth) {
      rows += 1;
      used = width;
    } else {
      used += gap + width;
    }
  }
  return rows;
}
