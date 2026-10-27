import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { amenityIdsByCategory, categoryAmenityIds, missingAmenities, writeCategoryAmenities } from "@/lib/db/amenities";
import { IN_PROGRESS_STATUSES } from "@/lib/bookingLifecycle";
import { hotelToday, toSqliteTimestamp } from "@/lib/dates";
import { peakLoadFrom } from "@/lib/roomCategoryGuards";
import {
  missingForFeature,
  missingForPublish,
  ROOM_MEDIA_MAX,
  type RoomCategoryFieldKey,
  type RoomCategoryFields,
  type RoomFeatureAdmin,
  type RoomFeatureFields,
} from "@/lib/roomCategoryFields";
import {
  isRoomCardSpecKey,
  normalizeRoomCardSpecs,
  roomCardSpecsProblem,
  type RoomCardSpecChoice,
  type RoomCardSpecsProblem,
} from "@/lib/roomCardSpecs";
import { roomHoldCondition } from "@/lib/roomHold";
import { sameMediaState, type MediaStateEntry, type ServiceMediaImage, type ServiceMediaPatch } from "@/lib/serviceMedia";
import { slugify, uniqueSlug } from "@/lib/slug";
import {
  readRoomBaseline,
  recordMirroredOverride,
  type LegacyRoomFields,
  type RoomBaseline,
} from "@/lib/db/roomCategoriesHandoff";
import { placeholders } from "@/lib/db/sql";
import type { BookingStatus, RoomPhoto } from "@/types";

/**
 * Категории номеров в room_categories (задача 20, этапы 5–6). Выбор удобств категории (этап 7) и
 * «Главное в номере» (этап 8, колонки feature_*) пишутся здесь же, в транзакции правки; сам каталог
 * удобств — lib/db/amenities.ts. Фото категории (C7, room_category_media) — упорядоченный список
 * связей с подписью на связи, пишется в той же транзакции правки (`media`). Фото блока
 * (feature_media_id) админка не пишет: его ставит только перенос из конфига
 * (lib/db/roomFeatureHandoff.ts). Характеристики карточки номера
 * (room_category_specs, библиотека — lib/roomCardSpecs.ts) — тоже здесь, в транзакции правки.
 *
 * Жизненный цикл: черновик (`draft`, не продаётся, хранится частично заполненным) →
 * публикация (`published` навсегда, сразу в продаже) → продажа включается и выключается
 * `is_active`. Удалить можно только категорию, на которую не ссылается ни одна запись bookings.
 *
 * Зеркало для отката. Любая запись цены, описания или продажи опубликованной категории в той же
 * транзакции пишет эти три поля конкретными значениями в room_overrides и в снимок
 * (`mirrorLegacy`). Так откат на код до этапа 5 показывает то же самое, а следующее открытие
 * базы не принимает запись нового кода за правку старого (lib/db/roomCategoriesHandoff.ts).
 * Черновики не зеркалятся: старый код их не знает.
 *
 * Перебронирование и противоречие с записями (CLAUDE.md, правило 6): проверка записей и
 * запись категории — один синхронный кусок в транзакции BEGIN IMMEDIATE, без await. Ручки
 * читают тело запроса до вызова.
 */
export interface RoomCategoryRow {
  id: string;
  slug: string | null;
  is_active: number;
  name: string | null;
  description: string | null;
  long_description: string | null;
  additional_note: string | null;
  tagline: string | null;
  story_heading: string | null;
  capacity: number | null;
  highlight: string | null;
  context_label: string | null;
  key_features: string;
  catalog_group: string | null;
  sort_priority: number | null;
  price_per_night: number | null;
  units_count: number | null;
  feature_enabled: number;
  feature_eyebrow: string | null;
  feature_heading: string | null;
  feature_text: string | null;
  /** Путь фото блока (media.path по feature_media_id); NULL — фото нет */
  feature_image: string | null;
}

interface AdminCategoryRow extends RoomCategoryRow {
  status: string;
  published_at: string | null;
  sort_order: number;
}

// Колонки area, layout_detail, layout_label, signature_value, signature_label остаются в таблице
// (откат, исходные данные), но не читаются: их заменили характеристики карточки (задача 11)
const CORE_COLUMNS = `id, slug, is_active, name, description, long_description, additional_note, tagline,
  story_heading, capacity, highlight, context_label, key_features, catalog_group, sort_priority,
  price_per_night, units_count, feature_enabled, feature_eyebrow, feature_heading, feature_text,
  (SELECT path FROM media WHERE media.id = room_categories.feature_media_id) AS feature_image`;

/**
 * Опубликованные категории в порядке sort_order. Черновики не попадают никуда: ни на сайт, ни
 * в бронирование, ни в шахматку. Порядок задан явно — порядок строк в базе не используется.
 */
