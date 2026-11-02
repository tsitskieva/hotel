import { randomBytes } from "node:crypto";
import { toSqliteTimestamp } from "@/lib/dates";
import { db } from "@/lib/db";
import { HOME_CARE_BLOCK } from "@/lib/homeCareFields";
import type { ServicePopupAction, ServiceRepresentation, ServiceShowcaseFields } from "@/lib/serviceFields";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import {
  cardTeaserTooLong,
  keyCountAllowed,
  keyFactsTooMany,
  normalizeServiceFacts,
  serviceFactsProblem,
  servicePublicProblems,
  type ServiceFactChoice,
  type ServiceFactsProblem,
  type ServicePublicProblem,
  type ServicePublicState,
} from "@/lib/servicePublicRules";
import { SERVICE_PUBLIC_LIMITS, bookingScopeSelectable, effectiveBookingScope } from "@/lib/serviceFields";
import {
  EXPANDED_INTRO_DEFAULT,
  EXPANDED_LIMITS,
  expandedProblems,
  featuresWithoutImage,
  infoFactsProblem,
  normalizeFeature,
  PAGE_MEDIA_MAX,
  PAGE_MEDIA_SLOTS,
  sameFeatures,
  type ExpandedIntro,
  type ExpandedProblem,
  type ExpandedTexts,
  type PageMediaSlot,
  type ServiceFeature,
} from "@/lib/serviceExpanded";
import { sameMediaState, SERVICE_MEDIA_MAX, type MediaStateEntry, type ServiceMediaImage, type ServiceMediaPatch } from "@/lib/serviceMedia";
import { slugify, uniqueSlug } from "@/lib/slug";
import type { BookingScope, ServiceRecord, ServiceStatus, ServiceUnit } from "@/types";

/**
 * Услуги — одна сущность (задача 20, этап 9): ядро заявки (название, короткий текст, цена, способ
 * расчёта, «предлагается гостям», порядок в форме) и витрина — карточка «Ключевых услуг» на
 * странице «Услуги» (колонки витрины, фото service_media, строка showcase_placements). Ядро
 * читают форма заявки, расчёт, письма и админка броней по id — синхронно (контракт с задачей 11).
 *
 * Пишет услуги только этот модуль (и один раз — переход витрины, lib/db/serviceShowcaseHandoff.ts).
 * Каждая запись — одна транзакция BEGIN IMMEDIATE: проверка и запись одним синхронным куском, как
 * пути записи заявок (CLAUDE.md, правило 6). Тело запроса ручки читают раньше.
 */

interface ServiceRow {
  id: string;
  name: string;
  description: string;
  price: number;
  unit: ServiceUnit;
  photo: string;
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string | null;
  display_name: string | null;
  detail_description: string | null;
  card_status: string | null;
  schedule: string | null;
  details: string;
  note: string | null;
  public_visible: number;
  representation: ServiceRepresentation | null;
  category_key: ServiceCategoryKey | null;
  category_sort_order: number | null;
  key_sort_order: number | null;
  popup_enabled: number;
  popup_description: string | null;
  popup_action: ServicePopupAction;
  slug: string | null;
  expanded_sort_order: number | null;
  expanded_published_at: string | null;
  page_label: string | null;
  page_title: string | null;
  page_intro: string | null;
  about_heading: string | null;
  about_text: string | null;
  features_heading: string | null;
  info_heading: string | null;
  page_cta: ServicePopupAction;
  promo_label: string | null;
  promo_title: string | null;
  promo_teaser: string | null;
  booking_scope: BookingScope | null;
}

function rowToService(row: ServiceRow): ServiceRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: row.price,
    unit: row.unit,
    photo: row.photo,
    isActive: Boolean(row.is_active),
    bookingScope: effectiveBookingScope(row.unit, row.booking_scope),
    category: row.category_key,
  };
}

/** Порядок в форме заявки и в админке: sort_order, новые услуги — в конец */
const ORDER = "ORDER BY sort_order, created_at, id";

export function listServices(): ServiceRecord[] {
  const rows = db.prepare(`SELECT * FROM services ${ORDER}`).all() as ServiceRow[];
  return rows.map(rowToService);
}

/** Услуги, которые сейчас предлагаются гостю */
export function listActiveServices(): ServiceRecord[] {
  const rows = db.prepare(`SELECT * FROM services WHERE is_active = 1 ${ORDER}`).all() as ServiceRow[];
  return rows.map(rowToService);
}

export function getServiceById(id: string): ServiceRecord | undefined {
  const row = db.prepare("SELECT * FROM services WHERE id = ?").get(id) as ServiceRow | undefined;
  return row ? rowToService(row) : undefined;
}

// ── Витрина ─────────────────────────────────────────────────────────────────────────────────

function showcaseOf(row: ServiceRow): ServiceShowcaseFields {
  return {
    displayName: row.display_name,
    detailDescription: row.detail_description,
    cardStatus: row.card_status as ServiceStatus | null,
    schedule: row.schedule,
    details: JSON.parse(row.details) as string[],
    note: row.note,
  };
}

/** Фото карточки: первое — обложка; подпись — на связи (service_media.alt) */
function serviceImages(id: string): ServiceMediaImage[] {
  return db
    .prepare(
      `SELECT l.media_id AS mediaId, m.path, l.alt FROM service_media l JOIN media m ON m.id = l.media_id
       WHERE l.service_id = ? ORDER BY l.sort_order, l.media_id`
    )
    .all(id) as ServiceMediaImage[];
}

/** Состояние фото для сверки и записи: порядок и подписи связей (тот же порядок, что у serviceImages) */
function mediaStateOf(id: string): MediaStateEntry[] {
  return (db.prepare("SELECT media_id AS mediaId, alt FROM service_media WHERE service_id = ? ORDER BY sort_order, media_id").all(id) as MediaStateEntry[]).map(
    ({ mediaId, alt }) => ({ mediaId, alt })
  );
}

/**
 * Встречается ли услуга хоть в одной записи — в любом статусе, включая отменённые и отклонённые:
 * они остаются в истории. Точное сравнение элемента JSON-списка, не подстрока.
 */
function usedInBookings(id: string): boolean {
  return db.prepare("SELECT 1 FROM bookings, json_each(bookings.upsell_ids) AS j WHERE j.value = ? LIMIT 1").get(id) !== undefined;
}

/**
 * Выбрана ли услуга в блоке «Сервис и забота» на главной — размещение хранится и у недоступной гостю
 * услуги, и у выключенного блока. Удалить такую услугу — значит тихо убрать её с главной (и, может быть,
 * скрыть весь блок), поэтому сначала её убирают с главной.
 */
function onHomeBlock(id: string): boolean {
  return db.prepare("SELECT 1 FROM showcase_placements WHERE service_id = ? AND block = ?").get(id, HOME_CARE_BLOCK) !== undefined;
}

/** Публичный контекст услуги (шаг C3) с местами в блоках — их задаёт запись, редактор только показывает */
export interface ServicePublicAdmin extends ServicePublicState {
  keySortOrder: number | null;
  categorySortOrder: number | null;
}

function publicOf(row: ServiceRow): ServicePublicAdmin {
  return {
    visible: Boolean(row.public_visible),
    representation: row.representation,
    category: row.category_key,
    popupEnabled: Boolean(row.popup_enabled),
    popupDescription: row.popup_description,
    popupAction: row.popup_action,
    keySortOrder: row.key_sort_order,
    categorySortOrder: row.category_sort_order,
  };
}

/** Факты услуги по порядку */
function factCountOf(id: string): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM service_facts WHERE service_id = ?").get(id) as { n: number }).n;
}

