import { db } from "@/lib/db";

/**
 * Есть ли у сайта опубликованные места досуга — условие раздела «Чем заняться» в навигации (SECTION_DATA_CONDITIONS в
 * lib/siteSections.ts). Отдельный модуль без lib/sitePages.ts: иначе доступность разделов и читатель мест ссылались бы друг
 * на друга по кругу. Полноту объекта при публикации проверяет запись (lib/db/leisurePlaces.ts), здесь — только наличие.
 */
export function hasLeisurePlaces(): boolean {
  return db.prepare("SELECT 1 FROM leisure_places WHERE is_published = 1 LIMIT 1").get() !== undefined;
}