export function listPublishedRoomCategories(): RoomCategoryRow[] {
  return db
    .prepare(
      `SELECT ${CORE_COLUMNS}
       FROM room_categories
       WHERE status = 'published'
       ORDER BY sort_order, id`
    )
    .all() as RoomCategoryRow[];
}

/**
 * Фото опубликованных категорий по порядку владельца (первое — главное). Подпись — у связи, не
 * задана — null: сайт подставляет название номера. Одним запросом на все категории
 */
export function roomPhotosByCategory(): Map<string, RoomPhoto[]> {
  const rows = db
    .prepare(
      `SELECT l.category_id AS categoryId, m.path AS src, l.alt FROM room_category_media l
       JOIN media m ON m.id = l.media_id
       ORDER BY l.category_id, l.sort_order, l.media_id`
    )
    .all() as { categoryId: string; src: string; alt: string | null }[];
  const result = new Map<string, RoomPhoto[]>();
  for (const { categoryId, src, alt } of rows) {
    const list = result.get(categoryId) ?? [];
    list.push({ src, alt: alt?.trim() ? alt : null });
    result.set(categoryId, list);
  }
  return result;
}

/** Фото категории для редактора: файл и связь (mediaId и alt — то, на что опирается expected правки) */
function roomImages(id: string): ServiceMediaImage[] {
  return db
    .prepare(
      `SELECT l.media_id AS mediaId, m.path, l.alt FROM room_category_media l JOIN media m ON m.id = l.media_id
       WHERE l.category_id = ? ORDER BY l.sort_order, l.media_id`
    )
    .all(id) as ServiceMediaImage[];
}

/** Состояние связей, как его сверяет `expected`: порядок, id и подписи как в базе */
function mediaStateOf(id: string): MediaStateEntry[] {
  return (db.prepare("SELECT media_id AS mediaId, alt FROM room_category_media WHERE category_id = ? ORDER BY sort_order, media_id").all(id) as MediaStateEntry[]).map(
    ({ mediaId, alt }) => ({ mediaId, alt })
  );
}

/** Исходные цена и описание категорий, зафиксированные при переключении */
export function getRoomBaseline(): RoomBaseline {
  return readRoomBaseline(db);
}

// ── Админка: чтение ─────────────────────────────────────────────────────────────────────────

/** Колонка базы для каждого поля редактора */
const COLUMN: Record<RoomCategoryFieldKey, keyof RoomCategoryRow> = {
  name: "name",
  slug: "slug",
  catalogGroup: "catalog_group",
  pricePerNight: "price_per_night",
  capacity: "capacity",
  unitsCount: "units_count",
  description: "description",
  tagline: "tagline",
  contextLabel: "context_label",
  highlight: "highlight",
  keyFeatures: "key_features",
  storyHeading: "story_heading",
  longDescription: "long_description",
  additionalNote: "additional_note",
};

export type RoomCategoryStatus = "draft" | "published";

/** Категория, какой её видит редактор: и черновик, и опубликованная */
export interface RoomCategoryAdmin {
  id: string;
  status: RoomCategoryStatus;
  isActive: boolean;
  publishedAt: string | null;
  sortOrder: number;
  sortPriority: number | null;
  /** На категорию ссылается хотя бы одна запись — удалить нельзя */
  hasHistory: boolean;
  fields: RoomCategoryFields;
  /** Выбранные удобства каталога (lib/db/amenities.ts), по id */
  amenityIds: number[];
  /** «Главное в номере»: тексты, показ и фото (только для просмотра) */
  feature: RoomFeatureAdmin;
  /** Характеристики карточки в выбранном порядке; у автоматических значения нет */
  cardSpecs: RoomCardSpecChoice[];
  /** Фото по порядку: первое — главное. mediaId и alt — состояние связи, на которое опирается expected правки */
  images: ServiceMediaImage[];
}

function fieldsFromRow(row: RoomCategoryRow): RoomCategoryFields {
  const fields = {} as Record<RoomCategoryFieldKey, unknown>;
  for (const [key, column] of Object.entries(COLUMN) as [RoomCategoryFieldKey, keyof RoomCategoryRow][]) {
    fields[key] = key === "keyFeatures" ? (JSON.parse(row.key_features) as string[]) : row[column];
  }
  return fields as unknown as RoomCategoryFields;
}

function adminFromRow(
  row: AdminCategoryRow,
  withHistory: Set<string>,
  amenityIds: number[],
  cardSpecs: RoomCardSpecChoice[],
  images: ServiceMediaImage[]
): RoomCategoryAdmin {
  return {
    id: row.id,
    status: row.status === "published" ? "published" : "draft",
    isActive: row.is_active === 1,
    publishedAt: row.published_at,
    sortOrder: row.sort_order,
    sortPriority: row.sort_priority,
    hasHistory: withHistory.has(row.id),
    fields: fieldsFromRow(row),
    amenityIds,
    feature: { ...featureFromRow(row), image: row.feature_image },
    cardSpecs,
    images,
  };
}