function factsOf(id: string): ServiceFactChoice[] {
  return db.prepare("SELECT fact_key AS key, value FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id) as ServiceFactChoice[];
}

// ── Расширенная услуга (C8): страница и промо ─────────────────────────────────────────────

/** Колонки текстов страницы и промо */
const EXPANDED_COLUMN: Record<keyof ExpandedTexts, keyof ServiceRow> = {
  label: "page_label",
  title: "page_title",
  intro: "page_intro",
  aboutHeading: "about_heading",
  aboutText: "about_text",
  featuresHeading: "features_heading",
  infoHeading: "info_heading",
  cta: "page_cta",
  promoLabel: "promo_label",
  promoTitle: "promo_title",
  promoTeaser: "promo_teaser",
};

function expandedTextsOf(row: ServiceRow): ExpandedTexts {
  const texts = Object.fromEntries(Object.entries(EXPANDED_COLUMN).map(([key, column]) => [key, row[column]])) as unknown as ExpandedTexts;
  return { ...texts, cta: row.page_cta === "contact" ? "contact" : "none" };
}

/** Фото места страницы по порядку: адрес файла и связь (как serviceImages) */
function pageImages(id: string, slot: PageMediaSlot): ServiceMediaImage[] {
  return db
    .prepare(
      `SELECT l.media_id AS mediaId, m.path, l.alt FROM service_page_media l JOIN media m ON m.id = l.media_id
       WHERE l.service_id = ? AND l.slot = ? ORDER BY l.sort_order, l.media_id`
    )
    .all(id, slot) as ServiceMediaImage[];
}

function pageMediaStateOf(id: string, slot: PageMediaSlot): MediaStateEntry[] {
  return pageImages(id, slot).map(({ mediaId, alt }) => ({ mediaId, alt }));
}

function allPageImages(id: string): Record<PageMediaSlot, ServiceMediaImage[]> {
  return Object.fromEntries(PAGE_MEDIA_SLOTS.map((slot) => [slot, pageImages(id, slot)])) as Record<PageMediaSlot, ServiceMediaImage[]>;
}

/** Пункт «Что входит» для редактора: с адресом фото */
export interface ServiceFeatureAdmin extends ServiceFeature {
  path: string | null;
}

function featuresOf(id: string): ServiceFeatureAdmin[] {
  return db
    .prepare(
      `SELECT f.title, f.description, f.fact, f.media_id AS mediaId, f.alt, m.path FROM service_features f
       LEFT JOIN media m ON m.id = f.media_id WHERE f.service_id = ? ORDER BY f.sort_order`
    )
    .all(id) as ServiceFeatureAdmin[];
}

const featureState = (features: ServiceFeatureAdmin[]): ServiceFeature[] =>
  features.map(({ title, description, fact, mediaId, alt }) => ({ title, description, fact, mediaId, alt }));

function infoFactsOf(id: string): ServiceFactChoice[] {
  return db.prepare("SELECT fact_key AS key, value FROM service_info_facts WHERE service_id = ? ORDER BY sort_order").all(id) as ServiceFactChoice[];
}

/** Расширенная часть услуги для редактора: хранится и у скрытой, и при другом представлении */
export interface ServiceExpandedAdmin {
  /** Адрес страницы; null — ещё не назначен (назначит первое сохранение с «Расширенной») */
  slug: string | null;
  /** Адрес закреплён: услуга уже показывалась расширенной на сайте */
  slugLocked: boolean;
  texts: ExpandedTexts;
  pageMedia: Record<PageMediaSlot, ServiceMediaImage[]>;
  features: ServiceFeatureAdmin[];
  infoFacts: ServiceFactChoice[];
}

function expandedOf(row: ServiceRow): ServiceExpandedAdmin {
  return {
    slug: row.slug,
    slugLocked: row.expanded_published_at !== null,
    texts: expandedTextsOf(row),
    pageMedia: allPageImages(row.id),
    features: featuresOf(row.id),
    infoFacts: infoFactsOf(row.id),
  };
}

/** Сколько услуг показано на сайте ключевыми и расширенными (скрытые лимит не занимают) */
export function publishedCounts(): { key: number; expanded: number } {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(representation = 'key'), 0) AS key, COALESCE(SUM(representation = 'expanded'), 0) AS expanded
       FROM services WHERE public_visible = 1`
    )
    .get() as { key: number; expanded: number };
  return row;
}

export interface ServiceAdmin extends ServiceRecord {
  /** Явный выбор «на номер / на всю заявку» как он записан; null — действует правило. `bookingScope` — итог */
  bookingScopeChoice: BookingScope | null;
  showcase: ServiceShowcaseFields;
  /** Публичный контекст (шаг C3) */
  public: ServicePublicAdmin;
  facts: ServiceFactChoice[];
  /** Фото услуги по порядку: первое — главное. mediaId и alt — состояние связи, на которое опирается expected правки */
  images: ServiceMediaImage[];
  /** Страница и промо расширенной услуги (C8) */
  expanded: ServiceExpandedAdmin;
  /** Встречалась в заявках — удалить нельзя */
  usedInBookings: boolean;
  /** Её показывает блок, который пока настраивает разработчик, — удалить нельзя */
  onHome: boolean;
  createdAt: string;
  updatedAt: string | null;
}

function toAdmin(row: ServiceRow): ServiceAdmin {
  return {
    ...rowToService(row),
    bookingScopeChoice: row.booking_scope,
    showcase: showcaseOf(row),
    public: publicOf(row),
    facts: factsOf(row.id),
    images: serviceImages(row.id),
    expanded: expandedOf(row),
    usedInBookings: usedInBookings(row.id),
    onHome: onHomeBlock(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listServicesForAdmin(): ServiceAdmin[] {
  return (db.prepare(`SELECT * FROM services ${ORDER}`).all() as ServiceRow[]).map(toAdmin);
}

export function getServiceForAdmin(id: string): ServiceAdmin | undefined {
  const row = db.prepare("SELECT * FROM services WHERE id = ?").get(id) as ServiceRow | undefined;
  return row ? toAdmin(row) : undefined;
}

// ── Запись ──────────────────────────────────────────────────────────────────────────────────

export interface ServiceInput {
  name: string;
  description: string;
  price: number;
  unit: ServiceUnit;
}

/**
 * Новая услуга — безопасная (решение владельца, этап 9): не предлагается в форме заявки и не
 * показывается в «Ключевых услугах». Владелец заполняет её и сам включает нужное. Отдельного
 * статуса «черновик» нет: это оба выключенных состояния.
 */
export function createService(input: ServiceInput): ServiceRecord {
  const id = db.transaction(() => insertService(input)).immediate();
  return getServiceById(id)!;
}

/** Строка в базу: выключенная услуга в конец порядка заявки. Вызывать внутри транзакции записи */
function insertService(input: ServiceInput): string {
  // id не показывается людям, но попадает в upsell_ids броней — он должен быть уникальным навсегда
  const id = `svc_${randomBytes(4).toString("hex")}`;
  const { next } = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM services").get() as { next: number };
  db.prepare(
    `INSERT INTO services (id, name, description, price, unit, is_active, sort_order)
     VALUES (@id, @name, @description, @price, @unit, 0, @sortOrder)`
  ).run({ ...input, id, sortOrder: next });
  return id;
}

/**
 * Ключ сравнения названий услуг: без учёта регистра, крайних и повторяющихся пробелов. Регистр
 * приводит JS, а не SQL: `lower()` SQLite не знает кириллицы.
 */
export function serviceNameKey(name: string): string {
  return name.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU");
}

export type ServiceCreateResult =
  | { ok: true; service: ServiceRecord }
  /** Такое название уже есть у услуги `id` (по названию или по заголовку на сайте) */
  | { ok: false; error: "name_taken"; id: string; name: string };

/**
 * Создание услуги владельцем («Добавить услугу» в админке): то же, что createService, плюс отказ при
 * совпадении названия. Совпадение — с названием (`name`, под ним услугу видят заявка и письма) или
 * с заголовком на сайте (`display_name`) любой услуги, по `serviceNameKey`. Проверка и вставка — одна
 * транзакция BEGIN IMMEDIATE: две одновременные заявки на одно название не пройдут обе, ни в этом
 * процессе, ни в соседнем. Схемы-ограничения на `name` нет и не вводится: уже существующие дубли не
 * трогаются, правило действует только на создание. Название сохраняется со сжатыми пробелами.
 *
 * Цена 0 и способ «разово» у новой услуги — не выбор владельца, а прежнее состояние «стоимость не
 * выбрана» (`serviceCostMode`: непредлагаемая с ценой 0): включить её в заявку можно только явно
 * указав цену (`price_choice_required`, updateService).
 */
export function createServiceUnique(input: ServiceInput): ServiceCreateResult {
  const name = input.name.replace(/\s+/g, " ").trim();
  const key = serviceNameKey(name);
  return db
    .transaction((): ServiceCreateResult => {
      const rows = db.prepare("SELECT id, name, display_name FROM services").all() as { id: string; name: string; display_name: string | null }[];
      const same = rows.find((row) => serviceNameKey(row.name) === key || (row.display_name !== null && serviceNameKey(row.display_name) === key));
      if (same) return { ok: false, error: "name_taken", id: same.id, name: same.display_name?.trim() ? same.display_name : same.name };
      const id = insertService({ ...input, name });
      return { ok: true, service: getServiceById(id)! };
    })
    .immediate();
}

/** Правка: только присланные поля. Витрина и публичный контекст — частично, по полям */
export interface ServicePatch {
  name?: string;
  description?: string;
  price?: number;
  unit?: ServiceUnit;
  /** Предлагать гостям в форме заявки */
  isActive?: boolean;
  /** «На номер / на всю заявку». «На всю заявку» у услуги «с человека» — отказ `scope_not_allowed` */
  bookingScope?: BookingScope;
  showcase?: Partial<ServiceShowcaseFields>;
  /** Публичный контекст (шаг C3) */
  public?: Partial<ServicePublicState>;
  /** Факты — весь набор в новом порядке */
  facts?: ServiceFactChoice[];
  /**
   * Фото (C7, M4): новое состояние целиком и `expected` — каким его видел редактор. Не прислано —
   * фото не трогаются и не сверяются. Сверка и запись — в той же транзакции, что весь PATCH
   */
  media?: ServiceMediaPatch;
  /**
   * Расширенная услуга (C8): тексты страницы и промо по полям, адрес (до первой публикации).
   * Фото мест и пункты «Что входит» — новое состояние целиком со своим `expected`, как фото услуги;
   * факты «Полезно знать» — весь набор по порядку, как факты услуги
   */
  expanded?: Partial<ExpandedTexts> & { slug?: string };
  pageMedia?: Partial<Record<PageMediaSlot, ServiceMediaPatch>>;
  features?: { items: ServiceFeature[]; expected: ServiceFeature[] };
  infoFacts?: ServiceFactChoice[];
}

/** Актуальные фото мест и пункты страницы — при конфликте с другой вкладкой */
export interface ExpandedConflictState {
  pageMedia: Record<PageMediaSlot, ServiceMediaImage[]>;
  features: ServiceFeatureAdmin[];
}

export type ServicePatchError =
  | { ok: false; error: "not_found" | "price_choice_required" | "scope_not_allowed" }
  | { ok: false; error: ServicePublicProblem }
  /** Показанных ключевых стало бы 1 или больше 4; `count` — сколько было бы */
  | { ok: false; error: "key_count_invalid"; count: number }
  /** Показанных расширенных стало бы больше 3 */
  | { ok: false; error: "expanded_limit"; count: number }
  | { ok: false; error: "facts_invalid"; problem: ServiceFactsProblem }
  /** Фото услуги изменились после того, как редактор их получил: `current` — актуальные; ничего не записано */
  | { ok: false; error: "media_conflict"; current: ServiceMediaImage[] }
  /** Нет такого изображения; оно в корзине (его вывела уборка); один файл дважды; слишком много фото */
  | { ok: false; error: "media_missing" | "media_trashed"; mediaId: number }
  | { ok: false; error: "media_duplicate" | "media_too_many" }
  /** Показанной расширенной не хватает содержимого (C8): `problems` — всё, чего нет; ничего не записано */
  | { ok: false; error: "expanded_incomplete"; problems: ExpandedProblem[]; missingImage: number[] }
  /** Фото мест страницы или пункты изменили в другой вкладке: `current` — актуальные; ничего не записано */
  | { ok: false; error: "expanded_conflict"; current: ExpandedConflictState }
  /** Адрес уже закреплён публикацией; такой адрес у другой услуги */
  | { ok: false; error: "slug_locked" | "slug_taken" }
  | { ok: false; error: "features_too_many" }
  | { ok: false; error: "info_facts_invalid"; problem: ServiceFactsProblem }
  /** Текст промо расширенной длиннее общего лимита карточки: изменённый, или у услуги, которую показывают впервые */
  | { ok: false; error: "promo_teaser_too_long" }
  /** У ключевой больше SERVICE_PUBLIC_LIMITS.keyCardFacts фактов: набор изменён, или услугу показывают ключевой впервые */
  | { ok: false; error: "key_facts_too_many" }
  /** Подробности (окно) у ключевой не бывают: включить или настроить их нельзя */
  | { ok: false; error: "popup_not_for_key" };

export type ServicePatchResult = { ok: true } | ServicePatchError;

const SHOWCASE_COLUMN: Record<keyof ServiceShowcaseFields, string> = {
  displayName: "display_name",
  detailDescription: "detail_description",
  cardStatus: "card_status",
  schedule: "schedule",
  details: "details",
  note: "note",
};

const PUBLIC_COLUMN: Record<keyof ServicePublicState, string> = {
  visible: "public_visible",
  representation: "representation",
  category: "category_key",
  popupEnabled: "popup_enabled",
  popupDescription: "popup_description",
  popupAction: "popup_action",
};

const toColumn = (value: unknown) => (typeof value === "boolean" ? (value ? 1 : 0) : value);

/**
 * Можно ли привязать изображения `ids` (новые для места связи — не из `linked`): существуют и не в
 * корзине. То же правит триггер базы для любого писателя; здесь — понятный отказ без записи
 */
function newMediaProblem(ids: number[], linked: Set<number>): ServicePatchError | null {
  for (const mediaId of ids) {
    if (linked.has(mediaId)) continue;
    const media = db.prepare("SELECT trashed_at FROM media WHERE id = ?").get(mediaId) as { trashed_at: string | null } | undefined;
    if (!media) return { ok: false, error: "media_missing", mediaId };
    if (media.trashed_at !== null) return { ok: false, error: "media_trashed", mediaId };
  }
  return null;
}

/** Тексты расширенной из правки — без адреса (он пишется отдельно) */
function stripSlug(patch: ServicePatch["expanded"]): Partial<ExpandedTexts> {
  if (!patch) return {};
  const { slug, ...texts } = patch;
  void slug;
  return Object.fromEntries(Object.entries(texts).filter(([, value]) => value !== undefined));
}

/** Занят ли адрес страницы другой услугой, не `exceptId` */
function slugTaken(slug: string, exceptId: string): boolean {
  return db.prepare("SELECT 1 FROM services WHERE slug = ? AND id <> ?").get(slug, exceptId) !== undefined;
}

/**
 * Правка услуги одной транзакцией BEGIN IMMEDIATE: проверки по итоговому состоянию (строка +
 * правка) и запись ядра, витрины, публичного контекста и фактов вместе. Любой отказ не пишет
 * ничего, даже остальные поля той же правки. Блокировка записи берётся до чтения, поэтому
 * подсчёт показанных ключевых и расширенных и запись не перемежаются с другой правкой — ни в
 * этом процессе, ни в соседнем.
 *
 * Правила (решения владельца, шаги C2–C3):
 * - заявка и сайт независимы: «предлагать» и «показывать» не включают и не выключают друг друга;
 * - скрытая с сайта услуга хранит представление, категорию, факты и pop-up как есть;
 * - показанной нужно представление, обычной — категория, ключевой — текст карточки и фото;
 * - показанных ключевых 0 или 2–4, расширенных до 3. Проверяется, только если правка меняет,
 *   показана ли эта услуга ключевой (расширенной): правка цены не упирается в чужой состав.
 *   Довести состав до допустимого по одной услуге нельзя — это инструмент блока (setKeyComposition);
 * - места показанных ключевых всегда 0..N−1 без пропусков: показанная по одной встаёт в конец
 *   блока, скрытая освобождает место (renumberShownKeys);
 * - места показанных обычных в категории — так же 0..N−1: появилась в категории (показали, сделали
 *   обычной, перенесли в другую) — в конец, ушла — места нет, остальные смыкаются (settleOrdinaryPlaces);
 * - «Стоимость» у предлагаемой услуги — из цены (значение не хранится); выключили «предлагать» —
 *   нужно ручное значение или убрать факт (иначе отказ); включили — ручное значение снимается;
 * - включили «предлагать» — услуга встаёт в конец формы заявки, порядок остальных не меняется;
 * - стоимость в заявке: цена 0 — «Бесплатно», больше 0 — «Платно». Включить услугу с ценой 0, не
 *   прислав цену в той же правке, нельзя (`price_choice_required`): у непредлагаемой 0 — не решено;
 * - расширенная (C8): показанной нужно всё обязательное содержимое страницы и промо
 *   (lib/serviceExpanded.ts) — по итоговому состоянию; правка, которая сделала бы показанную
 *   неготовой, отклоняется целиком (`expanded_incomplete`), скрытая хранит любой черновик. Адрес
 *   назначается при первом выборе «Расширенной» и закрепляется первой публикацией; место в промо —
 *   как у ключевых: показанная встаёт в конец, ушедшая освобождает место.
 */
export function updateService(id: string, patch: ServicePatch): ServicePatchResult {
  return db
    .transaction((): ServicePatchResult => {
      const row = db.prepare("SELECT * FROM services WHERE id = ?").get(id) as ServiceRow | undefined;
      if (!row) return { ok: false, error: "not_found" };

      // ── фото: сверка с тем, что видел редактор, — первой, до остальных проверок ──
      // Не совпало (изменили состав, порядок или подпись) — отказ без записи: ни фото, ни текстов
      // этой же правки. Остальные поля services это не касается: их правила прежние
      const currentMedia = patch.media ? mediaStateOf(id) : [];
      if (patch.media && !sameMediaState(currentMedia, patch.media.expected)) {
        return { ok: false, error: "media_conflict", current: serviceImages(id) };
      }
      if (patch.media) {
        const ids = patch.media.items.map((item) => item.mediaId);
        if (new Set(ids).size !== ids.length) return { ok: false, error: "media_duplicate" };
        if (ids.length > SERVICE_MEDIA_MAX) return { ok: false, error: "media_too_many" };
        // Допустимость привязки — по тому, что в базе сейчас: новые связи только на существующие
        // изображения не из корзины (то же правит триггер базы для любого писателя)
        const unusable = newMediaProblem(ids, new Set(currentMedia.map((entry) => entry.mediaId)));
        if (unusable) return unusable;
      }

      // ── страница расширенной услуги (C8): сверка фото мест и пунктов с тем, что видел редактор ──
      const currentPage = new Map<PageMediaSlot, MediaStateEntry[]>();
      for (const slot of PAGE_MEDIA_SLOTS) if (patch.pageMedia?.[slot]) currentPage.set(slot, pageMediaStateOf(id, slot));
      const currentFeatures = patch.features ? featuresOf(id) : [];
      const pageConflict =
        [...currentPage].some(([slot, current]) => !sameMediaState(current, patch.pageMedia![slot]!.expected)) ||
        (patch.features !== undefined && !sameFeatures(featureState(currentFeatures), patch.features.expected));
      if (pageConflict) return { ok: false, error: "expanded_conflict", current: { pageMedia: allPageImages(id), features: featuresOf(id) } };
      for (const [slot, current] of currentPage) {
        const ids = patch.pageMedia![slot]!.items.map((item) => item.mediaId);
        if (new Set(ids).size !== ids.length) return { ok: false, error: "media_duplicate" };
        if (ids.length > PAGE_MEDIA_MAX[slot]) return { ok: false, error: "media_too_many" };
        const unusable = newMediaProblem(ids, new Set(current.map((entry) => entry.mediaId)));
        if (unusable) return unusable;
      }
      const nextFeatures = patch.features ? patch.features.items.map(normalizeFeature) : null;
      if (nextFeatures) {
        if (nextFeatures.length > EXPANDED_LIMITS.featuresMax) return { ok: false, error: "features_too_many" };
        const ids = nextFeatures.flatMap((feature) => (feature.mediaId === null ? [] : [feature.mediaId]));
        const unusable = newMediaProblem(ids, new Set(currentFeatures.flatMap((feature) => (feature.mediaId === null ? [] : [feature.mediaId]))));
        if (unusable) return unusable;
      }

      // ── итоговое состояние ──
      if (patch.bookingScope === "request" && !bookingScopeSelectable(patch.unit ?? row.unit)) return { ok: false, error: "scope_not_allowed" };
      const teaser = patch.showcase?.detailDescription !== undefined ? patch.showcase.detailDescription : row.detail_description;

      const wasActive = Boolean(row.is_active);
      const isActive = patch.isActive ?? wasActive;
      const was = publicOf(row);
      const wasShownKey = was.visible && was.representation === "key";
      const next: ServicePublicState = {
        visible: patch.public?.visible ?? was.visible,
        representation: patch.public?.representation !== undefined ? patch.public.representation : was.representation,
        category: patch.public?.category !== undefined ? patch.public.category : was.category,
        popupEnabled: patch.public?.popupEnabled ?? was.popupEnabled,
        popupDescription: patch.public?.popupDescription !== undefined ? patch.public.popupDescription : was.popupDescription,
        popupAction: patch.public?.popupAction ?? was.popupAction,
      };
      // Подробности (окно) у ключевой не бывают: ни включить, ни настроить. Прежние значения колонок
      // остаются как есть (вернув услуге «Обычную», владелец найдёт их), сайт их у ключевой не читает
      if (
        next.representation === "key" &&
        (patch.public?.popupEnabled === true || patch.public?.popupDescription !== undefined || patch.public?.popupAction !== undefined)
      ) {
        return { ok: false, error: "popup_not_for_key" };
      }
      // Короткое описание карточки: новый или изменённый текст — не длиннее общего лимита, как бы услуга
      // ни была показана; прежний длинный текст запись не трогает, пока его не меняют
      const newTeaser = patch.showcase?.detailDescription;
      if (newTeaser !== undefined && (newTeaser ?? "").trim() !== (row.detail_description ?? "").trim() && cardTeaserTooLong(newTeaser)) {
        return { ok: false, error: "key_teaser_too_long" };
      }
      const newPromoTeaser = patch.expanded?.promoTeaser;
      if (newPromoTeaser !== undefined && (newPromoTeaser ?? "").trim() !== (row.promo_teaser ?? "").trim() && cardTeaserTooLong(newPromoTeaser)) {
        return { ok: false, error: "promo_teaser_too_long" };
      }
      // Есть ли фото — по итоговому состоянию: присланное в этой же правке или прежнее
      const hasImage = patch.media ? patch.media.items.length > 0 : db.prepare("SELECT 1 FROM service_media WHERE service_id = ?").get(id) !== undefined;
      const [problem] = servicePublicProblems(next, { teaser, hasImage, checkTeaserLength: !wasShownKey });
      if (problem) return { ok: false, error: problem };

      // Состав блоков — только если правка меняет, показана ли услуга ключевой / расширенной
      const counts = publishedCounts();
      const shownAs = (state: { visible: boolean; representation: ServiceRepresentation | null }, as: ServiceRepresentation) =>
        state.visible && state.representation === as;
      for (const as of ["key", "expanded"] as const) {
        const before = shownAs(was, as);
        const after = shownAs(next, as);
        if (before === after) continue;
        const count = counts[as] + (after ? 1 : -1);
        if (as === "key" && !keyCountAllowed(count)) return { ok: false, error: "key_count_invalid", count };
        if (as === "expanded" && count > SERVICE_PUBLIC_LIMITS.expandedMax) return { ok: false, error: "expanded_limit", count };
      }

      // Включили «предлагать» услугу с ценой 0, не прислав цену: 0 у непредлагаемой — «ещё не решено»
      // (перенос C2), а не «бесплатно». Бесплатно или платно — явный выбор: цена в той же правке
      const price = patch.price ?? row.price;
      if (isActive && !wasActive && price === 0 && patch.price === undefined) return { ok: false, error: "price_choice_required" };

      // Факты: присланный набор или прежний, если меняется «предлагать» (от него зависит «Стоимость»)
      const factsChanged = patch.facts !== undefined || isActive !== wasActive;
      const facts = patch.facts ?? factsOf(id);
      // Ключевая: до keyCardFacts фактов. Больше у уже показанной не трогаем, пока набор не меняют
      if (next.visible && next.representation === "key" && keyFactsTooMany(facts.length) && (patch.facts !== undefined || !wasShownKey)) {
        return { ok: false, error: "key_facts_too_many" };
      }
      if (factsChanged) {
        // Включили «предлагать»: ручная «Стоимость» больше не источник — значение из цены
        const checked = patch.facts === undefined && isActive && !wasActive ? normalizeServiceFacts(facts, true) : facts;
        const factsProblem = serviceFactsProblem(checked, isActive);
        if (factsProblem) return { ok: false, error: "facts_invalid", problem: factsProblem };
      }
      // «Полезно знать» — те же правила значения, что у фактов услуги, свой набор
      const infoChanged = patch.infoFacts !== undefined || isActive !== wasActive;
      const infoFacts = patch.infoFacts ?? infoFactsOf(id);
      if (infoChanged) {
        const checked = patch.infoFacts === undefined && isActive && !wasActive ? normalizeServiceFacts(infoFacts, true) : infoFacts;
        const problem = infoFactsProblem(checked, isActive);
        if (problem) return { ok: false, error: "info_facts_invalid", problem };
      }

      // Расширенная: готовность — только у показанной, по итоговому состоянию (тексты, фото мест,
      // пункты, факты «Полезно знать»). Скрытая или другое представление — черновик хранится как есть
      const wasExpanded = was.visible && was.representation === "expanded";
      const shownExpanded = next.visible && next.representation === "expanded";
      const texts = { ...expandedTextsOf(row), ...stripSlug(patch.expanded) };
      // Показываемую впервые расширенную с прежним длинным текстом промо не публикуем; уже показанная остаётся
      if (shownExpanded && !wasExpanded && cardTeaserTooLong(texts.promoTeaser)) return { ok: false, error: "promo_teaser_too_long" };
      // Правка только ядра заявки, витрины, фактов или фото услуги (цена, название, «предлагать»…) на
      // уже показанной расширенной не упирается в её содержимое: так услугу, ставшую неготовой после
      // ужесточения правил (фото пункта), можно править и снять с показа. Сайт неготовую всё равно не
      // показывает (lib/expandedServices.ts)
      const touchesExpanded =
        patch.expanded !== undefined || patch.pageMedia !== undefined || patch.features !== undefined || patch.infoFacts !== undefined || patch.public !== undefined;
      if (shownExpanded && (!wasExpanded || touchesExpanded)) {
        const count = (slot: PageMediaSlot) =>
          patch.pageMedia?.[slot] ? patch.pageMedia[slot]!.items.length : pageMediaStateOf(id, slot).length;
        const features = (nextFeatures ?? featuresOf(id)).map((feature) => ({
          title: feature.title,
          description: feature.description,
          hasImage: feature.mediaId !== null,
        }));
        const problems = expandedProblems({ texts, heroCount: count("hero"), galleryCount: count("gallery"), features, infoFactsCount: infoFacts.length });
        // Какие пункты без фото — владельцу нужен номер, а не общая фраза
        if (problems.length > 0) return { ok: false, error: "expanded_incomplete", problems, missingImage: featuresWithoutImage(features) };
      }

      // Адрес: присланный — до первой публикации и не занятый; нет адреса у расширенной — из заголовка
      let slug = row.slug;
      if (patch.expanded?.slug !== undefined && patch.expanded.slug !== row.slug) {
        if (row.expanded_published_at !== null) return { ok: false, error: "slug_locked" };
        if (slugTaken(patch.expanded.slug, id)) return { ok: false, error: "slug_taken" };
        slug = patch.expanded.slug;
      }
      if (slug === null && next.representation === "expanded") {
        const title = patch.showcase?.displayName !== undefined ? patch.showcase.displayName : row.display_name;
        slug = uniqueSlug(slugify(title?.trim() || (patch.name ?? row.name), "service"), (candidate) => slugTaken(candidate, id));
      }

      // ── запись ──
      const set: Record<string, unknown> = {};
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.description !== undefined) set.description = patch.description;
      if (patch.price !== undefined) set.price = patch.price;
      if (patch.unit !== undefined) set.unit = patch.unit;
      if (patch.isActive !== undefined) set.is_active = patch.isActive ? 1 : 0;
      // Смена единицы колонку не трогает: у «с человека» чтение и так даёт «на номер», возврат единицы возвращает выбор
      if (patch.bookingScope !== undefined) set.booking_scope = patch.bookingScope;
      for (const [key, column] of Object.entries(SHOWCASE_COLUMN) as [keyof ServiceShowcaseFields, string][]) {
        const value = patch.showcase?.[key];
        if (value === undefined) continue;
        set[column] = key === "details" ? JSON.stringify(value) : value;
      }
      for (const [key, column] of Object.entries(PUBLIC_COLUMN) as [keyof ServicePublicState, string][]) {
        if (patch.public?.[key] === undefined) continue;
        set[column] = toColumn(next[key]);
      }
      for (const [key, column] of Object.entries(EXPANDED_COLUMN) as [keyof ExpandedTexts, string][]) {
        if (patch.expanded?.[key] === undefined) continue;
        set[column] = texts[key];
      }
      if (slug !== row.slug) set.slug = slug;
      // Первая публикация расширенной закрепляет адрес; место в промо — в конце, как у ключевых
      if (shownExpanded && row.expanded_published_at === null) set.expanded_published_at = toSqliteTimestamp(new Date());
      if (shownExpanded && !wasExpanded) {
        const { last } = db
          .prepare("SELECT COALESCE(MAX(expanded_sort_order), -1) AS last FROM services WHERE public_visible = 1 AND representation = 'expanded'")
          .get() as { last: number };
        set.expanded_sort_order = last + 1;
      }
      if (!shownExpanded) set.expanded_sort_order = null;
      // Включили «предлагать» — в конец формы заявки; остальные услуги не двигаются
      if (isActive && !wasActive) {
        const { last } = db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS last FROM services").get() as { last: number };
        set.sort_order = last + 1;
      }
      // Новое место в блоке — в конце; прежнее хранится и у скрытой (вернётся на своё место)
      // Показанная ключевой по одной — в конец блока (прежнее место могло достаться другой услуге)
      const shownKeyBefore = was.visible && was.representation === "key";
      const shownKeyAfter = next.visible && next.representation === "key";
      if (shownKeyAfter && !shownKeyBefore) {
        const { last } = db
          .prepare("SELECT COALESCE(MAX(key_sort_order), -1) AS last FROM services WHERE public_visible = 1 AND representation = 'key'")
          .get() as { last: number };
        set.key_sort_order = last + 1;
      }
      // Место в категории есть только у показанной обычной: появилась в категории (показали, сделали
      // обычной, перенесли) — в конец; ушла — места нет, оставшиеся смыкаются (settleOrdinaryPlaces)
      const ordinaryBefore = shownOrdinaryIn({ visible: was.visible, representation: was.representation, category: was.category });
      const ordinaryAfter = shownOrdinaryIn(next);
      if (ordinaryAfter !== null && ordinaryAfter !== ordinaryBefore) {
        const { last } = db
          .prepare(`SELECT COALESCE(MAX(category_sort_order), -1) AS last FROM services WHERE ${SHOWN_ORDINARY} AND category_key = ? AND id <> ?`)
          .get(ordinaryAfter, id) as { last: number };
        set.category_sort_order = last + 1;
      }
      if (ordinaryAfter === null) set.category_sort_order = null;

      // Фото: связи убранных снимаются (файл остаётся — его удалит уборка, если он нигде не нужен),
      // у остальных пишутся место и подпись, новые добавляются. Подпись — на связи, не на файле
      let mediaChanged = false;
      if (patch.media && !sameMediaState(currentMedia, patch.media.items)) {
        mediaChanged = true;
        const keep = new Set(patch.media.items.map((item) => item.mediaId));
        const linked = new Set(currentMedia.map((entry) => entry.mediaId));
        for (const entry of currentMedia) {
          if (!keep.has(entry.mediaId)) db.prepare("DELETE FROM service_media WHERE service_id = ? AND media_id = ?").run(id, entry.mediaId);
        }
        const update = db.prepare("UPDATE service_media SET sort_order = ?, alt = ? WHERE service_id = ? AND media_id = ?");
        const insert = db.prepare("INSERT INTO service_media (service_id, media_id, sort_order, alt) VALUES (?, ?, ?, ?)");
        patch.media.items.forEach((item, index) => {
          if (linked.has(item.mediaId)) update.run(index, item.alt, id, item.mediaId);
          else insert.run(id, item.mediaId, index, item.alt);
        });
      }

      // Фото мест страницы — как фото услуги, по местам
      for (const slot of PAGE_MEDIA_SLOTS) {
        const slotPatch = patch.pageMedia?.[slot];
        const current = currentPage.get(slot);
        if (!slotPatch || !current || sameMediaState(current, slotPatch.items)) continue;
        mediaChanged = true;
        const keep = new Set(slotPatch.items.map((item) => item.mediaId));
        const linked = new Set(current.map((entry) => entry.mediaId));
        for (const entry of current) {
          if (!keep.has(entry.mediaId)) db.prepare("DELETE FROM service_page_media WHERE service_id = ? AND slot = ? AND media_id = ?").run(id, slot, entry.mediaId);
        }
        const update = db.prepare("UPDATE service_page_media SET sort_order = ?, alt = ? WHERE service_id = ? AND slot = ? AND media_id = ?");
        const insert = db.prepare("INSERT INTO service_page_media (service_id, slot, media_id, sort_order, alt) VALUES (?, ?, ?, ?, ?)");
        slotPatch.items.forEach((item, index) => {
          if (linked.has(item.mediaId)) update.run(index, item.alt, id, slot, item.mediaId);
          else insert.run(id, slot, item.mediaId, index, item.alt);
        });
      }
      // Пункты — весь список заново: у пункта нет своей личности, кроме места
      if (nextFeatures && !sameFeatures(featureState(currentFeatures), nextFeatures)) {
        mediaChanged = true;
        db.prepare("DELETE FROM service_features WHERE service_id = ?").run(id);
        const insert = db.prepare(
          "INSERT INTO service_features (service_id, sort_order, title, description, fact, media_id, alt) VALUES (?, ?, ?, ?, ?, ?, ?)"
        );
        nextFeatures.forEach((feature, index) => insert.run(id, index, feature.title, feature.description, feature.fact, feature.mediaId, feature.alt));
      }
      if (infoChanged) {
        const wanted = normalizeServiceFacts(infoFacts, isActive);
        if (JSON.stringify(wanted) !== JSON.stringify(infoFactsOf(id))) {
          mediaChanged = true;
          db.prepare("DELETE FROM service_info_facts WHERE service_id = ?").run(id);
          const insert = db.prepare("INSERT INTO service_info_facts (service_id, fact_key, value, sort_order) VALUES (?, ?, ?, ?)");
          wanted.forEach((fact, index) => insert.run(id, fact.key, fact.value, index));
        }
      }

      const changed = Object.keys(set).filter((column) => (row as unknown as Record<string, unknown>)[column] !== set[column]);
      if (changed.length === 0 && mediaChanged) {
        // Фото — содержимое услуги: время правки обновляется, даже если колонки services не менялись
        db.prepare("UPDATE services SET updated_at = datetime('now') WHERE id = ?").run(id);
      }
      if (changed.length > 0) {
        db.prepare(`UPDATE services SET ${changed.map((c) => `${c} = @${c}`).join(", ")}, updated_at = datetime('now') WHERE id = @id`).run({
          id,
          ...Object.fromEntries(changed.map((c) => [c, set[c]])),
        });
      }

      if (factsChanged) {
        const wanted = normalizeServiceFacts(facts, isActive);
        if (JSON.stringify(wanted) !== JSON.stringify(factsOf(id))) {
          db.prepare("DELETE FROM service_facts WHERE service_id = ?").run(id);
          const insert = db.prepare("INSERT INTO service_facts (service_id, fact_key, value, sort_order) VALUES (?, ?, ?, ?)");
          wanted.forEach((fact, index) => insert.run(id, fact.key, fact.value, index));
        }
      }

      if (shownKeyBefore !== shownKeyAfter) renumberShownKeys();
      if (wasExpanded !== shownExpanded) renumberShownExpanded();
      if (ordinaryBefore !== ordinaryAfter) settleOrdinaryPlaces();
      return { ok: true };
    })
    .immediate();
}

export type ServiceDeleteResult = "ok" | "not_found" | "has_history" | "on_home";

/**
 * Удаление насовсем — только если услуга не встречалась ни в одной записи (решение этапа 2) и её
 * не выбрали в блоке «Сервис и забота» на главной (даже выключенном). Иначе — «не предлагать гостям».
 *
 * Проверка записей и удаление — один синхронный кусок под BEGIN IMMEDIATE. Заявка с сайта и
 * бронь администратора проверяют услугу (quoteStay) и пишут запись тоже одним синхронным куском
 * без await, поэтому в одном процессе сервера они не перемежаются: либо заявка записана раньше —
 * и удаление откажет, либо услуга удалена раньше — и заявка получит `unknown_service`. Записи со
 * ссылкой на удалённую услугу не бывает (проверка — npm run check:race).
 * Связи фото и строки блоков уходят вместе с услугой; строки media остаются (их могут держать
 * другие — галерея, блок «Главное в номере»; судьба ненужных файлов — этап 11).
 */
export function deleteService(id: string): ServiceDeleteResult {
  return db
    .transaction((): ServiceDeleteResult => {
      if (!db.prepare("SELECT 1 FROM services WHERE id = ?").get(id)) return "not_found";
      if (usedInBookings(id)) return "has_history";
      if (onHomeBlock(id)) return "on_home";
      const wasExpanded = db.prepare("SELECT 1 FROM services WHERE id = ? AND public_visible = 1 AND representation = 'expanded'").get(id) !== undefined;
      db.prepare("DELETE FROM service_media WHERE service_id = ?").run(id);
      db.prepare("DELETE FROM service_page_media WHERE service_id = ?").run(id);
      db.prepare("DELETE FROM service_features WHERE service_id = ?").run(id);
      db.prepare("DELETE FROM service_info_facts WHERE service_id = ?").run(id);
      db.prepare("DELETE FROM showcase_placements WHERE service_id = ?").run(id);
      db.prepare("DELETE FROM services WHERE id = ?").run(id);
      if (wasExpanded) renumberShownExpanded();
      return "ok";
    })
    .immediate();
}

/**
 * Порядок в форме заявки — только предлагаемые услуги (шаг C3: непредлагаемые в этом списке не
 * показываются). Весь их список в новом порядке; состав изменился (вкладка устарела) — отказ.
 * Предлагаемые получают те же места, что занимали (по возрастанию), только в новом порядке:
 * непредлагаемые остаются где были и при включении встают в конец (updateService).
 */
export function reorderServices(ids: string[]): "ok" | "stale" {
  return db
    .transaction(() => {
      const current = db.prepare(`SELECT id, sort_order FROM services WHERE is_active = 1 ${ORDER}`).all() as { id: string; sort_order: number }[];
      const known = new Set(current.map((row) => row.id));
      const same = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => known.has(id));
      if (!same) return "stale" as const;
      // Места — те же значения по возрастанию, строго возрастающие (повтор места не ломает порядок)
      const slots: number[] = [];
      for (const { sort_order } of current) slots.push(slots.length === 0 ? sort_order : Math.max(sort_order, slots[slots.length - 1]! + 1));
      const update = db.prepare("UPDATE services SET sort_order = ? WHERE id = ?");
      ids.forEach((id, index) => update.run(slots[index], id));
      return "ok" as const;
    })
    .immediate();
}

// ── «Ключевые услуги»: состав блока ────────────────────────────────────────────────────────

/** Места показанных ключевых — 0..N−1 в нынешнем порядке. Вызывать внутри транзакции записи */
function renumberShownKeys(): void {
  const ids = (
    db.prepare("SELECT id FROM services WHERE public_visible = 1 AND representation = 'key' ORDER BY key_sort_order, id").all() as { id: string }[]
  ).map((row) => row.id);
  const update = db.prepare("UPDATE services SET key_sort_order = ? WHERE id = ? AND key_sort_order IS NOT ?");
  ids.forEach((id, index) => update.run(index, id, index));
}

/** Показанные ключевые по порядку блока */
export function listShownKeyIds(): string[] {
  return (
    db.prepare("SELECT id FROM services WHERE public_visible = 1 AND representation = 'key' ORDER BY key_sort_order, id").all() as { id: string }[]
  ).map((row) => row.id);
}

export type KeyCompositionResult =
  | { ok: true }
  /** Состав блока изменился с момента открытия страницы (другая вкладка, правка услуги) */
  | { ok: false; error: "stale" }
  | { ok: false; error: "key_count_invalid"; count: number }
  | { ok: false; error: "duplicate"; id: string }
  | { ok: false; error: "not_found"; id: string }
  | { ok: false; error: "key_teaser_required" | "key_teaser_too_long" | "key_image_required" | "key_facts_too_many"; id: string };

/**
 * Состав и порядок блока «Ключевые услуги» целиком — канонический способ его менять (шаг C4).
 * Одна транзакция BEGIN IMMEDIATE: проверить, что состав не менялся с открытия страницы
 * (`expected` — показанные ключевые по порядку, как их видел владелец), что услуги есть и не
 * повторяются, что их 0 или 2–4 и у каждой есть текст карточки (не длиннее 300) и фото; затем скрыть убранные
 * (они остаются ключевыми со всеми данными — «убрать из блока» не значит сменить представление),
 * показать выбранные ключевыми и записать места 0..N−1 по порядку. Любой отказ не пишет ничего.
 * Заявку (is_active, цена, порядок в форме) не трогает. Обычная или расширенная, выбранная в блок,
 * становится ключевой; её категория, факты, фото и подробности остаются как были.
 */
export function setKeyComposition(ids: string[], expected: string[]): KeyCompositionResult {
  return db
    .transaction((): KeyCompositionResult => {
      const current = listShownKeyIds();
      if (JSON.stringify(current) !== JSON.stringify(expected)) return { ok: false, error: "stale" };

      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) return { ok: false, error: "duplicate", id };
        seen.add(id);
      }
      if (!keyCountAllowed(ids.length)) return { ok: false, error: "key_count_invalid", count: ids.length };
      for (const id of ids) {
        const row = db.prepare("SELECT detail_description FROM services WHERE id = ?").get(id) as { detail_description: string | null } | undefined;
        if (!row) return { ok: false, error: "not_found", id };
        if (!row.detail_description?.trim()) return { ok: false, error: "key_teaser_required", id };
        // Длину текста и число фактов проверяем у впервые показываемых: уже показанная ключевая с прежним
        // длинным текстом остаётся в блоке, пока владелец сам не поправит
        if (!current.includes(id)) {
          if (cardTeaserTooLong(row.detail_description)) return { ok: false, error: "key_teaser_too_long", id };
          if (keyFactsTooMany(factCountOf(id))) return { ok: false, error: "key_facts_too_many", id };
        }
        if (!db.prepare("SELECT 1 FROM service_media WHERE service_id = ?").get(id)) return { ok: false, error: "key_image_required", id };
      }

      const hide = db.prepare("UPDATE services SET public_visible = 0, updated_at = datetime('now') WHERE id = ?");
      for (const id of current) if (!seen.has(id)) hide.run(id);
      const show = db.prepare(
        `UPDATE services SET public_visible = 1, representation = 'key', key_sort_order = ?, updated_at = datetime('now')
         WHERE id = ? AND (public_visible IS NOT 1 OR representation IS NOT 'key' OR key_sort_order IS NOT ?)`
      );
      ids.forEach((id, index) => show.run(index, id, index));
      // Обычная, выбранная в блок, ушла из списка «Ещё для вашего комфорта» — её место освобождается;
      // расширенная, ставшая ключевой, — место в промо (C8)
      settleOrdinaryPlaces();
      renumberShownExpanded();
      return { ok: true };
    })
    .immediate();
}

/**
 * Все ключевые услуги (representation = 'key') — и показанные, и скрытые, и неготовые — в порядке
 * `key_sort_order` (без места — в конце), затем по `id`. Показанные ключевые идут в том же относительном
 * порядке, что отдаёт сайт (`listShownKeyIds`: те же колонки сортировки), то есть опубликованный порядок —
 * подсписок этого.
 */
export function listKeyEntityIds(): string[] {
  return (
    db.prepare("SELECT id FROM services WHERE representation = 'key' ORDER BY key_sort_order IS NULL, key_sort_order, id").all() as { id: string }[]
  ).map((row) => row.id);
}

export type KeyBlockResult = KeyCompositionResult;

/**
 * Блок «Ключевые услуги» из админки (экран «Страница „Услуги“»): полный порядок всех ключевых и подмножество
 * показанных — одной транзакцией BEGIN IMMEDIATE. `order` — все ключевые услуги по порядку (набор должен
 * совпадать с текущим, иначе `stale`), `shown` — какие из них показаны (0 или 2–4, у каждой текст карточки и
 * фото), `expectedShown` — показанные, какими их видел владелец (защита от устаревшей вкладки).
 *
 * Не меняет представление никого: не показанные остаются ключевыми со всеми данными, место в порядке у них
 * сохраняется; новых услуг в блок не добавляет (это делает редактор услуги). Так порядок («↑/↓», перетаскивание),
 * отметки «Показывать на сайте» и «Скрыть весь блок» — один и тот же вызов: порядок — `order` при прежнем
 * `shown`, скрытие блока — `shown = []`. Отказ ничего не пишет. Заявку не трогает.
 */
export function setKeyBlock(order: string[], shown: string[], expectedShown: string[]): KeyBlockResult {
  return db
    .transaction((): KeyBlockResult => {
      if (JSON.stringify(listShownKeyIds()) !== JSON.stringify(expectedShown)) return { ok: false, error: "stale" };
      const entities = listKeyEntityIds();
      const orderSet = new Set<string>();
      for (const id of order) {
        if (orderSet.has(id)) return { ok: false, error: "duplicate", id };
        orderSet.add(id);
      }
      // Набор ключевых изменился (в редакторе кому-то назначили или сняли «Ключевую») — порядок устарел
      if (order.length !== entities.length || !entities.every((id) => orderSet.has(id))) return { ok: false, error: "stale" };
      const shownSet = new Set<string>();
      for (const id of shown) {
        if (shownSet.has(id)) return { ok: false, error: "duplicate", id };
        if (!orderSet.has(id)) return { ok: false, error: "not_found", id };
        shownSet.add(id);
      }
      if (!keyCountAllowed(shown.length)) return { ok: false, error: "key_count_invalid", count: shown.length };
      for (const id of shown) {
        const row = db.prepare("SELECT detail_description FROM services WHERE id = ?").get(id) as { detail_description: string | null };
        if (!row.detail_description?.trim()) return { ok: false, error: "key_teaser_required", id };
        if (!expectedShown.includes(id)) {
          if (cardTeaserTooLong(row.detail_description)) return { ok: false, error: "key_teaser_too_long", id };
          if (keyFactsTooMany(factCountOf(id))) return { ok: false, error: "key_facts_too_many", id };
        }
        if (!db.prepare("SELECT 1 FROM service_media WHERE service_id = ?").get(id)) return { ok: false, error: "key_image_required", id };
      }
      const place = db.prepare("UPDATE services SET key_sort_order = ? WHERE id = ? AND key_sort_order IS NOT ?");
      order.forEach((id, index) => place.run(index, id, index));
      const setVisible = db.prepare("UPDATE services SET public_visible = ?, updated_at = datetime('now') WHERE id = ? AND public_visible IS NOT ?");
      for (const id of order) {
        const want = shownSet.has(id) ? 1 : 0;
        setVisible.run(want, id, want);
      }
      return { ok: true };
    })
    .immediate();
}

// ── Расширенные услуги: порядок промо и общий заголовок блока (C8) ─────────────────────────

const SHOWN_EXPANDED = "public_visible = 1 AND representation = 'expanded'";

/**
 * Места в промо: у показанных расширенных — 0..N−1 в нынешнем порядке, у остальных места нет.
 * Вызывать внутри транзакции записи (правка услуги, состав «Ключевых услуг», удаление)
 */
function renumberShownExpanded(): void {
  db.prepare(`UPDATE services SET expanded_sort_order = NULL WHERE expanded_sort_order IS NOT NULL AND NOT (${SHOWN_EXPANDED})`).run();
  const update = db.prepare("UPDATE services SET expanded_sort_order = ? WHERE id = ? AND expanded_sort_order IS NOT ?");
  listShownExpanded().forEach(({ id }, index) => update.run(index, id, index));
}

/** Показанные расширенные по порядку промо — для админки: заголовок промо, название и адрес */
export function listShownExpanded(): { id: string; title: string; name: string; slug: string | null }[] {
  return (
    db
      .prepare(`SELECT id, name, display_name, promo_title, slug FROM services WHERE ${SHOWN_EXPANDED} ORDER BY expanded_sort_order IS NULL, expanded_sort_order, id`)
      .all() as { id: string; name: string; display_name: string | null; promo_title: string | null; slug: string | null }[]
  ).map((row) => ({
    id: row.id,
    title: row.promo_title?.trim() || row.display_name?.trim() || row.name,
    name: row.name,
    slug: row.slug,
  }));
}

/**
 * Порядок промо — весь список показанных расширенных. Состав изменился с открытия страницы — `stale`
 * без записи. Порядок заявки, ключевых и обычных не трогает. Одна транзакция BEGIN IMMEDIATE.
 */
export function reorderExpanded(ids: string[]): "ok" | "stale" {
  return db
    .transaction(() => {
      const current = listShownExpanded().map((row) => row.id);
      const known = new Set(current);
      const same = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => known.has(id));
      if (!same) return "stale" as const;
      const update = db.prepare("UPDATE services SET expanded_sort_order = ? WHERE id = ? AND expanded_sort_order IS NOT ?");
      ids.forEach((id, index) => update.run(index, id, index));
      return "ok" as const;
    })
    .immediate();
}

/**
 * «Скрыть весь блок» особых возможностей: выключает показ у всех показанных расширенных одной транзакцией.
 * Представление, тексты, фото, адрес (в том числе закреплённый публикацией), заявка не меняются; места в промо
 * освобождаются (как при любом скрытии). Возвращает, сколько услуг скрыто.
 */
export function hideAllExpanded(): number {
  return db
    .transaction(() => {
      const result = db.prepare(`UPDATE services SET public_visible = 0, updated_at = datetime('now') WHERE ${SHOWN_EXPANDED}`).run();
      renumberShownExpanded();
      return result.changes;
    })
    .immediate();
}

const EXPANDED_INTRO_KEY = "services.expanded_intro";

/** Общий заголовок промо-блока (при 2–3 промо). Строки нет — умолчание */
export function getExpandedIntro(): ExpandedIntro {
  const row = db.prepare("SELECT value FROM site_settings WHERE key = ?").get(EXPANDED_INTRO_KEY) as { value: string } | undefined;
  if (!row) return { ...EXPANDED_INTRO_DEFAULT };
  const stored = JSON.parse(row.value) as Partial<ExpandedIntro>;
  return {
    label: typeof stored.label === "string" && stored.label.trim() ? stored.label : null,
    heading: typeof stored.heading === "string" && stored.heading.trim() ? stored.heading : EXPANDED_INTRO_DEFAULT.heading,
  };
}

export function setExpandedIntro(intro: ExpandedIntro): void {
  db.prepare(
    `INSERT INTO site_settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(EXPANDED_INTRO_KEY, JSON.stringify({ label: intro.label, heading: intro.heading }));
}

