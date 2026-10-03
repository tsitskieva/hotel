import type { RoomAmenityIcon } from "@/types";

/**
 * Группы удобств номера (задача 20, этап 7): фиксированный набор и порядок, владелец их не
 * правит. Ключ группы — он же ключ её иконки на странице номера (components/rooms/RoomIcons.tsx):
 * своей иконки у удобства нет. Названия — те, что сайт показывал из конфига до этапа 7.
 * Модуль без базы: его читают сайт, админка и переход lib/db/roomAmenitiesHandoff.ts.
 */
export type RoomAmenityGroupKey = RoomAmenityIcon;

export const ROOM_AMENITY_GROUPS: readonly { key: RoomAmenityGroupKey; title: string }[] = [
  { key: "comfort", title: "Комфорт" },
  { key: "bathroom", title: "Ванная комната" },
  { key: "tech", title: "Технологии" },
  { key: "service", title: "Сервис" },
];

export const ROOM_AMENITY_GROUP_KEYS = ROOM_AMENITY_GROUPS.map((group) => group.key) as [
  RoomAmenityGroupKey,
  ...RoomAmenityGroupKey[],
];

export function isRoomAmenityGroup(value: string): value is RoomAmenityGroupKey {
  return (ROOM_AMENITY_GROUP_KEYS as readonly string[]).includes(value);
}

export function roomAmenityGroupTitle(key: RoomAmenityGroupKey): string {
  return ROOM_AMENITY_GROUPS.find((group) => group.key === key)!.title;
}

/** Длина названия удобства в админке */
export const AMENITY_NAME_MAX = 60;

/**
 * Одно ли это удобство по названию: пробелы по краям и регистр не различают («Wi-Fi» и
 * « wi-fi » — одно). Каталог не допускает двух удобств с одним ключом (lib/db/amenities.ts).
 */
export function amenityNameKey(name: string): string {
  return name.trim().toLocaleLowerCase("ru-RU");
}