// ── Характеристики карточки ─────────────────────────────────────────────────────────────────

/**
 * Выбранные характеристики всех категорий (или одной) в порядке категории. Ключ вне библиотеки
 * (только ручная правка базы) пропускается.
 */
export function cardSpecsByCategory(onlyCategoryId?: string): Map<string, RoomCardSpecChoice[]> {
  const rows = db
    .prepare(
      `SELECT category_id AS categoryId, spec_key AS key, value FROM room_category_specs
       ${onlyCategoryId !== undefined ? "WHERE category_id = ?" : ""}
       ORDER BY category_id, sort_order, spec_key`
    )
    .all(...(onlyCategoryId !== undefined ? [onlyCategoryId] : [])) as { categoryId: string; key: string; value: string | null }[];
  const result = new Map<string, RoomCardSpecChoice[]>();
  for (const row of rows) {
    if (!isRoomCardSpecKey(row.key)) continue;
    result.set(row.categoryId, [...(result.get(row.categoryId) ?? []), { key: row.key, value: row.value }]);
  }
  return result;
}

/** Набор характеристик целиком, в присланном порядке. Вызывать в транзакции после проверки */
function writeCardSpecs(categoryId: string, specs: RoomCardSpecChoice[]): void {
  db.prepare("DELETE FROM room_category_specs WHERE category_id = ?").run(categoryId);
  const insert = db.prepare("INSERT INTO room_category_specs (category_id, spec_key, value, sort_order) VALUES (?, ?, ?, ?)");
  normalizeRoomCardSpecs(specs).forEach((spec, index) => insert.run(categoryId, spec.key, spec.value, index));
}

function featureFromRow(row: RoomCategoryRow): RoomFeatureFields {
  return {
    enabled: row.feature_enabled === 1,
    eyebrow: row.feature_eyebrow,
    heading: row.feature_heading,
    text: row.feature_text,
  };
}

function categoriesWithHistory(): Set<string> {
  const rows = db.prepare("SELECT DISTINCT room_id FROM bookings").all() as { room_id: string }[];
  return new Set(rows.map((row) => row.room_id));
}

/** Все категории, включая черновики, в «Порядке в списке» */
export function listRoomCategoriesForAdmin(): RoomCategoryAdmin[] {
  const rows = db
    .prepare(
      `SELECT ${CORE_COLUMNS}, status, published_at, sort_order
       FROM room_categories ORDER BY sort_order, id`
    )
    .all() as AdminCategoryRow[];
  const history = categoriesWithHistory();
  const amenities = amenityIdsByCategory();
  const specs = cardSpecsByCategory();
  return rows.map((row) => adminFromRow(row, history, amenities.get(row.id) ?? [], specs.get(row.id) ?? [], roomImages(row.id)));
}

export function getRoomCategoryForAdmin(id: string): RoomCategoryAdmin | undefined {
  const row = readAdminRow(id);
  return row
    ? adminFromRow(row, categoriesWithHistory(), categoryAmenityIds(id), cardSpecsByCategory(id).get(id) ?? [], roomImages(id))
    : undefined;
}

function readAdminRow(id: string): AdminCategoryRow | undefined {
  return db
    .prepare(`SELECT ${CORE_COLUMNS}, status, published_at, sort_order FROM room_categories WHERE id = ?`)
    .get(id) as AdminCategoryRow | undefined;
}

// ── Зеркало для отката ──────────────────────────────────────────────────────────────────────

/** Три поля в room_overrides конкретными значениями и в снимок. Вызывать в транзакции записи */
function mirrorLegacy(roomId: string, fields: LegacyRoomFields): void {
  db.prepare(
    `INSERT INTO room_overrides (room_id, price_per_night, description, is_active)
     VALUES (@roomId, @pricePerNight, @description, @isActive)
     ON CONFLICT (room_id) DO UPDATE SET
       price_per_night = excluded.price_per_night,
       description = excluded.description,
       is_active = excluded.is_active,
       updated_at = datetime('now')`
  ).run({ roomId, ...fields, isActive: fields.isActive ? 1 : 0 });
  recordMirroredOverride(db, roomId, fields);
}

/** Зеркало по текущей строке опубликованной категории */
function mirrorCurrent(roomId: string): void {
  const row = db
    .prepare("SELECT price_per_night, description, is_active FROM room_categories WHERE id = ?")
    .get(roomId) as { price_per_night: number; description: string | null; is_active: number };
  mirrorLegacy(roomId, {
    pricePerNight: row.price_per_night,
    // Пустое описание — пустое и у старого кода, а не «из конфига» (NULL у него значит конфиг)
    description: row.description ?? "",
    isActive: row.is_active === 1,
  });
}

// ── Правка цены, описания и продажи (контракт этапа 5) ──────────────────────────────────────

