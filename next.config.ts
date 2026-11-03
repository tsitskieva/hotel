import type { NextConfig } from "next";
import { IMAGE_DEVICE_SIZES, IMAGE_OPTIMIZER_MAX_SOURCE_BYTES, SHARP_THREADS } from "./lib/media/limits";

const nextConfig: NextConfig = {
  // pdfkit и fontkit читают файлы метрик и шрифтов с диска, unpdf несёт свою сборку PDF.js: сборщик их не трогает
  serverExternalPackages: ["better-sqlite3", "pdfkit", "fontkit", "unpdf"],
  // Только для npm run check:race: её сервер собирается в свою папку, чтобы работать рядом с
  // обычным `npm run dev` (Next 16 не пускает второй dev-сервер в ту же папку). Пути этой
  // папки уже есть в tsconfig.json — иначе Next дописал бы их туда сам и переформатировал файл.
  // На сервере и в обычном запуске переменной нет — папка стандартная.
  distDir: process.env.PANORAMA_CHECK_DIST_DIR || ".next",
  images: {
    // Оптимизатор отдаёт только картинки сайта и загрузки владельца: иначе /_next/image?url=<любой
    // локальный путь> заставлял бы сервер читать и декодировать произвольные маршруты, а лишние
    // query-строки плодили записи кэша. search: "" — адрес без query, как его пишут компоненты
    localPatterns: [
      { pathname: "/images/**", search: "" },
      { pathname: "/media/**", search: "" },
    ],
    // Последняя ширина = потолок мастера (lib/media/limits.ts): выше при withoutEnlargement только дубли кэша
    deviceSizes: IMAGE_DEVICE_SIZES,
    // Предел исходника, который оптимизатор читает в память на одну отдачу. К лимиту загрузки не относится
    maximumResponseBody: IMAGE_OPTIMIZER_MAX_SOURCE_BYTES,
  },
  experimental: {
    // Потоков sharp на процесс — та же константа, что в lib/media/sharp.ts (sharp один на процесс)
    imgOptConcurrency: SHARP_THREADS,
  },
};

export default nextConfig;
