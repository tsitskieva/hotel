import path from "node:path";
import { DB_PATH } from "@/lib/db/path";

/**
 * Где лежат загруженные изображения. MEDIA_DIR, если задан; иначе папка `media` рядом с файлом
 * базы: база и фото — одна логическая часть данных отеля и лежат вместе (на сервере это
 * shared/data/media, куда служба и так вправе писать, вне releases/, которые выкладка заменяет).
 * Поэтому любой запуск с временным DATABASE_PATH получает и временную папку фото, а не рабочую.
 *
 * Путь считается при каждом вызове: проверки задают переменные окружения до импорта модулей, но
 * не должны зависеть от порядка импортов.
 */
export function getMediaDir(): string {
  const explicit = process.env.MEDIA_DIR?.trim();
  return path.resolve(explicit ? explicit : path.join(path.dirname(DB_PATH), "media"));
}
