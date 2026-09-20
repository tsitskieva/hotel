/**
 * Раскладка мозаики секции «Об отеле».
 *
 * Шаблон реskin'ится под разные отели, поэтому кадров может быть сколько угодно от 3 до 6, и
 * раскладка обязана быть осмысленной при каждом количестве, а не только при пяти.
 *
 * Устройство: сетка из 12 колонок (u = 1/12 ширины мозаики). Строка замощена плитками
 * полностью, поэтому дыр не бывает; пропорцию строки задаёт ОДНА плитка (aspect-[...]),
 * остальные тянутся до её высоты стандартным stretch'ем grid-строки. Кадрирование любых
 * клиентских пропорций берёт на себя object-cover в CoverImage.
 *
 * Десктоп (md+), первый кадр всегда главный и всегда крупнейший по площади:
 *
 *   3 кадра (высота 0.90 ширины)      4 кадра (0.83)
 *   +---------------------------+     +---------------+-----------+
 *   |          1  12u x 6.75u   |     |   1  8u x 6u  | 2  4u x 6u|
 *   +---------------+-----------+     +------------+--+-----------+
 *   |   2  7u x 4u  | 3  5u x 4u|     |  3  7u x 4u| 4  5u x 4u   |
 *   +---------------+-----------+     +------------+--------------+
 *
 *   5 кадров (0.75)                   6 кадров (0.67)
 *   +---------------+-----------+     +---------------+-----------+
 *   |   1  8u x 6u  | 2  4u x 6u|     |   1  8u x 6u  | 2  4u x 6u|
 *   +---------+-----+--+--------+     +-------+---+---+---+-------+
 *   | 3 5u x 3u| 4 4u x 3u| 5 3u|     | 3 4u x 2u | 4 3u| 5 3u|6 2u|
 *   +---------+----------+------+     +-------+---+-----+-----+----+
 *
 * Главный ряд выше нижнего намеренно: крупный кадр держит иерархию, а не сравнивается
 * по высоте с полосой мелких.
 *
 * Ни одной строки из равных ячеек и ни одной одинокой растянутой плитки; чем больше кадров,
 * тем ниже мозаика — секция не распухает от количества фотографий.
 *
 * Мобильный (< md) проектируется отдельно, а не сжимается: главный кадр во всю ширину, остальные
 * — в две колонки квадратами. Если остаток нечётный, первый из остатка занимает обе колонки,
 * иначе в конце повисала бы одиночная плитка.
 */

export interface MosaicTile {
  /** Полная строка классов ячейки: мобильная раскладка + переопределение на md+ */
  className: string;
  /** Реальная ширина слота на разных экранах — по ней браузер выбирает файл из srcset */
  sizes: string;
}

interface Row {
  /** Ширины плиток строки в колонках, в сумме всегда 12 */
  spans: number[];
  /** Пропорция первой плитки строки — она задаёт высоту всей строки */
  aspect: string;
}

const DESKTOP_ROWS: Record<number, Row[]> = {
  3: [
    { spans: [12], aspect: "md:aspect-[16/9]" },
    { spans: [7, 5], aspect: "md:aspect-[7/4]" },
  ],
  4: [
    { spans: [8, 4], aspect: "md:aspect-[4/3]" },
    { spans: [7, 5], aspect: "md:aspect-[7/4]" },
  ],
  5: [
    { spans: [8, 4], aspect: "md:aspect-[4/3]" },
    { spans: [5, 4, 3], aspect: "md:aspect-[5/3]" },
  ],
  6: [
    { spans: [8, 4], aspect: "md:aspect-[4/3]" },
    { spans: [4, 3, 3, 2], aspect: "md:aspect-[2/1]" },
  ],
};

/** Полные строки классов — Tailwind находит их в исходнике только целиком. */
const SPAN_CLASS: Record<number, string> = {
  2: "md:col-span-2",
  3: "md:col-span-3",
  4: "md:col-span-4",
  5: "md:col-span-5",
  7: "md:col-span-7",
  8: "md:col-span-8",
  12: "md:col-span-12",
};

export const MOSAIC_MIN_PHOTOS = 3;
export const MOSAIC_MAX_PHOTOS = 6;

/**
 * Ширина слота: на lg мозаика занимает 55% контейнера (span/12 от неё), на md — почти всю
 * ширину экрана, на мобильном плитка либо во всю ширину, либо в половину.
 */
function tileSizes(span: number, fullWidthOnMobile: boolean): string {
  const lg = Math.round((span / 12) * 55);
  const md = Math.round((span / 12) * 92);
  const mobile = fullWidthOnMobile ? 100 : 50;
  return `(min-width: 1024px) ${lg}vw, (min-width: 768px) ${md}vw, ${mobile}vw`;
}

/**
 * Классы и sizes для каждого кадра мозаики по порядку. Вызывается только при 3–6 кадрах:
 * при меньшем количестве секция показывает один крупный кадр, а не мозаику.
 */
export function mosaicTiles(count: number): MosaicTile[] {
  const rows = DESKTOP_ROWS[count];
  if (!rows) return [];

  // Мобильная раскладка: главный кадр + сетка 2×N, нечётный остаток выравнивается первой
  // плиткой остатка во всю ширину.
  const restIsOdd = (count - 1) % 2 === 1;

  const tiles: MosaicTile[] = [];
  let index = 0;

  for (const row of rows) {
    row.spans.forEach((span, positionInRow) => {
      const isMain = index === 0;
      const isFirstOfRest = index === 1;
      const wideOnMobile = isMain || (restIsOdd && isFirstOfRest);

      const mobile = isMain
        ? "col-span-2 aspect-[4/3]"
        : wideOnMobile
          ? "col-span-2 aspect-[16/9]"
          : "col-span-1 aspect-square";

      // Пропорцию строки на md+ задаёт её первая плитка, остальные тянутся до её высоты.
      const desktopAspect = positionInRow === 0 ? row.aspect : "md:aspect-auto";

      tiles.push({
        className: `${mobile} ${SPAN_CLASS[span]} ${desktopAspect}`,
        sizes: tileSizes(span, wideOnMobile),
      });
      index += 1;
    });
  }

  return tiles;
}
