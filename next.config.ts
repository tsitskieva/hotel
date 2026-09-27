import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  // Только для npm run check:race: её сервер собирается в свою папку, чтобы работать рядом с
  // обычным `npm run dev` (Next 16 не пускает второй dev-сервер в ту же папку). Пути этой
  // папки уже есть в tsconfig.json — иначе Next дописал бы их туда сам и переформатировал файл.
  // На сервере и в обычном запуске переменной нет — папка стандартная.
  distDir: process.env.PANORAMA_CHECK_DIST_DIR || ".next",
};

export default nextConfig;
