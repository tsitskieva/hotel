import { randomBytes } from "node:crypto";
import { contentDecisions } from "@/config/content-bootstrap";
import { db } from "@/lib/db";
import { migratedAmenityServiceIds } from "@/lib/db/servicePublicHandoff";
import type { ServicePopupAction, ServiceRepresentation, ServiceShowcaseFields } from "@/lib/serviceFields";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import {
  keyCountAllowed,
  normalizeServiceFacts,
  serviceFactsProblem,
  servicePublicProblems,
  type ServiceFactChoice,
  type ServiceFactsProblem,
  type ServicePublicProblem,
  type ServicePublicState,
} from "@/lib/servicePublicRules";
import { SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";
import type { ServiceRecord, ServiceStatus, ServiceUnit } from "@/types";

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

const FEATURED = "services_featured";
/** Блоки витрины, которые пока ведёт конфиг и команда переноса (этап 10) */
const DEVELOPER_BLOCKS = ["services_catalog", "home_care"] as const;
/**
 * Услуги, которыми стали возможности отеля (шаг C2, config/service-public-migration.ts). Каждую из
 * них сайт пока показывает из конфига — в списке «Ещё для вашего комфорта» или в «Сервисе и
 * заботе» на главной, а их строки размещения ссылаются на возможность, а не на услугу
 */
const MIGRATED_AMENITY_SERVICES = migratedAmenityServiceIds();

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

function isFeatured(id: string): boolean {
  return db.prepare("SELECT 1 FROM showcase_placements WHERE block = ? AND service_id = ?").get(FEATURED, id) !== undefined;
}

/** Фото карточки: первое — обложка; подпись — на связи (service_media.alt) */
function serviceImages(id: string): { path: string; alt: string | null }[] {
  return db
    .prepare(
      `SELECT m.path, l.alt FROM service_media l JOIN media m ON m.id = l.media_id
       WHERE l.service_id = ? ORDER BY l.sort_order, l.media_id`
    )
    .all(id) as { path: string; alt: string | null }[];
}

/**
 * Встречается ли услуга хоть в одной записи — в любом статусе, включая отменённые и отклонённые:
 * они остаются в истории. Точное сравнение элемента JSON-списка, не подстрока.
 */
function usedInBookings(id: string): boolean {
  return db.prepare("SELECT 1 FROM bookings, json_each(bookings.upsell_ids) AS j WHERE j.value = ? LIMIT 1").get(id) !== undefined;
}

/**
 * Показывает ли услугу блок, которым админка пока не управляет: «Ещё для вашего комфорта» или
 * «Сервис и забота» (этап 10). Смотрим и базу, и решения переноса: на сервере и на новой базе
 * эти строки ещё не созданы, а переход этапа 10 свяжет пункты с услугой по этим решениям.
 * Удалить такую услугу — значит тихо убрать её из этих блоков и сломать их переход.
 */
function inDeveloperBlocks(id: string): boolean {
  const placed = db
    .prepare(`SELECT 1 FROM showcase_placements WHERE service_id = ? AND block IN (${DEVELOPER_BLOCKS.map(() => "?").join(", ")})`)
    .get(id, ...DEVELOPER_BLOCKS);
  return (
    placed !== undefined ||
    contentDecisions.serviceLinks.some((link) => link.serviceId === id) ||
    MIGRATED_AMENITY_SERVICES.has(id)
  );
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
function factsOf(id: string): ServiceFactChoice[] {
  return db.prepare("SELECT fact_key AS key, value FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id) as ServiceFactChoice[];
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
  showcase: ServiceShowcaseFields;
  /** Публичный контекст (шаг C3) */
  public: ServicePublicAdmin;
  facts: ServiceFactChoice[];
  /** Карточка показывается в «Ключевых услугах» */
  featured: boolean;
  /** Фото карточки (только просмотр до этапа 11) */
  images: { path: string; alt: string | null }[];
  /** Встречалась в заявках — удалить нельзя */
  usedInBookings: boolean;
  /** Её показывает блок, который пока настраивает разработчик, — удалить нельзя */
  inDeveloperBlocks: boolean;
  createdAt: string;
  updatedAt: string | null;
}

function toAdmin(row: ServiceRow): ServiceAdmin {
  return {
    ...rowToService(row),
    showcase: showcaseOf(row),
    public: publicOf(row),
    facts: factsOf(row.id),
    featured: isFeatured(row.id),
    images: serviceImages(row.id),
    usedInBookings: usedInBookings(row.id),
    inDeveloperBlocks: inDeveloperBlocks(row.id),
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
  // id не показывается людям, но попадает в upsell_ids броней — он должен быть уникальным навсегда
  const id = `svc_${randomBytes(4).toString("hex")}`;
  db.transaction(() => {
    const { next } = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM services").get() as { next: number };
    db.prepare(
      `INSERT INTO services (id, name, description, price, unit, is_active, sort_order)
       VALUES (@id, @name, @description, @price, @unit, 0, @sortOrder)`
    ).run({ ...input, id, sortOrder: next });
  }).immediate();
  return getServiceById(id)!;
}

/** Правка: только присланные поля. Витрина и публичный контекст — частично, по полям */
export interface ServicePatch {
  name?: string;
  description?: string;
  price?: number;
  unit?: ServiceUnit;
  /** Предлагать гостям в форме заявки */
  isActive?: boolean;
  showcase?: Partial<ServiceShowcaseFields>;
  /** Показывать карточку в прежнем блоке «Ключевые услуги» (строка showcase_placements; сайт читает его до шага C4) */
  featured?: boolean;
  /** Публичный контекст (шаг C3) */
  public?: Partial<ServicePublicState>;
  /** Факты — весь набор в новом порядке */
  facts?: ServiceFactChoice[];
}

export type ServicePatchError =
  | { ok: false; error: "not_found" | "showcase_incomplete" | "price_choice_required" }
  | { ok: false; error: ServicePublicProblem }
  /** Показанных ключевых стало бы 1 или больше 4; `count` — сколько было бы */
  | { ok: false; error: "key_count_invalid"; count: number }
  /** Показанных расширенных стало бы больше 3 */
  | { ok: false; error: "expanded_limit"; count: number }
  | { ok: false; error: "facts_invalid"; problem: ServiceFactsProblem };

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
 * Правка услуги одной транзакцией BEGIN IMMEDIATE: проверки по итоговому состоянию (строка +
 * правка) и запись ядра, витрины, публичного контекста и фактов вместе. Любой отказ не пишет
 * ничего, даже остальные поля той же правки. Блокировка записи берётся до чтения, поэтому
 * подсчёт показанных ключевых и расширенных и запись не перемежаются с другой правкой — ни в
 * этом процессе, ни в соседнем.
 *
 * Правила (решения владельца, шаги C2–C3):
 * - заявка и сайт независимы: «предлагать» и «показывать» не включают и не выключают друг друга;
 * - скрытая с сайта услуга хранит представление, категорию, порядки, факты и pop-up как есть;
 * - показанной нужно представление, обычной — категория, ключевой — текст карточки и фото;
 * - показанных ключевых 0 или 2–4, расширенных до 3. Проверяется, только если правка меняет,
 *   показана ли эта услуга ключевой (расширенной): правка цены не упирается в чужой состав.
 *   Довести состав до допустимого по одной услуге нельзя — это инструмент блока (шаг C4);
 * - «Стоимость» у предлагаемой услуги — из цены (значение не хранится); выключили «предлагать» —
 *   нужно ручное значение или убрать факт (иначе отказ); включили — ручное значение снимается;
 * - включили «предлагать» — услуга встаёт в конец формы заявки, порядок остальных не меняется;
 * - стоимость в заявке: цена 0 — «Бесплатно», больше 0 — «Платно». Включить услугу с ценой 0, не
 *   прислав цену в той же правке, нельзя (`price_choice_required`): у непредлагаемой 0 — не решено.
 */
export function updateService(id: string, patch: ServicePatch): ServicePatchResult {
  return db
    .transaction((): ServicePatchResult => {
      const row = db.prepare("SELECT * FROM services WHERE id = ?").get(id) as ServiceRow | undefined;
      if (!row) return { ok: false, error: "not_found" };

      // ── итоговое состояние ──
      const featured = patch.featured ?? isFeatured(id);
      const teaser = patch.showcase?.detailDescription !== undefined ? patch.showcase.detailDescription : row.detail_description;
      if (featured && !teaser?.trim()) return { ok: false, error: "showcase_incomplete" };

      const wasActive = Boolean(row.is_active);
      const isActive = patch.isActive ?? wasActive;
      const was = publicOf(row);
      const next: ServicePublicState = {
        visible: patch.public?.visible ?? was.visible,
        representation: patch.public?.representation !== undefined ? patch.public.representation : was.representation,
        category: patch.public?.category !== undefined ? patch.public.category : was.category,
        popupEnabled: patch.public?.popupEnabled ?? was.popupEnabled,
        popupDescription: patch.public?.popupDescription !== undefined ? patch.public.popupDescription : was.popupDescription,
        popupAction: patch.public?.popupAction ?? was.popupAction,
      };
      const hasImage = db.prepare("SELECT 1 FROM service_media WHERE service_id = ?").get(id) !== undefined;
      const [problem] = servicePublicProblems(next, { teaser, hasImage });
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
      if (factsChanged) {
        // Включили «предлагать»: ручная «Стоимость» больше не источник — значение из цены
        const checked = patch.facts === undefined && isActive && !wasActive ? normalizeServiceFacts(facts, true) : facts;
        const factsProblem = serviceFactsProblem(checked, isActive);
        if (factsProblem) return { ok: false, error: "facts_invalid", problem: factsProblem };
      }

      // ── запись ──
      const set: Record<string, unknown> = {};
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.description !== undefined) set.description = patch.description;
      if (patch.price !== undefined) set.price = patch.price;
      if (patch.unit !== undefined) set.unit = patch.unit;
      if (patch.isActive !== undefined) set.is_active = patch.isActive ? 1 : 0;
      for (const [key, column] of Object.entries(SHOWCASE_COLUMN) as [keyof ServiceShowcaseFields, string][]) {
        const value = patch.showcase?.[key];
        if (value === undefined) continue;
        set[column] = key === "details" ? JSON.stringify(value) : value;
      }
      for (const [key, column] of Object.entries(PUBLIC_COLUMN) as [keyof ServicePublicState, string][]) {
        if (patch.public?.[key] === undefined) continue;
        set[column] = toColumn(next[key]);
      }
      // Включили «предлагать» — в конец формы заявки; остальные услуги не двигаются
      if (isActive && !wasActive) {
        const { last } = db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS last FROM services").get() as { last: number };
        set.sort_order = last + 1;
      }
      // Новое место в блоке — в конце; прежнее хранится и у скрытой (вернётся на своё место)
      if (next.representation === "key" && row.key_sort_order === null) {
        const { last } = db.prepare("SELECT COALESCE(MAX(key_sort_order), -1) AS last FROM services").get() as { last: number };
        set.key_sort_order = last + 1;
      }
      if (next.category !== null && (next.category !== row.category_key || row.category_sort_order === null)) {
        const { last } = db
          .prepare("SELECT COALESCE(MAX(category_sort_order), -1) AS last FROM services WHERE category_key = ? AND id <> ?")
          .get(next.category, id) as { last: number };
        set.category_sort_order = last + 1;
      }
      if (next.category === null && row.category_key !== null) set.category_sort_order = null;

      const changed = Object.keys(set).filter((column) => (row as unknown as Record<string, unknown>)[column] !== set[column]);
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

      if (patch.featured !== undefined && patch.featured !== isFeatured(id)) {
        if (patch.featured) {
          // В конец блока; порядок блока — общий у услуг и возможностей отеля
          const { next: nextOrder } = db
            .prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM showcase_placements WHERE block = ? AND group_key = ''")
            .get(FEATURED) as { next: number };
          db.prepare("INSERT INTO showcase_placements (block, group_key, service_id, sort_order) VALUES (?, '', ?, ?)").run(FEATURED, id, nextOrder);
        } else {
          db.prepare("DELETE FROM showcase_placements WHERE block = ? AND service_id = ?").run(FEATURED, id);
        }
      }
      return { ok: true };
    })
    .immediate();
}

export type ServiceDeleteResult = "ok" | "not_found" | "has_history" | "in_developer_blocks";

/**
 * Удаление насовсем — только если услуга не встречалась ни в одной записи (решение этапа 2) и её
 * не показывает блок, которым админка пока не управляет. Иначе — «не предлагать гостям».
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
      if (inDeveloperBlocks(id)) return "in_developer_blocks";
      db.prepare("DELETE FROM service_media WHERE service_id = ?").run(id);
      db.prepare("DELETE FROM showcase_placements WHERE service_id = ?").run(id);
      db.prepare("DELETE FROM services WHERE id = ?").run(id);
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

// ── «Ключевые услуги» в админке ─────────────────────────────────────────────────────────────

/** Карточка блока: услуга (правится в редакторе) или возможность отеля (до этапа 10 — только порядок) */
export interface FeaturedItemAdmin {
  /** Строка блока: `service:<id>` или `amenity:<id>` */
  key: string;
  kind: "service" | "amenity";
  /** id услуги или возможности */
  refId: string;
  title: string;
  /** У услуги — предлагается ли гостям (снятая показывается без цены) */
  isActive: boolean | null;
}

function featuredKey(row: { service_id: string | null; hotel_amenity_id: number | null }): string {
  return row.service_id !== null ? `service:${row.service_id}` : `amenity:${row.hotel_amenity_id}`;
}

export function listFeaturedForAdmin(): FeaturedItemAdmin[] {
  const rows = db
    .prepare(
      `SELECT p.service_id, p.hotel_amenity_id, s.name, s.display_name, s.is_active, h.name AS amenity_name
       FROM showcase_placements p
       LEFT JOIN services s ON s.id = p.service_id
       LEFT JOIN hotel_amenities h ON h.id = p.hotel_amenity_id
       WHERE p.block = ? AND p.group_key = '' ORDER BY p.sort_order, p.id`
    )
    .all(FEATURED) as {
    service_id: string | null;
    hotel_amenity_id: number | null;
    name: string | null;
    display_name: string | null;
    is_active: number | null;
    amenity_name: string | null;
  }[];
  return rows.map((row) =>
    row.service_id !== null
      ? {
          key: featuredKey(row),
          kind: "service" as const,
          refId: row.service_id,
          title: row.display_name ?? row.name ?? row.service_id,
          isActive: Boolean(row.is_active),
        }
      : {
          key: featuredKey(row),
          kind: "amenity" as const,
          refId: String(row.hotel_amenity_id),
          title: row.amenity_name ?? "",
          isActive: null,
        }
  );
}

/**
 * Порядок «Ключевых услуг» целиком — общий у услуг и возможностей отеля (решение этапа 9:
 * возможности можно двигать, но не править). Состав изменился — отказ.
 */
export function reorderFeatured(keys: string[]): "ok" | "stale" {
  return db
    .transaction(() => {
      const rows = db
        .prepare("SELECT id, service_id, hotel_amenity_id FROM showcase_placements WHERE block = ? AND group_key = ''")
        .all(FEATURED) as { id: number; service_id: string | null; hotel_amenity_id: number | null }[];
      const byKey = new Map(rows.map((row) => [featuredKey(row), row.id]));
      const same = keys.length === rows.length && new Set(keys).size === keys.length && keys.every((key) => byKey.has(key));
      if (!same) return "stale" as const;
      const update = db.prepare("UPDATE showcase_placements SET sort_order = ? WHERE id = ?");
      keys.forEach((key, index) => update.run(index, byKey.get(key)!));
      return "ok" as const;
    })
    .immediate();
}