export interface RoomCoreInput {
  /** null — вернуть исходную цену (зафиксированную при переключении) */
  pricePerNight: number | null;
  /** null — вернуть исходное описание */
  description: string | null;
  isActive: boolean;
}

/** У категории нет исходных значений, а запрос просит к ним вернуться */
export class NoRoomBaselineError extends Error {}

/**
 * Цена, короткое описание и продажа опубликованной категории одним действием — контракт этапа 5,
 * на который опираются проверки (`check:rooms`, сетка `quoteStay`, страница заявки) и задача 11.
 * Админка этапа 6 пишет через функции ниже; зеркало у них общее.
 * Возвращает false, если опубликованной категории с таким id нет.
 */
export function saveRoomCore(roomId: string, input: RoomCoreInput): boolean {
  return db
    .transaction(() => {
      const exists = db.prepare("SELECT 1 FROM room_categories WHERE id = ? AND status = 'published'").get(roomId);
      if (!exists) return false;

      const baseline = readRoomBaseline(db)[roomId];
      const pricePerNight = input.pricePerNight ?? baseline?.pricePerNight;
      const description = input.description ?? baseline?.description;
      if (pricePerNight === undefined || description === undefined) throw new NoRoomBaselineError(roomId);

      db.prepare(
        `UPDATE room_categories
         SET price_per_night = @pricePerNight, description = @description, is_active = @isActive,
             updated_at = datetime('now')
         WHERE id = @roomId`
      ).run({ roomId, pricePerNight, description, isActive: input.isActive ? 1 : 0 });

      mirrorLegacy(roomId, { pricePerNight, description, isActive: input.isActive });
      return true;
    })
    .immediate();
}

// ── Черновик ────────────────────────────────────────────────────────────────────────────────

function slugTaken(slug: string, exceptId?: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM room_categories WHERE slug = ? AND id != ?").get(slug, exceptId ?? "")
  );
}

/** Адрес из названия, свободный среди всех категорий (кроме самой правимой) */
function autoSlug(name: string | null, exceptId?: string): string {
  return uniqueSlug(slugify(name ?? ""), (slug) => slugTaken(slug, exceptId));
}

/**
 * Новый id: непрозрачный room_<hex>, как svc_<hex> у услуг. Не совпадает ни с категорией, ни с
 * room_id какой-либо записи — у категорий из конфига id без префикса.
 */
function newCategoryId(): string {
  for (;;) {
    const id = `room_${randomBytes(4).toString("hex")}`;
    const used =
      db.prepare("SELECT 1 FROM room_categories WHERE id = ?").get(id) ??
      db.prepare("SELECT 1 FROM bookings WHERE room_id = ? LIMIT 1").get(id);
    if (!used) return id;
  }
}

/** Черновик по одному названию: в конец «Порядка в списке», адрес из названия */
export function createRoomCategoryDraft(name: string): { id: string } {
  return db
    .transaction(() => {
      const id = newCategoryId();
      const { next } = db
        .prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM room_categories")
        .get() as { next: number };
      db.prepare(
        `INSERT INTO room_categories (id, slug, status, is_active, name, sort_order)
         VALUES (?, ?, 'draft', 0, ?, ?)`
      ).run(id, autoSlug(name), name, next);
      // Карточка новой категории начинает с Вместимости (значение — из системной вместимости,
      // появится с полем); владелец может её снять. Площадь — ручная, её добавляют со значением
      writeCardSpecs(id, [{ key: "capacity", value: null }]);
      return { id };
    })
    .immediate();
}

// ── Правка ──────────────────────────────────────────────────────────────────────────────────

/** Запись, мешающая правке категории: показывается владельцу списком со ссылками */
export interface ConflictRecord {
  id: number;
  /** Номер заявки (задача 11): строка — один номер, владельцу показывается номер заявки */
  requestId: number;
  guestName: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  status: BookingStatus;
}

export type RoomCategoryUpdateResult =
  | { ok: true }
  | { ok: false; error: "not_found" }
  /** Адрес закреплён публикацией */
  | { ok: false; error: "slug_locked" }
  | { ok: false; error: "slug_taken" }
  /** Опубликованной категории нельзя очистить обязательное поле */
  | { ok: false; error: "required_missing"; fields: RoomCategoryFieldKey[] }
  /** Номеров меньше, чем записей в самую загруженную ночь */
  | { ok: false; error: "units_conflict"; needed: number; night: string; records: ConflictRecord[] }
  /** Есть записи в работе с бо́льшим числом гостей */
  | { ok: false; error: "capacity_conflict"; records: ConflictRecord[] }
  /** Выбранного удобства уже нет в каталоге (удалили, пока форма была открыта) */
  | { ok: false; error: "amenity_missing" }
  /** Блок «Главное в номере» показывается, а заголовка или текста у него в итоге нет */
  | { ok: false; error: "feature_incomplete"; fields: ("heading" | "text")[] }
  /** Характеристики карточки: больше 4, повтор типа или ручная без значения */
  | { ok: false; error: "card_specs_invalid"; problem: RoomCardSpecsProblem }
  /** Продажу меняют только у опубликованной категории: черновик в продажу не пускает и PATCH */
  | { ok: false; error: "draft" }
  /** Фото категории изменили в другой вкладке: `current` — их актуальный список */
  | { ok: false; error: "media_conflict"; current: ServiceMediaImage[] }
  /** Новое фото не найдено или выведено из оборота (убрано уборкой) */
  | { ok: false; error: "media_missing" | "media_trashed"; mediaId: number }
  /** Одно фото дважды или больше предела */
  | { ok: false; error: "media_duplicate" | "media_too_many" };

