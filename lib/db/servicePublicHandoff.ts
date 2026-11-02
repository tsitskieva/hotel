import type Database from "better-sqlite3";
import { servicePublicMigration, type ServicePublicMigration } from "@/config/service-public-migration";
import { BootstrapRefusal, deriveModel, readLegacy, type ContentSources } from "@/lib/contentBootstrap/derive";
import { configSources } from "@/lib/contentBootstrap/sources";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { showcaseSwitched } from "@/lib/db/serviceShowcaseHandoff";
import { isServiceCategoryKey, type ServiceCategoryKey } from "@/lib/serviceCategories";
import { SERVICE_FACTS_MAX, SERVICE_FACT_VALUE_MAX, isServiceFactKey, type ServiceFactKey } from "@/lib/serviceFacts";
import { CARD_STATUSES, SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";

/**
 * Предел текста карточки, с которым этот перенос принимает конфиг, — прежний (до общего лимита
 * SERVICE_PUBLIC_LIMITS.cardTeaserMax). Перенос разовый и данные берёт как есть: текст длиннее общего лимита
 * он не отвергает, сокращает его владелец в редакторе
 */
const LEGACY_KEY_TEASER_MAX = 300;

/**
 * Перенос публичного содержимого услуг в единую модель (задача «Страница услуг», шаг C2).
 * Вызывается из lib/db.ts при каждом открытии базы, после перехода витрины этапа 9 (ему нужны
 * его возможности отеля и «Ключевые услуги»), и по той же причине НЕ ИМПОРТИРУЕТ `@/lib/db`:
 * соединение — параметр.
 *
 * Метка — строка 'service_public_model' в legacy_handoff. Она одна решает, сделан ли перенос:
 * - метка есть — функция выходит, ничего не читая;
 * - метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (метка проверяется повторно под
 *   блокировкой: базу разом открывают воркеры сборки и `db:ensure-admin`):
 *   1. каждая возможность отеля (hotel_amenities) становится услугой с фиксированным id из
 *      config/service-public-migration.ts: не предлагается в заявке (is_active = 0), цена 0,
 *      разово; название, короткий текст, текст карточки, статус и фото — её; порядок в форме
 *      заявки — после всех нынешних услуг;
 *   2. «Ключевые услуги» — строки services_featured в их порядке: показаны на сайте, ключевые,
 *      key_sort_order по порядку. Услуга — сама, возможность — через её новую услугу;
 *   3. список «Ещё для вашего комфорта» — из конфига и решений (тот же вывод модели, что у
 *      этапов 4 и 9), а не из строк services_catalog: на сервере их нет. Пункт, который уже
 *      ключевой, обычным не становится; пункт из нескольких групп получает одну категорию из
 *      карты. Показаны на сайте, обычные, категория и место в ней;
 *   4. факты: расписание — «Время работы», короткие факты — по карте, у ключевой услуги, которая
 *      сейчас предлагается в заявке, — «Стоимость» без значения (её карточка показывает цену из
 *      заявки). Строка, которой нет в карте, и примечание — отказ: тип не угадывается;
 *   5. метка со списком «возможность → услуга» этой базы.
 *
 * Ничего прежнего не удаляется и не переписывается: hotel_amenities, showcase_placements,
 * колонки витрины (schedule, details, note) и ядро существующих услуг (цена, способ расчёта,
 * «предлагается», порядок в форме, updated_at) остаются как были — откат на код до этого шага
 * показывает то же. service_categories не наполняется: строки нет — категория по умолчанию, а
 * демо-список идёт в порядке справочника.
 *
 * Метки нет, а услуги карты уже есть (метку потеряли): метка возвращается без записи данных,
 * только если база совпадает с планом по всему, чем владеет перенос (verifyMigrated); иначе отказ.
 *
 * Отказ (нет возможности из карты или лишняя, неизвестный факт, ключевых 1 или больше 4, у
 * ключевой нет текста или фото, услуги карты есть, но расходятся с ней) — исключение: транзакция откатывается целиком (ни
 * строк, ни метки), открытие базы падает. На сервере это остановит сборку — продолжит работать
 * старый релиз.
 */

const MARKER_KEY = "service_public_model";
const FEATURED = "services_featured";
const CATALOG = "services_catalog";

export class ServicePublicHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[service-model] перенос услуг в единую модель остановлен, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

interface AmenityRow {
  id: number;
  name: string;
  description: string | null;
  detail_description: string | null;
  media_id: number | null;
  card_status: string | null;
  schedule: string | null;
  details: string;
  note: string | null;
}

interface ServiceRow {
  id: string;
  is_active: number;
  detail_description: string | null;
  schedule: string | null;
  details: string;
  note: string | null;
}

/** Откуда у публичной записи расписание, факты и примечание */
interface LegacyFacts {
  schedule: string | null;
  details: string[];
  note: string | null;
}

interface PublicState {
  representation: "key" | "ordinary";
  keySortOrder: number | null;
  category: ServiceCategoryKey | null;
  categorySortOrder: number | null;
}

interface Plan {
  /** Услуги из возможностей отеля: строка-источник, id и название услуги по карте */
  newServices: { amenity: AmenityRow; serviceId: string; name: string }[];
  publicOf: Map<string, PublicState>;
  facts: Map<string, { key: ServiceFactKey; value: string | null }[]>;
}

export function servicePublicModelSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

/** id услуг, которыми стали возможности отеля, — по карте, без базы */
export function migratedAmenityServiceIds(map: ServicePublicMigration = servicePublicMigration): Set<string> {
  return new Set(map.amenityServices.map((m) => m.serviceId));
}

/** Какие id карты уже есть среди услуг */
function takenIds(database: Database.Database, ids: Iterable<string>): string[] {
  const list = [...ids];
  if (list.length === 0) return [];
  return (database.prepare(`SELECT id FROM services WHERE id IN (${list.map(() => "?").join(", ")}) ORDER BY id`).all(...list) as { id: string }[]).map(
    (r) => r.id
  );
}

/**
 * План переноса — из прежних источников (возможности отеля, «Ключевые услуги», конфиг, карта),
 * которые сам перенос не меняет. Поэтому тот же план годится и для сверки уже перенесённой базы
 * (`existing` — услуги карты уже есть, это не причина отказа): см. verifyMigrated.
 */
function plan(database: Database.Database, sources: ContentSources, map: ServicePublicMigration, existing = false): Plan {
  const reasons: string[] = [];

  // ── карта сама по себе ──
  const byAmenity = new Map<string, string>();
  const ids = new Set<string>();
  for (const { amenity, serviceId } of map.amenityServices) {
    if (byAmenity.has(amenity)) reasons.push(`возможность «${amenity}» в карте дважды`);
    if (ids.has(serviceId)) reasons.push(`id ${serviceId} в карте дважды`);
    if (!/^svc_amenity_[a-z0-9_]+$/.test(serviceId)) reasons.push(`id ${serviceId}: нужен вид svc_amenity_<латиница>`);
    byAmenity.set(amenity, serviceId);
    ids.add(serviceId);
  }
  for (const [group, category] of Object.entries(map.categoryOfGroup)) {
    if (!isServiceCategoryKey(category)) reasons.push(`группа ${group}: категории ${category} нет в справочнике`);
  }
  for (const [text, key] of Object.entries(map.factOfDetail)) {
    if (!isServiceFactKey(key)) reasons.push(`факт «${text}»: типа ${key} нет в справочнике`);
  }

  // ── возможности отеля → услуги ──
  const amenities = database
    .prepare("SELECT id, name, description, detail_description, media_id, card_status, schedule, details, note FROM hotel_amenities ORDER BY id")
    .all() as AmenityRow[];
  const serviceOfAmenity = new Map<number, string>();
  const amenityByName = new Map<string, AmenityRow>();
  for (const row of amenities) {
    if (amenityByName.has(row.name)) reasons.push(`две возможности отеля с названием «${row.name}»`);
    amenityByName.set(row.name, row);
    const serviceId = byAmenity.get(row.name);
    if (serviceId === undefined) reasons.push(`возможности «${row.name}» нет в карте — какой услугой она станет, решает владелец`);
    else serviceOfAmenity.set(row.id, serviceId);
  }
  for (const amenity of byAmenity.keys()) {
    if (!amenityByName.has(amenity)) reasons.push(`возможности «${amenity}» из карты нет в базе`);
  }
  if (!existing) {
    const taken = takenIds(database, ids);
    if (taken.length > 0) reasons.push(`id ${taken.join(", ")} уже заняты, а метки переноса нет — база в неизвестном состоянии`);
  }
  const newServices = map.amenityServices.flatMap(({ amenity, serviceId, serviceName }) => {
    const row = amenityByName.get(amenity);
    return row ? [{ amenity: row, serviceId, name: serviceName ?? row.name }] : [];
  });
  for (const { amenity, serviceId } of newServices) {
    if (amenity.card_status !== null && !(CARD_STATUSES as readonly string[]).includes(amenity.card_status)) {
      reasons.push(`«${amenity.name}» (${serviceId}): неизвестный статус ${amenity.card_status}`);
    }
  }

  const services = new Map(
    (database.prepare("SELECT id, is_active, detail_description, schedule, details, note FROM services").all() as ServiceRow[]).map((s) => [s.id, s])
  );
  const legacyFacts = new Map<string, LegacyFacts>();
  for (const s of services.values()) {
    legacyFacts.set(s.id, { schedule: s.schedule, details: JSON.parse(s.details) as string[], note: s.note });
  }
  for (const { amenity, serviceId } of newServices) {
    legacyFacts.set(serviceId, { schedule: amenity.schedule, details: JSON.parse(amenity.details) as string[], note: amenity.note });
  }

  const publicOf = new Map<string, PublicState>();

  // ── «Ключевые услуги» — как сейчас на сайте ──
  const featured = database
    .prepare("SELECT service_id, hotel_amenity_id FROM showcase_placements WHERE block = ? AND group_key = '' ORDER BY sort_order, id")
    .all(FEATURED) as { service_id: string | null; hotel_amenity_id: number | null }[];
  if (featured.length === 1 || featured.length > SERVICE_PUBLIC_LIMITS.keyMax) {
    reasons.push(
      `в «Ключевых услугах» ${featured.length} карточек, а показано может быть 0 или ${SERVICE_PUBLIC_LIMITS.keyMin}–${SERVICE_PUBLIC_LIMITS.keyMax} — состав решает владелец`
    );
  }
  featured.forEach((row, index) => {
    const serviceId = row.service_id ?? serviceOfAmenity.get(row.hotel_amenity_id!);
    if (serviceId === undefined) return; // возможность без карты — причина уже записана
    const amenity = row.hotel_amenity_id !== null ? amenities.find((a) => a.id === row.hotel_amenity_id) : undefined;
    const teaser = amenity ? amenity.detail_description : services.get(serviceId)?.detail_description;
    const hasImage = amenity
      ? amenity.media_id !== null
      : database.prepare("SELECT 1 FROM service_media WHERE service_id = ?").get(serviceId) !== undefined;
    if (!teaser?.trim()) reasons.push(`ключевая «${serviceId}» без текста карточки`);
    else if (teaser.trim().length > LEGACY_KEY_TEASER_MAX) reasons.push(`ключевая «${serviceId}»: текст карточки длиннее ${LEGACY_KEY_TEASER_MAX} символов — сократить решает владелец`);
    if (!hasImage) reasons.push(`ключевая «${serviceId}» без фото — ключевой нужно фото`);
    publicOf.set(serviceId, { representation: "key", keySortOrder: index, category: null, categorySortOrder: null });
  });

  // ── «Ещё для вашего комфорта» — из конфига и решений ──
  let model;
  try {
    model = deriveModel(sources, readLegacy(database), ["placements_catalog"]);
  } catch (error) {
    if (error instanceof BootstrapRefusal) throw new ServicePublicHandoffRefusal([...reasons, ...error.reasons]);
    throw error;
  }
  const groupOrder = sources.catalog.map((c) => c.id);
  const catalog = model.placements
    .filter((p) => p.block === CATALOG)
    .sort((a, b) => groupOrder.indexOf(a.group_key) - groupOrder.indexOf(b.group_key) || a.sort_order - b.sort_order)
    .flatMap((p) => {
      const serviceId = "service" in p.ref ? p.ref.service : byAmenity.get(p.ref.hotelAmenity);
      if (serviceId === undefined) {
        reasons.push(`пункт списка «${"hotelAmenity" in p.ref ? p.ref.hotelAmenity : ""}»: возможности нет в карте`);
        return [];
      }
      const category = map.categoryOfGroup[p.group_key];
      if (category === undefined) {
        reasons.push(`группе списка ${p.group_key} не назначена категория в карте`);
        return [];
      }
      return [{ serviceId, category }];
    })
    // Ключевая обычной не становится: одна услуга — одно представление
    .filter(({ serviceId }) => publicOf.get(serviceId)?.representation !== "key");

  const categoriesOf = new Map<string, Set<ServiceCategoryKey>>();
  for (const { serviceId, category } of catalog) {
    categoriesOf.set(serviceId, (categoriesOf.get(serviceId) ?? new Set()).add(category));
  }
  const chosen = new Map<string, ServiceCategoryKey>();
  for (const [serviceId, set] of categoriesOf) {
    if (set.size === 1) {
      chosen.set(serviceId, [...set][0]!);
      continue;
    }
    const pick = map.categoryOfMultiGroup[serviceId];
    if (pick === undefined || !set.has(pick)) {
      reasons.push(`«${serviceId}» стоит в категориях ${[...set].join(", ")} — одну выбирает владелец (categoryOfMultiGroup)`);
    } else {
      chosen.set(serviceId, pick);
    }
  }
  for (const serviceId of Object.keys(map.categoryOfMultiGroup)) {
    if ((categoriesOf.get(serviceId)?.size ?? 0) < 2) reasons.push(`выбор категории для «${serviceId}» лишний: в нескольких группах его нет`);
  }
  const nextInCategory = new Map<ServiceCategoryKey, number>();
  for (const { serviceId, category } of catalog) {
    if (chosen.get(serviceId) !== category || publicOf.has(serviceId)) continue;
    const position = nextInCategory.get(category) ?? 0;
    nextInCategory.set(category, position + 1);
    publicOf.set(serviceId, { representation: "ordinary", keySortOrder: null, category, categorySortOrder: position });
  }

  // ── факты публичных услуг ──
  const facts = new Map<string, { key: ServiceFactKey; value: string | null }[]>();
  for (const [serviceId, state] of publicOf) {
    const legacy = legacyFacts.get(serviceId);
    if (!legacy) {
      reasons.push(`услуги ${serviceId} нет в базе`);
      continue;
    }
    const list: { key: ServiceFactKey; value: string | null }[] = [];
    if (legacy.schedule) list.push({ key: "hours", value: legacy.schedule });
    // Карточка ключевой показывает цену, пока услуга предлагается в заявке, — тот же показ
    // Услуги из возможностей создаются непредлагаемыми — «Стоимости» у них нет (и при сверке тоже)
    if (state.representation === "key" && !ids.has(serviceId) && services.get(serviceId)?.is_active === 1) {
      list.push({ key: "price", value: null });
    }
    for (const detail of legacy.details) {
      const key = map.factOfDetail[detail];
      if (key === undefined) reasons.push(`«${serviceId}»: короткий факт «${detail}» не отнесён ни к одному типу в карте — решает владелец`);
      else list.push({ key, value: detail });
    }
    if (legacy.note) reasons.push(`«${serviceId}»: примечание «${legacy.note}» — у примечания нет типа факта, решает владелец`);
    const keys = list.map((f) => f.key);
    if (new Set(keys).size !== keys.length) reasons.push(`«${serviceId}»: тип факта повторяется (${keys.join(", ")})`);
    if (list.length > SERVICE_FACTS_MAX) reasons.push(`«${serviceId}»: фактов ${list.length}, можно ${SERVICE_FACTS_MAX}`);
    for (const fact of list) {
      if (fact.value !== null && fact.value.length > SERVICE_FACT_VALUE_MAX) reasons.push(`«${serviceId}»: факт «${fact.value}» длиннее ${SERVICE_FACT_VALUE_MAX}`);
    }
    if (list.length > 0) facts.set(serviceId, list);
  }

  if (reasons.length > 0) throw new ServicePublicHandoffRefusal([...new Set(reasons)]);
  return { newServices, publicOf, facts };
}

function apply(database: Database.Database, p: Plan, map: ServicePublicMigration): { created: number; public: number; facts: number; links: number } {
  const { next } = database.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM services").get() as { next: number };
  const insert = database.prepare(
    `INSERT INTO services (id, name, description, price, unit, is_active, sort_order, detail_description, card_status)
     VALUES (@id, @name, @description, 0, 'once', 0, @sortOrder, @detail, @status)`
  );
  const link = database.prepare("INSERT INTO service_media (service_id, media_id, sort_order, alt) VALUES (?, ?, 0, ?)");
  let links = 0;
  p.newServices.forEach(({ amenity, serviceId, name }, index) => {
    insert.run({
      id: serviceId,
      name,
      description: amenity.description ?? "",
      sortOrder: next + index,
      detail: amenity.detail_description,
      status: amenity.card_status,
    });
    if (map.roomScopedServices.includes(serviceId)) database.prepare("UPDATE services SET booking_scope = 'room' WHERE id = ?").run(serviceId);
    if (amenity.media_id !== null) {
      // Подпись фото у карточки — на связи (как у услуг этапа 9); у возможности она была в media.alt
      const { alt } = database.prepare("SELECT alt FROM media WHERE id = ?").get(amenity.media_id) as { alt: string | null };
      link.run(serviceId, amenity.media_id, alt);
      links += 1;
    }
  });

  // Только публичные колонки: ядро, «предлагается», порядок в форме и updated_at не трогаем
  const setPublic = database.prepare(
    `UPDATE services SET public_visible = 1, representation = @representation, key_sort_order = @keySortOrder,
       category_key = @category, category_sort_order = @categorySortOrder WHERE id = @id`
  );
  for (const [id, state] of p.publicOf) setPublic.run({ id, ...state });

  const fact = database.prepare("INSERT INTO service_facts (service_id, fact_key, value, sort_order) VALUES (?, ?, ?, ?)");
  let factCount = 0;
  for (const [serviceId, list] of p.facts) {
    list.forEach((f, index) => fact.run(serviceId, f.key, f.value, index));
    factCount += list.length;
  }
  return { created: p.newServices.length, public: p.publicOf.size, facts: factCount, links };
}

interface PublicRow {
  id: string;
  name: string;
  card_status: string | null;
  public_visible: number;
  representation: string | null;
  key_sort_order: number | null;
  category_key: string | null;
  category_sort_order: number | null;
}

/**
 * Расхождения уже перенесённой базы с планом — по тому, чем владеет перенос: какие услуги из
 * возможностей есть, их названия и статусы, показ, представление, категория и порядки у всех
 * услуг, факты у всех услуг, фото услуг из возможностей. Поля, которые перенос не задаёт (цена,
 * способ расчёта, тексты прежних услуг), не сверяются.
 */
function verifyMigrated(database: Database.Database, p: Plan): string[] {
  const problems: string[] = [];
  const rows = new Map(
    (database
      .prepare("SELECT id, name, card_status, public_visible, representation, key_sort_order, category_key, category_sort_order FROM services")
      .all() as PublicRow[]).map((r) => [r.id, r])
  );

  for (const { amenity, serviceId, name } of p.newServices) {
    const row = rows.get(serviceId);
    if (!row) {
      problems.push(`нет услуги ${serviceId}`);
      continue;
    }
    if (row.name !== name) problems.push(`${serviceId}: название «${row.name}», по карте «${name}»`);
    if (row.card_status !== amenity.card_status) problems.push(`${serviceId}: статус ${row.card_status}, по карте ${amenity.card_status}`);
    const links = database.prepare("SELECT media_id, sort_order FROM service_media WHERE service_id = ? ORDER BY sort_order, media_id").all(serviceId);
    const want = amenity.media_id !== null ? [{ media_id: amenity.media_id, sort_order: 0 }] : [];
    if (JSON.stringify(links) !== JSON.stringify(want)) problems.push(`${serviceId}: фото ${JSON.stringify(links)}, по карте ${JSON.stringify(want)}`);
  }

  for (const row of rows.values()) {
    const want = p.publicOf.get(row.id);
    const got = {
      public_visible: row.public_visible,
      representation: row.representation,
      key_sort_order: row.key_sort_order,
      category_key: row.category_key,
      category_sort_order: row.category_sort_order,
    };
    const expected = want
      ? {
          public_visible: 1,
          representation: want.representation,
          key_sort_order: want.keySortOrder,
          category_key: want.category,
          category_sort_order: want.categorySortOrder,
        }
      : { public_visible: 0, representation: null, key_sort_order: null, category_key: null, category_sort_order: null };
    if (JSON.stringify(got) !== JSON.stringify(expected)) problems.push(`${row.id}: показ ${JSON.stringify(got)}, по карте ${JSON.stringify(expected)}`);

    const facts = database.prepare("SELECT fact_key AS key, value FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(row.id);
    const wantFacts = p.facts.get(row.id) ?? [];
    if (JSON.stringify(facts) !== JSON.stringify(wantFacts)) problems.push(`${row.id}: факты ${JSON.stringify(facts)}, по карте ${JSON.stringify(wantFacts)}`);
  }
  const orphans = database.prepare("SELECT DISTINCT service_id FROM service_facts WHERE service_id NOT IN (SELECT id FROM services)").pluck().all();
  if (orphans.length > 0) problems.push(`факты без услуги: ${orphans.join(", ")}`);
  return problems;
}

/**
 * Перенести публичное содержимое услуг в единую модель, если это ещё не сделано. `sources` и
 * `map` — для первого переноса; по умолчанию конфиг этого отеля (параметры — для проверок).
 */
export function handoffServicePublicModel(
  database: Database.Database,
  sources: ContentSources = configSources,
  map: ServicePublicMigration = servicePublicMigration
): void {
  if (servicePublicModelSwitched(database)) return;

  const log = database
    .transaction(() => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (servicePublicModelSwitched(database)) return [];
      // Услуги карты уже есть, а метки нет: перенос был, метку потеряли (строки legacy_handoff
      // удалили руками). Метка возвращается, только если база в точности такая, какой её оставил
      // бы перенос, — сверка с тем же планом. Иначе отказ: ни метки, ни исправлений
      if (takenIds(database, migratedAmenityServiceIds(map)).length > 0) {
        const p = plan(database, sources, map, true);
        const problems = verifyMigrated(database, p);
        if (problems.length > 0) {
          throw new ServicePublicHandoffRefusal([
            "метки переноса нет, а услуги из возможностей отеля уже есть и расходятся с картой — метку не восстанавливаю",
            ...problems,
          ]);
        }
        writeHandoff(database, MARKER_KEY, {
          switchedAt: new Date().toISOString(),
          restored: true,
          amenityServices: p.newServices.map(({ amenity, serviceId }) => ({ amenityId: amenity.id, amenity: amenity.name, serviceId })),
        });
        return ["метка переноса услуг потеряна, база совпадает с картой — метка восстановлена, данные не тронуты"];
      }
      if (!showcaseSwitched(database)) {
        throw new ServicePublicHandoffRefusal(["витрина услуг этапа 9 не переключена — переносить нечего"]);
      }
      const p = plan(database, sources, map);
      const counts = apply(database, p, map);
      const broken = database.pragma("foreign_key_check") as unknown[];
      if (broken.length > 0) throw new ServicePublicHandoffRefusal([`нарушены внешние ключи (${broken.length})`]);
      writeHandoff(database, MARKER_KEY, {
        switchedAt: new Date().toISOString(),
        amenityServices: p.newServices.map(({ amenity, serviceId }) => ({ amenityId: amenity.id, amenity: amenity.name, serviceId })),
      });
      return [
        "перенос услуг в единую модель",
        `новых услуг из возможностей отеля: ${counts.created}, показано на сайте: ${counts.public}, фактов: ${counts.facts}, связей фото: ${counts.links}`,
      ];
    })
    .immediate();

  if (log.length > 0) console.info(`[service-model] ${log.join("; ")}`);
}
