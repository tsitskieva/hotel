import { siteConfig } from "@/config/site.config";
import { getRoomBaseline, listPublishedRoomCategories, type RoomCategoryRow } from "@/lib/db/rooms";
import type { ResolvedRoom, Room } from "@/types";

/**
 * Категории номеров для сайта, админки и бронирования.
 *
 * Источник — room_categories (задача 20, этап 5): состав, порядок, тексты, вместимость, площадь,
 * число номеров, цена и продажа. Пока не переключены и берутся из config/site.config.ts по id
 * категории только три части:
 * - удобства (`amenityCategories`) — до этапа 7;
 * - «Главное в номере» (`feature`) — до этапа 8;
 * - фото (`photo`, `gallery`) — до этапа 11.
 * Остальные поля конфига категорий здесь не читаются: правка конфига меняет их только на новой
 * базе (lib/db/roomCategoriesHandoff.ts).
 *
 * Чтение синхронное, `getRoomById` — поиск по id (стабильный ключ, тот же, что bookings.room_id);
 * публичная страница ищет категорию по slug.
 */
export function getRooms(): ResolvedRoom[] {
  const legacy = new Map(siteConfig.rooms.map((room) => [room.id, room]));
  const baseline = getRoomBaseline();

  return listPublishedRoomCategories().flatMap((row) => {
    const parts = legacy.get(row.id);
    const core = coreFromRow(row);
    if (!parts || !core) {
      // Этап 5 таких категорий не создаёт; появиться они могут после отката с этапа 6, где
      // у категории уже нет записи в конфиге. Без фото и удобств страницу не построить — категория
      // не выводится, сайт и остальные категории работают.
      console.error(
        `[rooms] категория ${row.id} не показана: ${!parts ? "нет фото, удобств и «Главного в номере» в конфиге" : "не заполнены обязательные поля"}`
      );
      return [];
    }
    const original = baseline[row.id];
    return [
      {
        ...core,
        amenityCategories: parts.amenityCategories,
        feature: parts.feature,
        photo: parts.photo,
        gallery: parts.gallery,
        isActive: row.is_active === 1,
        /** Цена или описание отличаются от исходных — админка предлагает «Вернуть исходные» */
        isCustomised: Boolean(
          original && (core.pricePerNight !== original.pricePerNight || core.description !== original.description)
        ),
      },
    ];
  });
}

type RoomCore = Omit<Room, "amenityCategories" | "feature" | "photo" | "gallery"> & { slug: string };

/** Поля строки в форме Room. Без обязательных для публикации полей — null */
function coreFromRow(row: RoomCategoryRow): RoomCore | null {
  const { slug, name, capacity, units_count, price_per_night, area, layout_detail } = row;
  if (
    slug === null ||
    name === null ||
    capacity === null ||
    units_count === null ||
    price_per_night === null ||
    area === null ||
    layout_detail === null
  ) {
    return null;
  }
  return {
    id: row.id,
    slug,
    name,
    description: row.description ?? "",
    longDescription: row.long_description ?? "",
    additionalNote: row.additional_note ?? "",
    tagline: row.tagline ?? "",
    storyHeading: row.story_heading ?? "",
    capacity,
    area,
    layoutDetail: layout_detail,
    layoutLabel: row.layout_label ?? "",
    highlight: row.highlight ?? "",
    signature: { value: row.signature_value ?? "", label: row.signature_label ?? "" },
    contextLabel: row.context_label ?? "",
    keyFeatures: JSON.parse(row.key_features) as string[],
    // Как в конфиге: необязательные поля отсутствуют, а не равны null
    ...(row.catalog_group !== null ? { group: row.catalog_group } : {}),
    ...(row.sort_priority !== null ? { sortPriority: row.sort_priority } : {}),
    pricePerNight: price_per_night,
    unitsCount: units_count,
  };
}

/** Номера, которые сейчас предлагаются гостю */
export function getActiveRooms(): ResolvedRoom[] {
  return getRooms().filter((room) => room.isActive);
}

export function getRoomById(id: string): ResolvedRoom | undefined {
  return getRooms().find((room) => room.id === id);
}

/** Категория в продаже по адресу страницы. Снятая с продажи для гостя не существует */
export function getActiveRoomBySlug(slug: string): ResolvedRoom | undefined {
  return getActiveRooms().find((room) => room.slug === slug);
}
