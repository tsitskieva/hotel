import type { RoomPhoto } from "@/types";

/**
 * Подпись фото категории на сайте (C7): подпись, заданная владельцем на связи
 * (room_category_media.alt), иначе значение по умолчанию того места, где фото показано. Модуль без
 * зависимостей от БД — им пользуются и серверные, и клиентские компоненты.
 *
 * Значения по умолчанию у мест разные и остаются прежними: страница номера — название, дальше
 * «название — вид N»; карточка каталога — «название — фото N из M»; главная — название.
 */
export function roomPhotoAlt(photo: Pick<RoomPhoto, "alt"> | undefined, fallback: string): string {
  const own = photo?.alt?.trim();
  return own ? own : fallback;
}

/** Заглушка — не фото номера: её не оптимизируют и не подписывают (SVG) */
export const isSvg = (src: string): boolean => src.endsWith(".svg");