// ── «Ещё для вашего комфорта»: места обычных услуг в категориях ────────────────────────────

/** Показанная на сайте обычная услуга с категорией — у неё есть место в списке (шаг C5) */
const SHOWN_ORDINARY = "public_visible = 1 AND representation = 'ordinary' AND category_key IS NOT NULL";

/** Категория, в списке которой услуга занимает место; null — места нет */
function shownOrdinaryIn(state: Pick<ServicePublicState, "visible" | "representation" | "category">): ServiceCategoryKey | null {
  return state.visible && state.representation === "ordinary" ? state.category : null;
}

/**
 * Места в списке «Ещё для вашего комфорта» (шаг C5): у показанных обычных — 0..N−1 в каждой
 * категории в нынешнем порядке, у остальных места нет (NULL). Категория услуги хранится всегда —
 * у скрытой, ключевой, расширенной; вернувшаяся в список встаёт в конец своей категории.
 * Выключенная категория мест не меняет: её услуги остаются показанными обычными и при включении
 * встают как были. Вызывать внутри транзакции записи. Места — не содержимое: updated_at не трогает.
 */
function settleOrdinaryPlaces(): void {
  db.prepare(`UPDATE services SET category_sort_order = NULL WHERE category_sort_order IS NOT NULL AND NOT (${SHOWN_ORDINARY})`).run();
  const rows = db
    .prepare(`SELECT id, category_key FROM services WHERE ${SHOWN_ORDINARY} ORDER BY category_key, category_sort_order IS NULL, category_sort_order, id`)
    .all() as { id: string; category_key: string }[];
  const update = db.prepare("UPDATE services SET category_sort_order = ? WHERE id = ? AND category_sort_order IS NOT ?");
  let category = "";
  let place = 0;
  for (const row of rows) {
    if (row.category_key !== category) {
      category = row.category_key;
      place = 0;
    }
    update.run(place, row.id, place);
    place += 1;
  }
}