/**
 * Правка категории: поля, если прислан — весь набор выбранных удобств, и если прислан — меняемые
 * поля «Главного в номере» (null — очистить)
 */
export type RoomCategoryPatch = Partial<RoomCategoryFields> & {
  /** Весь набор выбранных удобств в порядке категории */
  amenityIds?: number[];
  feature?: Partial<RoomFeatureFields>;
  /** Весь набор характеристик карточки в выбранном порядке */
  cardSpecs?: RoomCardSpecChoice[];
  /** Фото: новый список по порядку (первое — главное) и тот, на который опирался редактор */
  media?: ServiceMediaPatch;
  /**
   * Продажа опубликованной категории (то же правило, что у `setRoomCategorySale`). Первую публикацию
   * это не заменяет: у черновика — отказ `draft`, статус и закреплённый адрес не меняются
   */
  isActive?: boolean;
};

const FEATURE_COLUMN: Record<keyof RoomFeatureFields, string> = {
  enabled: "feature_enabled",
  eyebrow: "feature_eyebrow",
  heading: "feature_heading",
  text: "feature_text",
};

const CONFLICT_COLUMNS = "id, request_id AS requestId, guest_name AS guestName, check_in AS checkIn, check_out AS checkOut, guests, status";

/**
 * Уменьшение числа номеров: сколько их нужно по записям, которые держат номер (правило — только
 * lib/roomHold.ts), с «сегодня» отеля и без горизонта; и какие записи держат самую загруженную ночь.
 */
function unitsConflict(roomId: string, units: number, now: Date) {
  const today = hotelToday(now);
  const hold = roomHoldCondition(now);
  const ranges = db
    .prepare(`SELECT check_in AS checkIn, check_out AS checkOut FROM bookings WHERE room_id = ? AND ${hold.sql} AND check_out > ?`)
    .all(roomId, ...hold.params, today) as { checkIn: string; checkOut: string }[];
  const peak = peakLoadFrom(ranges, today);
  if (peak.night === null || peak.load <= units) return null;
  const records = db
    .prepare(
      `SELECT ${CONFLICT_COLUMNS} FROM bookings
       WHERE room_id = ? AND ${hold.sql} AND check_in <= ? AND check_out > ?
       ORDER BY check_in, id`
    )
    .all(roomId, ...hold.params, peak.night, peak.night) as ConflictRecord[];
  return { needed: peak.load, night: peak.night, records };
}

/**
 * Уменьшение вместимости: записи «в работе» (заявка ещё может стать бронью — подтверждение
 * вместимость не проверяет) с выездом сегодня или позже и с бо́льшим числом гостей.
 */
function capacityConflicts(roomId: string, capacity: number, now: Date): ConflictRecord[] {
  return db
    .prepare(
      `SELECT ${CONFLICT_COLUMNS} FROM bookings
       WHERE room_id = ? AND status IN (${placeholders(IN_PROGRESS_STATUSES)})
         AND check_out >= ? AND guests > ?
       ORDER BY check_in, id`
    )
    .all(roomId, ...IN_PROGRESS_STATUSES, hotelToday(now), capacity) as ConflictRecord[];
}

/**
 * Правка любых полей категории; в `patch` — только меняемые, null — очистить. У черновика
 * поле может остаться пустым; у опубликованной обязательное — нет, и адрес не меняется.
 * У черновика адрес, который ещё следует за названием, переименование меняет вместе с ним;
 * исправленный вручную — нет. Удобства (`amenityIds`) — набор целиком в порядке категории, у
 * черновика тоже; на продажу и обязательность они не влияют. Характеристики карточки
 * (`cardSpecs`) — набор целиком, не больше 4, ручным нужно значение. «Главное в номере» (`feature`) — только присланные поля;
 * показ проверяется по итоговому блоку (строка + правка): включённому нужны заголовок и текст,
 * выключенный хранится и неполным. На публикацию и продажу блок не влияет. Фото (`media`) — весь
 * список по порядку с подписями на связях, у черновика тоже: сначала сверяется `expected` с базой
 * (изменили в другой вкладке — `media_conflict`, ничего не записано), потом проверяется итоговый
 * список; файл из списка не удаляется — ненужные файлы убирает уборка (lib/db/mediaLifecycle.ts).
 * Продажа (`isActive`) — только у опубликованной (у черновика отказ `draft` без записи), в той же
 * транзакции и с тем же зеркалом, что у `setRoomCategorySale`; первую публикацию не заменяет.
 * На публикацию и продажу фото не влияют. `now` — для проверок.
 */
