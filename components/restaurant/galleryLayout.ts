import { GALLERY_GRID_CLASS, galleryTiles, type GalleryTile } from "@/components/about/galleryLayout";

/**
 * Раскладка видимой части галереи ресторана: от одного до пяти кадров, пустых ячеек нет ни в одной.
 *
 *   1 кадр: одна широкая плитка         2 кадра: две равные         3 кадра (md+)
 *   +-----------------------+           +-----------+-----------+   +-----------+-----------+
 *   |           1           |           |     1     |     2     |   |           |     2     |
 *   +-----------------------+           +-----------+-----------+   |     1     +-----------+
 *                                                                   |           |     3     |
 *   4 и 5 кадров — раскладка /about (components/about/galleryLayout.ts): одна крупная плитка и 3–4 меньших.
 *
 * Полные строки классов — Tailwind находит их в исходнике только целиком. Мобильная раскладка отдельная: главный кадр во
 * всю ширину, остальные в две колонки (при двух кадрах — один под другим, при трёх — парой).
 */
export interface RestaurantGalleryLayout {
  /** Классы контейнера плиток */
  grid: string;
  tiles: GalleryTile[];
}

const SIZES_FULL = "(min-width: 1280px) 1180px, (min-width: 768px) calc(100vw - 96px), 100vw";
const SIZES_HALF = "(min-width: 1280px) 590px, (min-width: 768px) 46vw, 100vw";

export function restaurantGalleryLayout(count: number): RestaurantGalleryLayout | null {
  if (count === 1) return { grid: "grid grid-cols-1", tiles: [{ className: "aspect-[16/9] md:aspect-[2.6/1]", sizes: SIZES_FULL }] };
  if (count === 2) {
    return {
      grid: "grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4",
      tiles: [
        { className: "aspect-[3/2]", sizes: SIZES_HALF },
        { className: "aspect-[3/2]", sizes: SIZES_HALF },
      ],
    };
  }
  if (count === 3) {
    return {
      grid: "grid grid-cols-2 gap-3 md:grid-cols-12 md:grid-rows-2 md:gap-4 md:aspect-[2.6/1]",
      tiles: [
        { className: "col-span-2 aspect-[4/3] md:col-span-6 md:row-span-2 md:aspect-auto", sizes: SIZES_HALF },
        { className: "col-span-1 aspect-[4/3] md:col-span-6 md:aspect-auto", sizes: SIZES_HALF },
        { className: "col-span-1 aspect-[4/3] md:col-span-6 md:aspect-auto", sizes: SIZES_HALF },
      ],
    };
  }
  const tiles = galleryTiles(count);
  if (tiles.length === 0) return null;
  return { grid: GALLERY_GRID_CLASS, tiles };
}
