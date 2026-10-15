import { GALLERY_MIN, GALLERY_PREVIEW } from "@/lib/aboutPage";

/**
 * Раскладка видимой части галереи /about: одна крупная плитка и 3–4 меньших в одном компактном блоке.
 * На странице видно не больше пяти кадров (`GALLERY_PREVIEW`), остальные — только в просмотре, поэтому
 * раскладок две — на 5 и на 4 кадра; пустых ячеек нет ни в одной.
 *
 *   5 кадров (md+, сетка 12×2)     4 кадра (md+)
 *   +-----------+----+----+        +-----------+-----------+
 *   |           | 2  | 3  |        |           |     2     |
 *   |     1     +----+----+        |     1     +-----+-----+
 *   |           | 4  | 5  |        |           |  3  |  4  |
 *   +-----------+----+----+        +-----------+-----+-----+
 *
 * Высоту блока задаёт пропорция контейнера (`GALLERY_GRID_CLASS`), плитки заполняют ячейки. Мобильная
 * раскладка отдельная: главный кадр во всю ширину, остальные в две колонки; при четырёх кадрах первый
 * из остатка идёт во всю ширину, чтобы в конце не повисала одиночная плитка.
 */

export interface GalleryTile {
  /** Полная строка классов плитки: мобильная раскладка + переопределение на md+ */
  className: string;
  /** Реальная ширина слота — по ней браузер выбирает файл из srcset */
  sizes: string;
}

/** Контейнер плиток: две колонки на мобильном, сетка 12×2 фиксированной пропорции с md */
export const GALLERY_GRID_CLASS = "grid grid-cols-2 gap-3 md:grid-cols-12 md:grid-rows-2 md:gap-4 md:aspect-[2.6/1]";

/* Полные строки классов — Tailwind находит их в исходнике только целиком. */
const BIG = "col-span-2 aspect-[4/3] md:col-span-6 md:row-span-2 md:aspect-auto";
const SMALL = "col-span-1 aspect-[4/3] md:col-span-3 md:aspect-auto";
const SMALL_WIDE = "col-span-2 aspect-[16/9] md:col-span-6 md:aspect-auto";

const SIZES_BIG = "(min-width: 1280px) 590px, (min-width: 768px) 46vw, 100vw";
const SIZES_SMALL = "(min-width: 1280px) 295px, (min-width: 768px) 23vw, 50vw";
const SIZES_WIDE = "(min-width: 1280px) 590px, (min-width: 768px) 46vw, 100vw";

/** Классы и sizes для каждого видимого кадра по порядку; вне 4–5 кадров — пусто */
export function galleryTiles(count: number): GalleryTile[] {
  if (count === GALLERY_PREVIEW) {
    return [
      { className: BIG, sizes: SIZES_BIG },
      ...Array.from({ length: 4 }, () => ({ className: SMALL, sizes: SIZES_SMALL })),
    ];
  }
  if (count === GALLERY_MIN) {
    return [
      { className: BIG, sizes: SIZES_BIG },
      { className: SMALL_WIDE, sizes: SIZES_WIDE },
      { className: SMALL, sizes: SIZES_SMALL },
      { className: SMALL, sizes: SIZES_SMALL },
    ];
  }
  return [];
}