export function updateRoomCategory(roomId: string, patch: RoomCategoryPatch, now: Date = new Date()): RoomCategoryUpdateResult {
  return db
    .transaction((): RoomCategoryUpdateResult => {
      const row = readAdminRow(roomId);
      if (!row) return { ok: false, error: "not_found" };
      const published = row.status === "published";
      const { amenityIds, feature, cardSpecs, media, isActive, ...fields } = patch;
      const next: Partial<RoomCategoryFields> = { ...fields };

      // Фото — первыми и до любой записи: транзакция, вернувшая отказ, всё равно фиксируется.
      // Устаревшая вкладка узнаёт об этом до остальных проверок и ничего не теряет
      const currentMedia = media ? mediaStateOf(roomId) : [];
      if (media) {
        if (!sameMediaState(currentMedia, media.expected)) return { ok: false, error: "media_conflict", current: roomImages(roomId) };
        const ids = media.items.map((item) => item.mediaId);
        if (new Set(ids).size !== ids.length) return { ok: false, error: "media_duplicate" };
        if (ids.length > ROOM_MEDIA_MAX) return { ok: false, error: "media_too_many" };
        // Уже привязанное остаётся допустимым; новое должно существовать и быть в обороте
        // (привязка из корзины отклоняется и триггером базы — здесь понятный ответ до записи)
        const linked = new Set(currentMedia.map((entry) => entry.mediaId));
        for (const mediaId of ids) {
          if (linked.has(mediaId)) continue;
          const found = db.prepare("SELECT trashed_at FROM media WHERE id = ?").get(mediaId) as { trashed_at: string | null } | undefined;
          if (!found) return { ok: false, error: "media_missing", mediaId };
          if (found.trashed_at !== null) return { ok: false, error: "media_trashed", mediaId };
        }
      }

      if (isActive !== undefined && saleRefusal(row) === "draft") return { ok: false, error: "draft" };

      if (published) {
        if (next.slug !== undefined && next.slug !== row.slug) return { ok: false, error: "slug_locked" };
        delete next.slug;
        const merged = { ...fieldsFromRow(row), ...next };
        const missing = missingForPublish(merged);
        if (missing.length > 0) return { ok: false, error: "required_missing", fields: missing };
      } else if (next.slug === null || next.slug === "") {
        next.slug = autoSlug(next.name !== undefined ? next.name : row.name, roomId);
      } else if (next.slug !== undefined) {
        if (next.slug !== row.slug && slugTaken(next.slug, roomId)) return { ok: false, error: "slug_taken" };
      } else if (next.name !== undefined && row.slug === autoSlug(row.name, roomId)) {
        next.slug = autoSlug(next.name, roomId);
      }

      if (next.unitsCount != null && row.units_count !== null && next.unitsCount < row.units_count) {
        const conflict = unitsConflict(roomId, next.unitsCount, now);
        if (conflict) return { ok: false, error: "units_conflict", ...conflict };
      }
      if (next.capacity != null && row.capacity !== null && next.capacity < row.capacity) {
        const records = capacityConflicts(roomId, next.capacity, now);
        if (records.length > 0) return { ok: false, error: "capacity_conflict", records };
      }
      // Все отказы — до первой записи: транзакция, вернувшая отказ, всё равно фиксируется
      if (amenityIds !== undefined && missingAmenities(amenityIds).length > 0) return { ok: false, error: "amenity_missing" };
      if (cardSpecs !== undefined) {
        const problem = roomCardSpecsProblem(cardSpecs);
        if (problem) return { ok: false, error: "card_specs_invalid", problem };
      }
      if (feature !== undefined) {
        const merged = { ...featureFromRow(row), ...feature };
        const missingFeature = missingForFeature(merged);
        if (merged.enabled && missingFeature.length > 0) return { ok: false, error: "feature_incomplete", fields: missingFeature };
      }

      const keys = Object.keys(next) as RoomCategoryFieldKey[];
      if (keys.length > 0) {
        const values: Record<string, unknown> = { roomId };
        for (const key of keys) {
          values[COLUMN[key]] = key === "keyFeatures" ? JSON.stringify(next.keyFeatures ?? []) : next[key];
        }
        db.prepare(
          `UPDATE room_categories
           SET ${keys.map((key) => `${COLUMN[key]} = @${COLUMN[key]}`).join(", ")}, updated_at = datetime('now')
           WHERE id = @roomId`
        ).run(values);
      }
      if (amenityIds !== undefined) writeCategoryAmenities(roomId, amenityIds);
      if (cardSpecs !== undefined) writeCardSpecs(roomId, cardSpecs);
      const featureKeys = feature ? (Object.keys(feature) as (keyof RoomFeatureFields)[]) : [];
      if (feature && featureKeys.length > 0) {
        const values: Record<string, unknown> = { roomId };
        for (const key of featureKeys) {
          values[FEATURE_COLUMN[key]] = key === "enabled" ? (feature.enabled ? 1 : 0) : feature[key];
        }
        db.prepare(
          `UPDATE room_categories
           SET ${featureKeys.map((key) => `${FEATURE_COLUMN[key]} = @${FEATURE_COLUMN[key]}`).join(", ")}, updated_at = datetime('now')
           WHERE id = @roomId`
        ).run(values);
      }
      if (media && !sameMediaState(currentMedia, media.items)) {
        const keep = new Set(media.items.map((item) => item.mediaId));
        const linked = new Set(currentMedia.map((entry) => entry.mediaId));
        for (const entry of currentMedia) {
          if (!keep.has(entry.mediaId)) db.prepare("DELETE FROM room_category_media WHERE category_id = ? AND media_id = ?").run(roomId, entry.mediaId);
        }
        const update = db.prepare("UPDATE room_category_media SET sort_order = ?, alt = ? WHERE category_id = ? AND media_id = ?");
        const insert = db.prepare("INSERT INTO room_category_media (category_id, media_id, sort_order, alt) VALUES (?, ?, ?, ?)");
        media.items.forEach((item, index) => {
          if (linked.has(item.mediaId)) update.run(index, item.alt, roomId, item.mediaId);
          else insert.run(roomId, item.mediaId, index, item.alt);
        });
        db.prepare("UPDATE room_categories SET updated_at = datetime('now') WHERE id = ?").run(roomId);
      }
      if (isActive !== undefined) writeSale(roomId, isActive);
      if (published && (next.pricePerNight !== undefined || next.description !== undefined || isActive !== undefined)) mirrorCurrent(roomId);
      return { ok: true };
    })
    .immediate();
}

