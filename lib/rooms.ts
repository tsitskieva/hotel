import { publishedCategoryAmenities } from "@/lib/db/amenities";
import { cardSpecsByCategory, listPublishedRoomCategories, roomPhotosByCategory, type RoomCategoryRow } from "@/lib/db/rooms";
import { resolveRoomCardSpecs } from "@/lib/roomCardSpecs";
import type { LegacyRoomField, ResolvedRoom, Room, RoomFeature } from "@/types";

/**
 * Заглушка вместо фото у категории, у которой своих фото нет (ещё не добавлены в админке или все
 * убраны). Нейтральный тон без акцента — подходит любой теме отеля.
 */
export const ROOM_PHOTO_PLACEHOLDER = "/images/rooms/placeholder.svg";

/**
 * Категории номеров для сайта, админки и бронирования.
 *
 * Источник — room_categories (задача 20, этапы 5–6): состав, порядок, тексты, вместимость,
 * число номеров, цена и продажа (площадь и кровать — уже не поля, а характеристики `cardSpecs`); удобства (`amenityCategories`) — каталог удобств в
 * базе (этап 7, lib/db/amenities.ts): группы в фиксированном порядке, только непустые; нет
 * удобств — пустой список, и блока на странице нет; тот же выбор плоским списком в порядке
 * категории (`amenities`) — для карточки номера. Характеристики карточки (`cardSpecs`) —
 * room_category_specs, значение Вместимости — из системной вместимости категории. «Главное в номере» (`feature`) — колонки
 * feature_* категории (этап 8), и тексты, и фото (feature_media_id → media): есть, только если
 * показ включён и заполнены заголовок и текст; фото нет — блок без фото. Из конфига блок и его
 * фото не берутся никогда. Фото категории (C7) — связи room_category_media по порядку владельца,
 * один список для карточки, каталога, главной, страницы номера и бронирования: первое — главное
 * (`photo`), остальные — `gallery`, оба вместе с подписями связей — `photos`. Нет связей — заглушка
 * (`hasPhotos: false`, `photos` пуст). Из конфига фото не берутся: он переносится один раз
 * (lib/db/roomPhotosHandoff.ts).
 * Остальные поля конфига категорий здесь не читаются: правка конфига меняет их только на новой
 * базе (lib/db/roomCategoriesHandoff.ts).
 *
 * Только опубликованные категории: черновик не попадает ни на сайт, ни в бронирование, ни в
 * шахматку. Чтение синхронное, `getRoomById` — поиск по id (стабильный ключ, тот же, что
 * bookings.room_id); публичная страница ищет категорию по slug.
 */
export function getRooms(): ResolvedRoom[] {
  const photos = roomPhotosByCategory();
  const amenities = publishedCategoryAmenities();
  const specs = cardSpecsByCategory();

  return listPublishedRoomCategories().flatMap((row) => {
    const core = coreFromRow(row);
    if (!core) {
      // Публикация и правка опубликованной категории не дают оставить обязательное поле пустым
      // (lib/db/rooms.ts) — сюда строка попасть не должна. Если всё же попала, страницу не
      // построить: категория не выводится, сайт и остальные категории работают.
      console.error(`[rooms] категория ${row.id} не показана: не заполнены обязательные поля`);
      return [];
    }
    const own = photos.get(row.id) ?? [];
    return [
      {
        ...core,
        amenityCategories: amenities.get(row.id)?.groups ?? [],
        amenities: amenities.get(row.id)?.list ?? [],
        cardSpecs: resolveRoomCardSpecs(specs.get(row.id) ?? [], core),
        ...featureFromRow(row),
        photo: own[0]?.src ?? ROOM_PHOTO_PLACEHOLDER,
        gallery: own.slice(1).map((photo) => photo.src),
        hasPhotos: own.length > 0,
        photos: own,
        isActive: row.is_active === 1,
      },
    ];
  });
}

/** Блок из колонок категории: только показываемый и полный */
function featureFromRow(row: RoomCategoryRow): { feature?: RoomFeature } {
  if (row.feature_enabled !== 1) return {};
  if (row.feature_heading === null || row.feature_text === null) {
    // Включить показ без заголовка и текста не даёт запись (lib/db/rooms.ts). Если всё же так —
    // пустой блок не выводится, страница работает
    console.error(`[rooms] «Главное в номере» категории ${row.id} не показано: нет заголовка или текста`);
    return {};
  }
  return {
    feature: {
      eyebrow: row.feature_eyebrow ?? "",
      heading: row.feature_heading,
      text: row.feature_text,
      ...(row.feature_image !== null ? { image: row.feature_image } : {}),
    },
  };
}

type RoomCore = Omit<Room, "amenityCategories" | "feature" | "photo" | "gallery" | LegacyRoomField> & { slug: string };

/**
 * Поля строки в форме номера. Без обязательных для публикации полей — null. Старые колонки
 * площади, кровати / планировки и «особенности» (area, layout_*, signature_*) не читаются: их
 * заменили характеристики первого уровня (`cardSpecs`), и категория без них показывается
 */
function coreFromRow(row: RoomCategoryRow): RoomCore | null {
  const { slug, name, capacity, units_count, price_per_night } = row;
  if (slug === null || name === null || capacity === null || units_count === null || price_per_night === null) {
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
    highlight: row.highlight ?? "",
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