/** Обычная услуга в списке админки: заголовок на сайте и название, если он другой */
export interface OrdinaryServiceItem {
  id: string;
  /** Заголовок на сайте: display_name или название */
  title: string;
  name: string;
}

export interface OrdinaryCategoryContents {
  /** Показанные на сайте обычные — по порядку в категории */
  shown: OrdinaryServiceItem[];
  /** Обычные этой категории, скрытые с сайта, — по названию */
  hidden: OrdinaryServiceItem[];
}

/** Обычные услуги по категориям — для админки (показанные по порядку и скрытые) */
export function listOrdinaryByCategory(): Map<ServiceCategoryKey, OrdinaryCategoryContents> {
  const rows = db
    .prepare(
      `SELECT id, name, display_name, public_visible, category_key FROM services
       WHERE representation = 'ordinary' AND category_key IS NOT NULL
       ORDER BY category_sort_order IS NULL, category_sort_order, name COLLATE NOCASE, id`
    )
    .all() as { id: string; name: string; display_name: string | null; public_visible: number; category_key: ServiceCategoryKey }[];
  const result = new Map<ServiceCategoryKey, OrdinaryCategoryContents>();
  for (const row of rows) {
    const contents = result.get(row.category_key) ?? { shown: [], hidden: [] };
    const item = { id: row.id, title: row.display_name?.trim() ? row.display_name : row.name, name: row.name };
    (row.public_visible ? contents.shown : contents.hidden).push(item);
    result.set(row.category_key, contents);
  }
  return result;
}

/**
 * Порядок показанных обычных услуг в категории — весь их список. Состав изменился с открытия
 * страницы (услугу скрыли, перенесли, показали) — отказ `stale` без записи. Скрытые и другие
 * категории не меняются. Одна транзакция BEGIN IMMEDIATE.
 */
export function reorderCategoryServices(category: ServiceCategoryKey, ids: string[]): "ok" | "stale" {
  return db
    .transaction(() => {
      const current = (
        db.prepare(`SELECT id FROM services WHERE ${SHOWN_ORDINARY} AND category_key = ? ORDER BY category_sort_order, id`).all(category) as {
          id: string;
        }[]
      ).map((row) => row.id);
      const known = new Set(current);
      const same = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => known.has(id));
      if (!same) return "stale" as const;
      const update = db.prepare("UPDATE services SET category_sort_order = ? WHERE id = ? AND category_sort_order IS NOT ?");
      ids.forEach((id, index) => update.run(index, id, index));
      return "ok" as const;
    })
    .immediate();
}