// ── Публикация и продажа ────────────────────────────────────────────────────────────────────

export type RoomCategoryPublishResult =
  | { ok: true }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "already_published" }
  | { ok: false; error: "required_missing"; fields: RoomCategoryFieldKey[] };

/** Первая публикация: категория сразу в продаже, адрес закреплён, назад в черновик пути нет */
export function publishRoomCategory(roomId: string, now: Date = new Date()): RoomCategoryPublishResult {
  return db
    .transaction((): RoomCategoryPublishResult => {
      const row = readAdminRow(roomId);
      if (!row) return { ok: false, error: "not_found" };
      if (row.status === "published") return { ok: false, error: "already_published" };
      const missing = missingForPublish(fieldsFromRow(row));
      if (missing.length > 0) return { ok: false, error: "required_missing", fields: missing };

      db.prepare(
        `UPDATE room_categories
         SET status = 'published', is_active = 1, published_at = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(toSqliteTimestamp(now), roomId);
      mirrorCurrent(roomId);
      return { ok: true };
    })
    .immediate();
}

/** Продажа меняется только у опубликованной: черновик не продаётся, пока его не опубликовали */
function saleRefusal(row: { status: string }): "draft" | null {
  return row.status === "published" ? null : "draft";
}

/** Запись продажи; зеркало для отката ставит вызывающий в той же транзакции (`mirrorCurrent`) */
function writeSale(roomId: string, isActive: boolean): void {
  db.prepare("UPDATE room_categories SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(isActive ? 1 : 0, roomId);
}

/**
 * Снять с продажи или вернуть. Правила продажи общие с `updateRoomCategory` (`isActive` в общей правке):
 * `saleRefusal` и `writeSale`; отдельная ручка осталась для совместимости.
 */
export function setRoomCategorySale(roomId: string, isActive: boolean): "ok" | "not_found" | "draft" {
  return db
    .transaction(() => {
      const row = readAdminRow(roomId);
      if (!row) return "not_found" as const;
      if (saleRefusal(row) === "draft") return "draft" as const;
      writeSale(roomId, isActive);
      mirrorCurrent(roomId);
      return "ok" as const;
    })
    .immediate();
}

export type RoomSaleBulkResult =
  | { ok: true; changed: string[]; unchanged: number }
  | { ok: false; error: "not_found"; id: string }
  | { ok: false; error: "invalid" }
  /** В списке есть черновик: публикация и продажа — не одно и то же, ничего не записано */
  | { ok: false; error: "draft"; ids: string[] }
  /** Возврат в продажу, как в редакторе, требует обязательных полей; ничего не записано */
  | { ok: false; error: "required_missing"; categories: { id: string; name: string | null; fields: RoomCategoryFieldKey[] }[] };

/**
 * Продажа нескольких категорий одной транзакцией — список «Номера» (и один переключатель в строке: список из одной
 * категории). Правила общие с `setRoomCategorySale` / `isActive` общей правки: только опубликованные (`saleRefusal`),
 * запись `writeSale` и зеркало для отката; возврат в продажу, как в редакторе, не проходит у категории без обязательных
 * полей (`missingForPublish`). Либо все, либо никто: отказ ничего не пишет. Категории, уже находящиеся в нужном
 * состоянии, не меняются. Публикацию, адрес, цены, фото, номера и брони операция не трогает.
 */
export function setRoomCategoriesSale(ids: string[], isActive: boolean): RoomSaleBulkResult {
  return db
    .transaction((): RoomSaleBulkResult => {
      if (ids.length === 0 || new Set(ids).size !== ids.length) return { ok: false, error: "invalid" };
      const rows: AdminCategoryRow[] = [];
      for (const id of ids) {
        const row = readAdminRow(id);
        if (!row) return { ok: false, error: "not_found", id };
        rows.push(row);
      }
      const drafts = rows.filter((row) => saleRefusal(row) === "draft").map((row) => row.id);
      if (drafts.length > 0) return { ok: false, error: "draft", ids: drafts };

      const targets = rows.filter((row) => (row.is_active === 1) !== isActive);
      if (isActive) {
        const incomplete = targets.flatMap((row) => {
          const fields = missingForPublish(fieldsFromRow(row));
          return fields.length > 0 ? [{ id: row.id, name: row.name, fields }] : [];
        });
        if (incomplete.length > 0) return { ok: false, error: "required_missing", categories: incomplete };
      }
      for (const row of targets) {
        writeSale(row.id, isActive);
        mirrorCurrent(row.id);
      }
      return { ok: true, changed: targets.map((row) => row.id), unchanged: rows.length - targets.length };
    })
    .immediate();
}

// ── Удаление ────────────────────────────────────────────────────────────────────────────────

/**
 * Удалить можно, только если ни одна запись bookings (в любом статусе, включая отменённые) не
 * ссылается на категорию: иначе история броней потеряет понятный тип номера. Удержаний вне
 * bookings нет — срок удержания хранится в самой записи. Связи с фото, удобствами и
 * характеристики карточки удаляются вместе с категорией. Опубликованной категории зеркало ставит
 * «не в продаже»: код до этапа 5 после отката берёт её из конфига и не должен продавать.
 */
export function deleteRoomCategory(roomId: string): "ok" | "not_found" | "has_history" {
  return db
    .transaction(() => {
      const row = readAdminRow(roomId);
      if (!row) return "not_found" as const;
      if (db.prepare("SELECT 1 FROM bookings WHERE room_id = ? LIMIT 1").get(roomId)) return "has_history" as const;

      if (row.status === "published") {
        mirrorLegacy(roomId, {
          pricePerNight: row.price_per_night,
          description: row.description ?? "",
          isActive: false,
        });
      }
      db.prepare("DELETE FROM room_category_media WHERE category_id = ?").run(roomId);
      db.prepare("DELETE FROM room_category_amenities WHERE category_id = ?").run(roomId);
      db.prepare("DELETE FROM room_category_specs WHERE category_id = ?").run(roomId);
      db.prepare("DELETE FROM room_categories WHERE id = ?").run(roomId);
      return "ok" as const;
    })
    .immediate();
}

// ── Порядок ─────────────────────────────────────────────────────────────────────────────────

/**
 * Два независимых порядка (решение владельца, этап 6):
 * - `admin` — «Порядок в списке» (sort_order): админка, шахматка, форма брони; все категории;
 * - `recommended` — «Приоритет в рекомендациях» (sort_priority): «Рекомендуемые» в каталоге и
 *   первые три на главной; только опубликованные, им проставляется 1…N.
 * `ids` — весь список в новом порядке; если состав изменился (вкладка устарела) — отказ.
 */
export function reorderRoomCategories(list: "admin" | "recommended", ids: string[]): "ok" | "stale" {
  return db
    .transaction(() => {
      const current = (
        db
          .prepare(`SELECT id FROM room_categories ${list === "recommended" ? "WHERE status = 'published'" : ""}`)
          .all() as { id: string }[]
      ).map((row) => row.id);
      const same = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => current.includes(id));
      if (!same) return "stale" as const;

      const column = list === "admin" ? "sort_order" : "sort_priority";
      const update = db.prepare(`UPDATE room_categories SET ${column} = ?, updated_at = datetime('now') WHERE id = ?`);
      ids.forEach((id, index) => update.run(list === "admin" ? index : index + 1, id));
      return "ok" as const;
    })
    .immediate();
}
