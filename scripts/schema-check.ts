import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { contentDecisions } from "@/config/content-bootstrap";
import { siteConfig } from "@/config/site.config";
import { MEDIA_REFERENCES } from "@/lib/db/mediaReferences";

/**
 * Хранилище управляемого содержимого (задача 20) на обновлённой и на новой базе.
 *
 *   npm run check:schema                                 # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:schema     # другая существующая база
 *
 * Проверяет:
 * 1. обновление существующей базы: всё, что было в ней до обновления (объекты схемы и каждая
 *    строка каждой таблицы по прежним колонкам), осталось как было; меняются только определения
 *    services (дописаны колонки витрины, у существующих услуг пустые) и room_categories
 *    (дописана sort_order); новые таблицы есть. Инициализация наполняет из них только
 *    room_categories — категориями из конфига при переключении (этап 5), каталог удобств
 *    (amenities, room_category_amenities) — удобствами конфига при своём переключении (этап 7),
 *    колонки feature_* категорий и строки media их фото — «Главным в номере» конфига при своём
 *    переключении (этап 8: только строки, на которые ссылается блок; прежние строки media не
 *    меняются), витрину услуг, их фото со своей подписью (service_media.alt), возможности отеля
 *    и строки «Ключевых услуг» — при переключении витрины (этап 9), характеристики карточки номера
 *    (room_category_specs, задача 11: Площадь и Вместимость) — и legacy_handoff; room_category_amenities
 *    дописана колонкой sort_order (у существующих связей пусто); размещения
 *    списка и главной (этап 10) и фото категорий (этап 11) не трогает. Источник, который уже обновлён (рабочая база после
 *    `npm run dev`) или уже наполнен переходами при открытии базы,
 *    проверяется на то, что обновление в нём ничего не меняет — в том числе строки хранилища;
 * 2. новая база (`db:ensure-admin` на папке без базы): категории номеров, их удобства, «Главное в
 *    номере» (со строками media его фото), витрина услуг, возможности отеля и «Ключевые услуги»
 *    из конфига; фото категорий и размещения списка и главной пусты — их наполняет только явный
 *    перенос; услуги из конфига как раньше;
 * 2а. наполненное хранилище: перенос на копии, затем обычная инициализация — ничего не меняется;
 * 3. структура хранилища (колонки, умолчания, NOT NULL, ключи, внешние ключи с ON DELETE,
 *    индексы с условием) у новой и обновлённой базы одинакова: schema.sql и ALTER в
 *    lib/db/migrate.ts не разошлись;
 * 4. повторные запуски ничего не меняют и ничего не пишут в stderr;
 * 5. ограничения держат контракт: черновик с пустыми полями принимается; capacity и
 *    units_count от 1, цена от 0 (0 принимается), площадь больше 0; slug уникален; размещение
 *    ссылается ровно на одну запись; используемое изображение не удаляется; удаление категории,
 *    услуги, удобства снимает их связи, а изображения оставляет; тип факта у услуги не
 *    повторяется, факт ссылается на услугу, настройка категории одна на ключ (шаг C1);
 * 6. integrity_check и foreign_key_check чистые;
 * 7. публичная модель услуги (шаг C1: колонки services, service_facts, service_categories) после
 *    обновления и первого запуска пуста — её наполняет только будущий переход.
 *
 * РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ: копия снимается через `backup()` во временную папку ОС, база
 * поднимается в дочернем процессе — тем же `scripts/ensure-admin.ts`, что и при выкладке, то
 * есть настоящим перезапуском. Писем нет: инициализация их не шлёт. Падение — код 1, в том
 * числе когда проверять нечего (в источнике нет броней или услуг).
 *
 * Обязательна при правке lib/db/schema.sql, lib/db/migrate.ts и всего, что задача 20 добавит
 * в хранилище. Новая таблица хранилища — в STORE_TABLES, новая колонка существующей таблицы —
 * в ADDED_COLUMNS (у услуг — витрина в SERVICE_SHOWCASE_COLUMNS, публичная модель в
 * SERVICE_PUBLIC_DEFAULTS). Колонки задачи 11 (bookings.request_id,
 * children), индекс и триггер номера заявки сверяются у новой и обновлённой базы так же.
 */

const STORE_TABLES = [
  "media",
  "room_categories",
  "room_category_media",
  "amenities",
  "room_category_amenities",
  "room_category_specs",
  "service_media",
  "hotel_amenities",
  "showcase_placements",
  // «Сервис и забота» на главной: настройки блока, одна строка (переход из конфига наполняет её при открытии базы)
  "home_care_block",
  // «Городские места рядом» на главной: выбор владельца (версия блока и места). Переход (lib/db/homeLeisureHandoff.ts) наполняет их при открытии базы
  "home_leisure_block",
  "home_leisure_places",
  // Каталог «Чем заняться» (lib/db/leisureCatalogHandoff.ts): объекты, дополнительные категории, факты, фото объектов, авторство файлов и
  // версия каталога. Переход наполняет их при открытии базы
  "leisure_places",
  "leisure_place_categories",
  "leisure_place_facts",
  "leisure_place_media",
  "media_credits",
  "leisure_catalog",
  // Публичная модель услуги (шаг C1): факты и настройки системных категорий. Инициализация их не наполняет
  "service_facts",
  "service_categories",
  // Аренда резервной копии (C7, M1). Инициализация её не наполняет
  "media_lease",
  // Расширенная услуга (C8): фото мест страницы, пункты, «Полезно знать», общие тексты сайта.
  // Инициализация наполняет только фото первого экрана услуги прежнего тизера SPA (EXPANDED_TABLES)
  "service_page_media",
  "service_features",
  "service_info_facts",
  "site_settings",
  // Реквизиты организации и PDF-документы страницы «Гостям»: реквизиты наполняет перенос из конфига
  // (lib/db/legalDetailsHandoff.ts, LEGAL_TABLES), документы — только владелец. Состав проверяет npm run check:guests
  "legal_details",
  "legal_details_version",
  "documents",
  // Документы сайта: системные документы и редакции кладёт перенос (lib/db/documentsHandoff.ts, DOCUMENT_TABLES); состав проверяет
  // npm run check:documents
  "site_documents",
  "document_editions",
  "document_legacy_files",
  // Ресторан: прежние структурные расписания (строка на день и версия) и PDF-меню (три позиции, BLOB). Переходов из конфига нет,
  // инициализация их не наполняет. Состав и правила проверяет npm run check:restaurant
  "restaurant_schedule_state",
  "restaurant_schedule_days",
  "restaurant_menu_slots",
  // Часы ресторана и завтрака — две строки текста (прежние структурные расписания выше больше не источник, из них один раз
  // переносит lib/db/restaurantHoursHandoff.ts при открытии базы, если в них были данные; пустая база строку не получает)
  "restaurant_hours",
];

/**
 * Таблицы хранилища, которые наполняет сама инициализация (переключения этапов 5 и 7). media
 * переключение этапа 8 наполняет только фото «Главного в номере» — это проверяется отдельно
 */
const CATEGORY_TABLES = ["room_categories"];
const AMENITY_TABLES = ["amenities", "room_category_amenities"];
/**
 * Переключение витрины (этап 9): фото карточек, возможности отеля и строки «Ключевых услуг».
 * Размещения списка и главной (этап 10) инициализация не создаёт — это проверяется отдельно
 */
const SHOWCASE_TABLES = ["service_media", "hotel_amenities", "showcase_placements"];
/**
 * Характеристики карточки номера (задача 11): переход один раз включает существующим категориям
 * Площадь и Вместимость (lib/db/roomCardSpecsHandoff.ts)
 */
const CARD_SPECS_TABLES = ["room_category_specs"];
/**
 * Перенос услуг в единую модель (шаг C2, lib/db/servicePublicHandoff.ts): факты ключевых услуг.
 * Ещё он дописывает услуги из возможностей отеля (svc_amenity_*), их фото и публичные колонки
 * services — это сверяется ниже по отдельности, состав — npm run check:service-model.
 * service_categories он не наполняет
 */
const SERVICE_MODEL_TABLES = ["service_facts"];
/** Колонки services, которые пишет перенос в единую модель у прежних услуг */
const SERVICE_MODEL_COLUMNS = ["public_visible", "representation", "category_key", "category_sort_order", "key_sort_order"];
/** Фото категорий (C7, lib/db/roomPhotosHandoff.ts): связи из конфига; строки media создаёт он же */
const PHOTO_TABLES = ["room_category_media"];
/**
 * Перенос прежнего тизера SPA (C8, lib/db/serviceExpandedHandoff.ts): фото первого экрана услуги из
 * карты (и его строку media, если её не было); черновые тексты промо — колонки services, ниже
 */
const EXPANDED_TABLES = ["service_page_media"];
/** «Сервис и забота» на главной (lib/db/homeCareHandoff.ts): строка настроек блока и фото из конфига; места пунктов — showcase_placements */
const HOME_CARE_TABLES = ["home_care_block"];
/** «Чем заняться»: выбор для главной и каталог идей (lib/db/leisureCatalogHandoff.ts): строки версий, исходный состав, объекты и их содержимое */
const HOME_LEISURE_TABLES = [
  "home_leisure_block",
  "home_leisure_places",
  // Каталог «Чем заняться» (lib/db/leisureCatalogHandoff.ts): объекты, их категории, факты, фото, авторство файлов и версия каталога
  "leisure_places",
  "leisure_place_categories",
  "leisure_place_facts",
  "leisure_place_media",
  "media_credits",
  "leisure_catalog",
];
/** Реквизиты организации: перенос один раз кладёт строку и версию (lib/db/legalDetailsHandoff.ts) */
const LEGAL_TABLES = ["legal_details", "legal_details_version"];
const DOCUMENT_TABLES = ["site_documents", "document_editions"];
const INIT_FILLED = [...DOCUMENT_TABLES, ...LEGAL_TABLES, ...CATEGORY_TABLES, ...AMENITY_TABLES, ...PHOTO_TABLES, ...SHOWCASE_TABLES, ...CARD_SPECS_TABLES, ...SERVICE_MODEL_TABLES, ...EXPANDED_TABLES, ...HOME_CARE_TABLES, ...HOME_LEISURE_TABLES];

/**
 * Прежние услуги по колонкам `cols` без того, что пишут переходы: публичные колонки (шаг C2), а
 * если витрина не переключена — и колонки витрины (этап 9). Услуги svc_amenity_* дописывает C2
 */
function keptServices(db: Database.Database, cols: string[], showcaseSwitched: boolean): { count: number; hash: string } {
  const kept = cols.filter(
    (c) => !SERVICE_MODEL_COLUMNS.includes(c) && (showcaseSwitched || !Object.keys(SERVICE_SHOWCASE_COLUMNS).includes(c))
  );
  const rows = db.prepare(`SELECT ${kept.map((c) => `"${c}"`).join(", ")} FROM services WHERE id NOT LIKE 'svc_amenity_%' ORDER BY rowid`).raw().all();
  return { count: rows.length, hash: createHash("sha1").update(JSON.stringify(rows)).digest("hex") };
}

/** Прежние связи фото услуг — без связей услуг из возможностей отеля (шаг C2) */
function keptServiceMedia(db: Database.Database, cols: string[]): { count: number; hash: string } {
  const rows = db
    .prepare(`SELECT ${cols.map((c) => `"${c}"`).join(", ")} FROM service_media WHERE service_id NOT LIKE 'svc_amenity_%' ORDER BY rowid`)
    .raw()
    .all();
  return { count: rows.length, hash: createHash("sha1").update(JSON.stringify(rows)).digest("hex") };
}

/** Строки media, на которые ссылается «Главное в номере» */
const FEATURE_MEDIA = "SELECT feature_media_id FROM room_categories WHERE feature_media_id IS NOT NULL";
/** Строки media, которые создают переключения (этап 8, 9 и C7): фото блока, галереи категорий, карточек услуг и возможностей */
const HANDOFF_MEDIA = `${FEATURE_MEDIA} UNION SELECT media_id FROM room_category_media UNION SELECT media_id FROM service_media UNION SELECT media_id FROM hotel_amenities WHERE media_id IS NOT NULL UNION SELECT media_id FROM service_page_media UNION SELECT media_id FROM home_care_block WHERE media_id IS NOT NULL UNION SELECT media_id FROM leisure_place_media`;

/**
 * Метки переключений в legacy_handoff после инициализации. hotel_contacts — перенос контактов и
 * расположения отеля в свою таблицу (lib/db/hotelContactsHandoff.ts); саму таблицу и её
 * содержимое проверяет npm run check:contacts
 */
const HANDOFF_KEYS =
  "home_care,home_leisure,hotel_contacts,legal_details,leisure_catalog,leisure_illustrations,room_amenities,room_baseline,room_card_layout,room_card_specs,room_feature,room_overrides,room_photos,service_expanded_legacy,service_public_model,service_showcase,site_documents,social_links";

/** Служебные таблицы переключения: есть у новой и обновлённой базы, наполняет инициализация */
const HANDOFF_TABLES = ["legacy_handoff"];

/**
 * Колонки публичной модели услуги (шаг C1) и что в них лежит у любой услуги после инициализации:
 * их никто не наполняет — ни обновление, ни первый запуск, ни переходы
 */
const SERVICE_PUBLIC_DEFAULTS: Record<string, string | number | null> = {
  public_visible: 0,
  representation: null,
  category_key: null,
  category_sort_order: null,
  key_sort_order: null,
  popup_enabled: 0,
  popup_description: null,
  popup_action: "none",
};

/**
 * Колонки расширенной услуги (C8) и что в них у любой услуги после инициализации. Исключение —
 * услуга прежнего тизера SPA: заголовок и текст промо ей пишет перенос (EXPANDED_HANDOFF_COLUMNS)
 */
const SERVICE_EXPANDED_DEFAULTS: Record<string, string | number | null> = {
  slug: null,
  expanded_sort_order: null,
  expanded_published_at: null,
  page_label: null,
  page_title: null,
  page_intro: null,
  about_heading: null,
  about_text: null,
  features_heading: null,
  info_heading: null,
  page_cta: "none",
  promo_label: null,
  promo_title: null,
  promo_teaser: null,
};
const EXPANDED_HANDOFF_COLUMNS = ["promo_title", "promo_teaser"];

/** Колонки, которые обновление дописывает к существующим таблицам (COLUMN_MIGRATIONS) */
const ADDED_COLUMNS: Record<string, string[]> = {
  services: [
    "display_name",
    "detail_description",
    "card_status",
    "schedule",
    "details",
    "note",
    // Шаг C1: публичная модель услуги
    ...Object.keys(SERVICE_PUBLIC_DEFAULTS),
    // C8: расширенная услуга
    ...Object.keys(SERVICE_EXPANDED_DEFAULTS),
    // Бронирование, этап 2: признак «на номер / на всю заявку». У существующих услуг NULL — действует правило
    "booking_scope",
  ],
  room_categories: ["sort_order"],
  service_media: ["alt"],
  // Банковские реквизиты организации (дописаны к уже созданной legal_details)
  legal_details: ["account", "bank_name", "bik", "corr_account"],
  // C7: подпись фото категории на связи. У существующих связей пусто — сайт берёт название номера
  room_category_media: ["alt"],
  // Задача 11: номер заявки и дети по номерам. request_id заполняет бэкфилл (= id), children — пусто.
  // Документы, этап 3: редакции, с которыми согласился гость. У существующих заявок пусто
  bookings: ["request_id", "children", "document_acceptance"],
  // Задача 11, карточка номера: порядок удобств в категории. У существующих связей пусто
  room_category_amenities: ["sort_order"],
  // C7, M1: жизненный цикл загрузок (у существующих строк пусто — «в обороте»); M2: описание
  // сохранённого мастера загрузки (у демо-строк и прежних строк пусто)
  media: ["orphaned_at", "trashed_at", "width", "height", "bytes", "mime"],
};

/** Колонки витрины услуги и что в них лежит у существующей услуги сразу после обновления */
const SERVICE_SHOWCASE_COLUMNS: Record<string, string | null> = {
  display_name: null,
  detail_description: null,
  card_status: null,
  schedule: null,
  details: "[]",
  note: null,
};

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-schema-check-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

function open<T>(dbPath: string, read: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/**
 * Поднять базу так же, как при выкладке. .env не читается: путь и учётная запись — только
 * проверки. Для существующей базы учётная запись не задаётся — администратор там уже есть.
 */
function init(dbPath: string, admin: boolean): { code: number; stderr: string } {
  const result = spawnSync(TSX, ["scripts/ensure-admin.ts"], {
    encoding: "utf-8",
    env: {
      ...process.env,
      DATABASE_PATH: dbPath,
      ADMIN_EMAIL: admin ? "schema-check@example.com" : "",
      ADMIN_PASSWORD: admin ? randomBytes(12).toString("hex") : "",
    },
  });
  return { code: result.status ?? 1, stderr: (result.stderr ?? "").trim() };
}

function tables(db: Database.Database): string[] {
  return (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]
  ).map((row) => row.name);
}

function columns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name);
}

/** Строки таблицы по заданным колонкам, в порядке rowid — отпечатком */
function rowsDigest(db: Database.Database, table: string, cols: string[], where = ""): { count: number; hash: string } {
  const list = cols.map((c) => `"${c}"`).join(", ");
  const rows = db.prepare(`SELECT ${list} FROM "${table}" ${where} ORDER BY rowid`).raw().all();
  return { count: rows.length, hash: createHash("sha1").update(JSON.stringify(rows)).digest("hex") };
}

/** Объекты схемы: тип, имя, текст определения */
function schemaObjects(db: Database.Database): Map<string, string | null> {
  const rows = db
    .prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_autoindex_%'")
    .all() as { type: string; name: string; sql: string | null }[];
  return new Map(rows.map((row) => [`${row.type} ${row.name}`, row.sql]));
}

/** Вся база отпечатком: определения и строки всех таблиц */
function fingerprint(dbPath: string): string {
  return open(dbPath, (db) => {
    const objects = [...schemaObjects(db)].sort(([a], [b]) => a.localeCompare(b));
    const data = tables(db).map((t) => [t, rowsDigest(db, t, columns(db, t))]);
    return createHash("sha1").update(JSON.stringify({ objects, data })).digest("hex");
  });
}

/**
 * Структура таблицы, как её видит SQLite, — без текста CREATE: у обновлённой базы колонки
 * services дописаны ALTER'ом, и текст определения законно отличается от новой базы.
 */
function structure(db: Database.Database, table: string): string {
  const cols = db.prepare(`PRAGMA table_info("${table}")`).all();
  const fks = (
    db.prepare(`PRAGMA foreign_key_list("${table}")`).all() as {
      table: string;
      from: string;
      to: string | null;
      on_delete: string;
      on_update: string;
    }[]
  ).map(({ table: target, from, to, on_delete, on_update }) => ({ target, from, to, on_delete, on_update }));
  const indexes = (
    db.prepare(`PRAGMA index_list("${table}")`).all() as {
      name: string;
      unique: number;
      origin: string;
      partial: number;
    }[]
  )
    .map((index) => ({
      // Имя автоиндекса зависит от порядка создания — сравниваем по составу
      name: index.origin === "c" ? index.name : index.origin,
      unique: index.unique,
      partial: index.partial,
      columns: (db.prepare(`PRAGMA index_info("${index.name}")`).all() as { name: string }[]).map((c) => c.name),
      sql:
        (db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(index.name) as { sql: string | null })?.sql ??
        null,
    }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify({ cols, fks, indexes });
}

/** Ограничение должно отказать (или пропустить) операцию */
function expectRejected(db: Database.Database, name: string, sql: string): void {
  let error = "";
  try {
    db.exec(sql);
  } catch (e) {
    error = (e as Error).message;
  }
  check(name, error !== "", "операция прошла, а должна была упасть");
}

function expectAccepted(db: Database.Database, name: string, sql: string): void {
  let error = "";
  try {
    db.exec(sql);
  } catch (e) {
    error = (e as Error).message;
  }
  check(name, error === "", error);
}

const count = (db: Database.Database, sql: string) => (db.prepare(sql).get() as { n: number }).n;

// ── 1. обновление существующей базы ──────────────────────────────────────────

async function prepareCopies(): Promise<{ before: string; updated: string }> {
  const before = path.join(WORK_DIR, "before.db");
  const updated = path.join(WORK_DIR, "updated.db");
  const source = new Database(SOURCE, { readonly: true, fileMustExist: true });
  try {
    await source.backup(before);
  } finally {
    source.close();
  }
  fs.copyFileSync(before, updated);
  return { before, updated };
}

function checkUpdate(before: string, updated: string): boolean {
  console.log(`\nОбновление существующей базы (копия ${SOURCE}):`);

  const sizes = open(before, (db) => ({
    bookings: tables(db).includes("bookings") ? count(db, "SELECT COUNT(*) AS n FROM bookings") : 0,
    services: tables(db).includes("services") ? count(db, "SELECT COUNT(*) AS n FROM services") : 0,
    users: tables(db).includes("users") ? count(db, "SELECT COUNT(*) AS n FROM users") : 0,
  }));
  check(
    "в источнике есть брони, услуги и администратор — обновлять есть что",
    sizes.bookings > 0 && sizes.services > 0 && sizes.users > 0,
    `броней ${sizes.bookings}, услуг ${sizes.services}, учётных записей ${sizes.users}; ` +
      "нужна работающая база (npm run db:seed) или DATABASE_PATH на неё"
  );
  if (sizes.bookings === 0 || sizes.services === 0 || sizes.users === 0) return false;

  const run = init(updated, false);
  check("обновление без ошибок и без stderr", run.code === 0 && run.stderr === "", `код ${run.code}\n${run.stderr}`);
  if (run.code !== 0) return false;

  const was = open(before, (db) => ({
    objects: schemaObjects(db),
    tables: tables(db),
    columns: Object.fromEntries(
      Object.keys(ADDED_COLUMNS).map((t) => [t, tables(db).includes(t) ? columns(db, t) : []])
    ) as Record<string, string[]>,
    data: new Map(tables(db).map((t) => [t, { cols: columns(db, t), ...rowsDigest(db, t, columns(db, t)) }])),
    switched: tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'room_overrides'") > 0,
    amenitiesSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'room_amenities'") > 0,
    featureSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'room_feature'") > 0,
    showcaseSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'service_showcase'") > 0,
    photosSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'room_photos'") > 0,
    cardSpecsSwitched:
      tables(db).includes("legacy_handoff") &&
      count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key IN ('room_card_specs', 'room_card_layout')") === 2,
    publicSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'service_public_model'") > 0,
    expandedSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'service_expanded_legacy'") > 0,
    contactsSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'hotel_contacts'") > 0,
    legalSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'legal_details'") > 0,
    // Соцсети отеля: метка 'social_links' (перенос прежнего VK в список, lib/db/hotelSocialLinksHandoff.ts)
    socialSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'social_links'") > 0,
    leisureSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'leisure_catalog'") > 0,
    // Замена фото CC BY-SA на сгенерированные иллюстрации (lib/db/leisureIllustrationsHandoff.ts): метка и три таблицы каталога
    illustrationsSwitched:
      tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'leisure_illustrations'") > 0,
    // Без того, что у прежних услуг пишут переходы этапа 9 и шага C2
    serviceCore: tables(db).includes("services")
      ? keptServices(
          db,
          columns(db, "services"),
          tables(db).includes("legacy_handoff") && count(db, "SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = 'service_showcase'") > 0
        )
      : null,
    serviceMediaCore: tables(db).includes("service_media") ? keptServiceMedia(db, columns(db, "service_media")) : null,
    // Без колонок блока и только прежние строки media — то, что переход этапа 8 не меняет
    featureFree: tables(db).includes("room_categories")
      ? rowsDigest(db, "room_categories", columns(db, "room_categories").filter((c) => !c.startsWith("feature_")))
      : null,
    // Счётчики автонумерации без media: фото категорий (C7) создают строки media, и счётчик растёт
    documentsSwitched: tables(db).includes("legacy_handoff") && db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'site_documents'").get() !== undefined,
    handoffFree: tables(db).includes("legacy_handoff") ? rowsDigest(db, "legacy_handoff", ["key", "value", "updated_at"], "WHERE key <> 'site_documents'") : null,
    sequenceFree: tables(db).includes("sqlite_sequence") ? rowsDigest(db, "sqlite_sequence", ["name", "seq"], "WHERE name NOT IN ('media', 'leisure_place_facts', 'document_editions')") : null,
    mediaIds: tables(db).includes("media") ? (db.prepare("SELECT id FROM media ORDER BY id").all() as { id: number }[]).map((r) => r.id) : [],
  }));
  // Ожидания — от того, чего в источнике не было: источник может быть уже обновлён (рабочая
  // база после npm run dev), и тогда обновление обязано не изменить в нём ничего
  const addedTables = STORE_TABLES.filter((t) => !was.tables.includes(t));
  const addedTo = Object.fromEntries(
    Object.entries(ADDED_COLUMNS).map(([t, cols]) => [t, was.tables.includes(t) ? cols.filter((c) => !was.columns[t]!.includes(c)) : []])
  ) as Record<string, string[]>;
  const addedCount = Object.values(addedTo).reduce((n, cols) => n + cols.length, 0);
  console.log(
    addedTables.length + addedCount > 0
      ? `  (источник до хранилища: обновление добавляет таблиц ${addedTables.length}, колонок ${addedCount})`
      : "  (источник уже с хранилищем: проверяется, что обновление в нём ничего не меняет)"
  );

  open(updated, (db) => {
    const now = schemaObjects(db);
    const altered = (key: string) => Object.entries(addedTo).some(([t, cols]) => key === `table ${t}` && cols.length > 0);
    const changed = [...was.objects]
      .filter(([key, sql]) => !altered(key) && now.get(key) !== sql)
      .map(([key]) => key);
    check("объекты схемы, бывшие до обновления, не изменились и не пропали", changed.length === 0, changed.join(", "));

    for (const [table, cols] of Object.entries(addedTo)) {
      if (cols.length === 0) continue;
      // ALTER TABLE ADD COLUMN дописывает определение колонки после последней колонки — перед
      // табличными ограничениями (PRIMARY KEY (…) у service_media), если они есть. Без добавленных
      // колонок определение должно совпасть с прежним
      const flat = (sql: string | null | undefined) => (sql ?? "").replace(/\s+/g, " ").trim();
      const sql = flat(now.get(`table ${table}`));
      const stripped = cols.reduce((text, c) => text.replace(new RegExp(`, ?"?${c}"? [^,]*?(?=,|\\)$)`), ""), sql);
      check(
        `определение ${table} только дописано колонками (${cols.join(", ")})`,
        stripped === flat(was.objects.get(`table ${table}`)) && cols.every((c) => sql.includes(` ${c} `) || sql.includes(`"${c}"`)),
        sql
      );
    }

    // Непереключённый источник: room_categories (пустую или от переноса этапа 4) переписывает
    // переключение — её состав проверяет checkStoreEmpty. Так же каталог удобств и метка в
    // legacy_handoff, если удобства не переключены (этап 7). Переключённый — не меняется вовсе
    // «Главное в номере» (этап 8), если не переключён: колонки feature_* категорий, новые строки
    // media его фото и метка — прежние строки media и остальные колонки категорий не меняются
    // Витрина (этап 9), если не переключена: фото карточек, возможности отеля, строки
    // «Ключевых услуг», колонки витрины services, новые строки media и метка
    const rewritten = [
      ...new Set([
        ...(was.switched ? [] : CATEGORY_TABLES),
        ...(was.amenitiesSwitched ? [] : [...AMENITY_TABLES, ...(was.switched ? HANDOFF_TABLES : [])]),
        ...(was.featureSwitched || !was.switched ? [] : HANDOFF_TABLES),
        ...(was.showcaseSwitched ? [] : [...SHOWCASE_TABLES, ...(was.tables.includes("legacy_handoff") ? HANDOFF_TABLES : [])]),
        // Фото категорий (C7), если не переключены: связи галереи, новые строки media и метка
        ...(was.photosSwitched ? [] : [...PHOTO_TABLES, ...(was.tables.includes("legacy_handoff") ? HANDOFF_TABLES : [])]),
        // Характеристики карточки (задача 11), если не переключены: строки характеристик и метка
        ...(was.cardSpecsSwitched ? [] : [...CARD_SPECS_TABLES, ...(was.tables.includes("legacy_handoff") ? HANDOFF_TABLES : [])]),
        // Единая модель услуг (шаг C2), если не перенесена: факты и метка; услуги и фото — ниже
        ...(was.publicSwitched ? [] : [...SERVICE_MODEL_TABLES, ...(was.tables.includes("legacy_handoff") ? HANDOFF_TABLES : [])]),
        // Прежний тизер SPA (C8), если не перенесён: фото первого экрана, новая строка media и метка
        ...(was.expandedSwitched ? [] : [...EXPANDED_TABLES, ...(was.tables.includes("legacy_handoff") ? HANDOFF_TABLES : [])]),
        // Контакты отеля, если не перенесены: метка (таблица hotel_contacts в источнике тогда новая)
        ...(was.contactsSwitched || !was.tables.includes("legacy_handoff") ? [] : HANDOFF_TABLES),
        // Реквизиты организации, если не перенесены: метка в legacy_handoff (таблицы реквизитов в источнике тогда новые)
        ...(was.legalSwitched || !was.tables.includes("legacy_handoff") ? [] : HANDOFF_TABLES),
        // Соцсети отеля, если не перенесены: метка в legacy_handoff (таблицы списка в источнике тогда новые)
        ...(was.socialSwitched || !was.tables.includes("legacy_handoff") ? [] : HANDOFF_TABLES),
        // «Чем заняться», если каталог не перенесён: метки (таблицы выбора и каталога в источнике тогда новые)
        ...(was.leisureSwitched || !was.tables.includes("legacy_handoff") ? [] : HANDOFF_TABLES),
        ...(was.illustrationsSwitched || !was.tables.includes("legacy_handoff") ? [] : [...HANDOFF_TABLES, "leisure_places", "leisure_place_media", "media_credits"]),
      ]),
    ];
    let rows = 0;
    const differing: string[] = [];
    for (const [table, beforeRows] of was.data) {
      if (rewritten.includes(table)) continue;
      let before = beforeRows;
      let after = rowsDigest(db, table, before.cols);
      if (!was.featureSwitched && table === "room_categories" && was.featureFree) {
        before = { ...before, ...was.featureFree };
        after = rowsDigest(db, table, before.cols.filter((c) => !c.startsWith("feature_")));
      } else if ((!was.showcaseSwitched || !was.publicSwitched) && table === "services" && was.serviceCore) {
        before = { ...before, ...was.serviceCore };
        after = keptServices(db, before.cols, was.showcaseSwitched);
      } else if (!was.publicSwitched && table === "service_media" && was.serviceMediaCore) {
        before = { ...before, ...was.serviceMediaCore };
        after = keptServiceMedia(db, before.cols);
      } else if (!was.documentsSwitched && table === "legacy_handoff" && was.handoffFree) {
        // Перенос документов дописывает свою метку, остальные метки не меняются
        before = { ...before, ...was.handoffFree };
        after = rowsDigest(db, "legacy_handoff", ["key", "value", "updated_at"], "WHERE key <> 'site_documents'");
      } else if ((!was.photosSwitched || !was.expandedSwitched || !was.leisureSwitched || !was.illustrationsSwitched || !was.documentsSwitched) && table === "sqlite_sequence" && was.sequenceFree) {
        before = { ...before, ...was.sequenceFree };
        after = rowsDigest(db, "sqlite_sequence", ["name", "seq"], "WHERE name NOT IN ('media', 'leisure_place_facts', 'document_editions')");
      } else if ((!was.featureSwitched || !was.showcaseSwitched || !was.photosSwitched || !was.expandedSwitched || !was.leisureSwitched || !was.illustrationsSwitched) && table === "media") {
        const ids = was.mediaIds.join(",") || "NULL";
        const list = before.cols.map((c) => `"${c}"`).join(", ");
        const kept = db.prepare(`SELECT ${list} FROM media WHERE id IN (${ids}) ORDER BY rowid`).raw().all();
        after = { count: kept.length, hash: createHash("sha1").update(JSON.stringify(kept)).digest("hex") };
      }
      rows += after.count;
      if (after.count !== before.count || after.hash !== before.hash) differing.push(table);
    }
    check(
      `строки старых таблиц не изменились (${was.data.size - rewritten.filter((t) => was.data.has(t)).length} таблиц, ${rows} строк${rewritten.length ? `; переписывает переключение: ${rewritten.join(", ")}` : ""})`,
      differing.length === 0,
      differing.join(", ")
    );

    const missing = Object.keys(SERVICE_SHOWCASE_COLUMNS).filter((c) => !columns(db, "services").includes(c));
    check("у services есть все колонки витрины", missing.length === 0, `нет: ${missing.join(", ")}`);
    const prior = open(before, sourceServiceValues);
    checkServicePublicDefaults(db, prior);
    checkServiceExpandedDefaults(db, prior);
    checkRequestIds(db, addedTo.bookings?.includes("request_id") ?? false);

    checkStoreEmpty(db, addedTables, was.switched, was.amenitiesSwitched, was.featureSwitched, was.showcaseSwitched, was.photosSwitched);
    checkIntegrity(db);
  });
  return true;
}

/**
 * Таблицы хранилища есть; те, что появились только сейчас, пусты: наполняет их только явный
 * перенос (команда content:bootstrap удалена), а не инициализация. Исключения — room_categories (её
 * наполняет переключение этапа 5 категориями из конфига) и каталог удобств (переключение этапа 7
 * — удобствами конфига); база после них переключена.
 * `switchedBefore` / `amenitiesSwitchedBefore` — источник был переключён раньше: тогда состав
 * категорий и удобств — дело владельца (админка), и с конфигом он не сверяется; что
 * инициализация не изменила в нём ни строки, проверяет checkUpdate.
 */
function checkStoreEmpty(
  db: Database.Database,
  created: string[],
  switchedBefore = false,
  amenitiesSwitchedBefore = false,
  featureSwitchedBefore = false,
  showcaseSwitchedBefore = false,
  photosSwitchedBefore = false
): void {
  const present = tables(db);
  const absent = [...STORE_TABLES, ...HANDOFF_TABLES].filter((t) => !present.includes(t));
  check("все таблицы хранилища на месте", absent.length === 0, `нет: ${absent.join(", ")}`);
  const untouched = created.filter((t) => !INIT_FILLED.includes(t));
  const filled = untouched.filter(
    (t) =>
      present.includes(t) &&
      count(db, t === "media" ? `SELECT COUNT(*) AS n FROM media WHERE id NOT IN (${HANDOFF_MEDIA})` : `SELECT COUNT(*) AS n FROM "${t}"`) > 0
  );
  check(
    `инициализация не наполняет новые таблицы хранилища, кроме категорий, удобств, витрины, фото категорий и их фото (${untouched.length})`,
    filled.length === 0,
    `есть строки: ${filled.join(", ")}`
  );
  if (present.includes("showcase_placements") && created.includes("showcase_placements")) {
    check(
      "из размещений инициализация создаёт только «Ключевые услуги» и «Сервис и забота» (переход home_care)",
      count(db, "SELECT COUNT(*) AS n FROM showcase_placements WHERE block NOT IN ('services_featured', 'home_care')") === 0
    );
  }
  if (present.includes("showcase_placements") && !showcaseSwitchedBefore) checkShowcaseFromConfig(db);
  if (present.includes("room_categories") && !featureSwitchedBefore) {
    // «Главное в номере» конфига — у категорий из конфига, которые есть в базе
    const wrong = siteConfig.rooms.filter((room) => {
      const row = db
        .prepare(
          `SELECT rc.feature_enabled AS enabled, rc.feature_eyebrow AS eyebrow, rc.feature_heading AS heading, rc.feature_text AS text, m.path AS image
           FROM room_categories rc LEFT JOIN media m ON m.id = rc.feature_media_id WHERE rc.id = ?`
        )
        .get(room.id) as { enabled: number; eyebrow: string | null; heading: string | null; text: string | null; image: string | null } | undefined;
      if (!row) return false;
      const f = room.feature;
      const want = f
        ? { enabled: 1, eyebrow: f.eyebrow || null, heading: f.heading, text: f.text, image: f.image || null }
        : { enabled: 0, eyebrow: null, heading: null, text: null, image: null };
      return JSON.stringify(row) !== JSON.stringify(want);
    });
    check("«Главное в номере» переключено: блоки и их фото — из конфига", wrong.length === 0, `расходятся: ${wrong.map((r) => r.id).join(", ")}`);
  }
  if (present.includes("room_category_media") && !photosSwitchedBefore) {
    // Фото конфига (C7) — у категорий из конфига, которые есть в базе, ровно этим списком и порядком
    const inDb = new Set((db.prepare("SELECT id FROM room_categories").all() as { id: string }[]).map((r) => r.id));
    const wrong = siteConfig.rooms
      .filter((room) => inDb.has(room.id))
      .filter((room) => {
        const got = (
          db
            .prepare(
              `SELECT m.path, l.alt FROM room_category_media l JOIN media m ON m.id = l.media_id WHERE l.category_id = ? ORDER BY l.sort_order`
            )
            .all(room.id) as { path: string; alt: string | null }[]
        );
        const want = [room.photo, ...room.gallery].filter(Boolean);
        return got.map((r) => r.path).join("|") !== want.join("|") || got.some((r) => r.alt !== null);
      })
      .map((room) => room.id);
    check("фото категорий переключены: список и порядок — из конфига, подписи на связях пусты", wrong.length === 0, `расходятся: ${wrong.join(", ")}`);
  }
  if (present.includes("room_categories") && !switchedBefore) {
    const ids = (db.prepare("SELECT id FROM room_categories WHERE status = 'published' ORDER BY sort_order, id").all() as { id: string }[])
      .map((r) => r.id)
      .join(",");
    const expected = siteConfig.rooms.map((r) => r.id).join(",");
    check("категории номеров переключены: все из конфига, по порядку", ids === expected, `в базе ${ids}, в конфиге ${expected}`);
  }
  if (present.includes("amenities") && !amenitiesSwitchedBefore) {
    // Удобства конфига — у категорий из конфига, которые есть в базе, ровно тем набором
    const linked = (id: string) =>
      (db.prepare("SELECT a.name FROM room_category_amenities l JOIN amenities a ON a.id = l.amenity_id WHERE l.category_id = ? ORDER BY a.name").all(id) as {
        name: string;
      }[]).map((r) => r.name);
    const inDb = new Set((db.prepare("SELECT id FROM room_categories").all() as { id: string }[]).map((r) => r.id));
    const wrong = siteConfig.rooms
      .filter((room) => inDb.has(room.id))
      .filter((room) => linked(room.id).join("|") !== room.amenityCategories.flatMap((g) => g.items).sort().join("|"))
      .map((room) => room.id);
    const names = new Set(siteConfig.rooms.flatMap((room) => room.amenityCategories.flatMap((g) => g.items)));
    check(
      "удобства переключены: каталог и выбор категорий — из конфига",
      wrong.length === 0 && count(db, "SELECT COUNT(*) AS n FROM amenities") === names.size,
      `расходятся: ${wrong.join(", ")}`
    );
  }
  if (present.includes("legacy_handoff")) {
    const keys = (db.prepare("SELECT key FROM legacy_handoff ORDER BY key").all() as { key: string }[]).map((r) => r.key).join(",");
    check("метки переключений, снимок и исходные значения записаны", keys === HANDOFF_KEYS, keys);
  }
}

/**
 * Витрина переключена из конфига (этап 9): «Ключевые услуги» — карточки конфига по порядку
 * (услуги по id, возможности — по названию после сведения формулировок), у услуг с карточкой —
 * заголовок, текст и фото с подписью карточки на связи; у остальных услуг витрины нет
 */
function checkShowcaseFromConfig(db: Database.Database): void {
  const canonical = new Map(contentDecisions.hotelAmenityMerges.flatMap((m) => m.variants.map((v) => [v.text, m.name] as const)));
  const cards = siteConfig.servicesPage?.featured?.items ?? [];
  const want = cards.map((c) => (c.serviceId ? `service:${c.serviceId}` : `amenity:${canonical.get(c.title) ?? c.title}`)).join("|");
  const got = (
    db
      .prepare(
        `SELECT p.service_id, h.name FROM showcase_placements p LEFT JOIN hotel_amenities h ON h.id = p.hotel_amenity_id
         WHERE p.block = 'services_featured' ORDER BY p.sort_order`
      )
      .all() as { service_id: string | null; name: string | null }[]
  )
    .map((r) => (r.service_id ? `service:${r.service_id}` : `amenity:${r.name}`))
    .join("|");
  check("«Ключевые услуги» переключены: карточки конфига по порядку", got === want, `в базе ${got}, в конфиге ${want}`);
  // Услуги из возможностей отеля (шаг C2) — не витрина этапа 9, их сверяет npm run check:service-model
  const wrong = (db.prepare("SELECT id, display_name, detail_description FROM services WHERE id NOT LIKE 'svc_amenity_%'").all() as {
    id: string;
    display_name: string | null;
    detail_description: string | null;
  }[]).filter((s) => {
    const card = cards.find((c) => c.serviceId === s.id);
    const link = db
      .prepare("SELECT m.path, l.alt FROM service_media l JOIN media m ON m.id = l.media_id WHERE l.service_id = ? ORDER BY l.sort_order")
      .all(s.id) as { path: string; alt: string | null }[];
    const wantLink = card?.image ? [{ path: card.image.src, alt: card.image.alt }] : [];
    return (
      s.display_name !== (card?.title ?? null) ||
      s.detail_description !== (card?.description ?? null) ||
      JSON.stringify(link) !== JSON.stringify(wantLink)
    );
  });
  check("витрина услуг и подписи фото на связи — из конфига", wrong.length === 0, `расходятся: ${wrong.map((s) => s.id).join(", ")}`);
}

function checkIntegrity(db: Database.Database): void {
  check("integrity_check", db.pragma("integrity_check", { simple: true }) === "ok");
  const broken = db.pragma("foreign_key_check") as unknown[];
  check("foreign_key_check", broken.length === 0, JSON.stringify(broken));
}

/**
 * Задача 11: у каждой строки bookings есть номер заявки. Если колонку дописало это обновление,
 * старые строки становятся заявками из одного номера (request_id = id), children пуст
 */
function checkRequestIds(db: Database.Database, addedNow: boolean): void {
  check("у всех строк bookings есть request_id", count(db, "SELECT COUNT(*) AS n FROM bookings WHERE request_id IS NULL") === 0);
  if (addedNow) {
    check(
      "бэкфилл: request_id = id, children пуст",
      count(db, "SELECT COUNT(*) AS n FROM bookings WHERE request_id != id OR children IS NOT NULL") === 0
    );
  }
}

/** Структура без позиции колонок: определения по имени */
function unordered(json: string): string {
  const parsed = JSON.parse(json) as { cols: { cid?: number; name: string }[] };
  const cols = parsed.cols.map((col) => ({ ...col, cid: undefined })).sort((x, y) => x.name.localeCompare(y.name));
  return JSON.stringify({ ...parsed, cols });
}

/** Триггеры таблицы: имя и текст определения */
function triggers(db: Database.Database, table: string): string {
  return JSON.stringify(
    db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name").all(table)
  );
}

/**
 * Значения колонок services в источнике обновления: у услуги, которая была в источнике вместе с
 * колонкой, ожидается её прежнее значение (данные владельца — обновление их не трогает), у остальных —
 * умолчание. Для новой базы — пусто: умолчания у всех
 */
type SourceServiceValues = Map<string, Record<string, unknown>>;

function sourceServiceValues(db: Database.Database): SourceServiceValues {
  if (!tables(db).includes("services")) return new Map();
  return new Map((db.prepare("SELECT * FROM services").all() as Record<string, unknown>[]).map((row) => [String(row.id), row]));
}

/** Ожидаемое значение колонки: прежнее значение источника, если оно было, иначе умолчание */
function expectedValue(prior: SourceServiceValues, id: unknown, column: string, fallback: unknown): unknown {
  const row = prior.get(String(id));
  return row !== undefined && column in row ? row[column] : fallback;
}

/**
 * Публичная модель услуги (шаг C1) после инициализации пуста у всех услуг: ни одна не показана
 * на сайте новой моделью, представление, категория, порядки и pop-up не заданы. У услуг источника,
 * где колонки уже были, — их прежние значения
 */
function checkServicePublicDefaults(db: Database.Database, prior: SourceServiceValues = new Map()): void {
  const cols = Object.keys(SERVICE_PUBLIC_DEFAULTS);
  const present = columns(db, "services");
  const absent = cols.filter((c) => !present.includes(c));
  if (absent.length > 0) {
    check("у services есть колонки публичной модели", false, `нет: ${absent.join(", ")}`);
    return;
  }
  // Перенос в единую модель (шаг C2) пишет только показ, представление, категорию и порядки;
  // pop-up не задаёт никому, а у услуг, которые не показывает, оставляет умолчания. Состав — npm run check:service-model
  const rows = db.prepare(`SELECT id, ${cols.join(", ")} FROM services`).all() as Record<string, unknown>[];
  const off = rows
    .filter((row) =>
      cols.some((c) => (row.public_visible === 1 && SERVICE_MODEL_COLUMNS.includes(c) ? false : row[c] !== expectedValue(prior, row.id, c, SERVICE_PUBLIC_DEFAULTS[c])))
    )
    .map((row) => String(row.id));
  check(
    `публичная модель услуг: pop-up не задан, у непоказанных — умолчания (${rows.length} услуг, показано ${rows.filter((r) => r.public_visible === 1).length})`,
    rows.length > 0 && off.length === 0,
    off.length > 0 ? `не умолчания: ${off.join(", ")}` : "услуг нет"
  );
}

/**
 * Расширенная услуга (C8) после инициализации — умолчания у всех услуг; у услуги прежнего тизера SPA
 * перенос пишет только заголовок и текст промо (представление, показ и адрес не трогает)
 */
function checkServiceExpandedDefaults(db: Database.Database, prior: SourceServiceValues = new Map()): void {
  const cols = Object.keys(SERVICE_EXPANDED_DEFAULTS);
  const present = columns(db, "services");
  const absent = cols.filter((c) => !present.includes(c));
  if (absent.length > 0) {
    check("у services есть колонки расширенной услуги", false, `нет: ${absent.join(", ")}`);
    return;
  }
  const target = (db.prepare("SELECT value FROM legacy_handoff WHERE key = 'service_expanded_legacy'").get() as { value: string } | undefined)?.value;
  const targetId = target ? (JSON.parse(target) as { serviceId?: string }).serviceId : undefined;
  const rows = db.prepare(`SELECT id, ${cols.join(", ")} FROM services`).all() as Record<string, unknown>[];
  const off = rows
    .filter((row) =>
      cols.some((c) => (row.id === targetId && EXPANDED_HANDOFF_COLUMNS.includes(c) ? false : row[c] !== expectedValue(prior, row.id, c, SERVICE_EXPANDED_DEFAULTS[c])))
    )
    .map((row) => String(row.id));
  check(
    `расширенная услуга: у всех умолчания, кроме черновика промо прежнего тизера${targetId ? ` («${targetId}»)` : ""}`,
    rows.length > 0 && off.length === 0,
    off.length > 0 ? `не умолчания: ${off.join(", ")}` : "услуг нет"
  );
}

// ── 2. новая база ─────────────────────────────────────────────────────────────

function checkFresh(): string | null {
  console.log("\nНовая база (db:ensure-admin на папке без базы):");
  const fresh = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  const run = init(fresh, true);
  check("первый запуск без ошибок и без stderr", run.code === 0 && run.stderr === "", `код ${run.code}\n${run.stderr}`);
  if (run.code !== 0 || !fs.existsSync(fresh)) return null;

  open(fresh, (db) => {
    check("администратор создан", count(db, "SELECT COUNT(*) AS n FROM users") === 1);
    check("услуги из конфига наполнены", count(db, "SELECT COUNT(*) AS n FROM services") > 0);
    checkServicePublicDefaults(db);
    checkServiceExpandedDefaults(db);
    checkStoreEmpty(db, STORE_TABLES);
    checkRequestIds(db, false);
    checkIntegrity(db);
  });
  return fresh;
}

// ── 3. одинаковая структура ───────────────────────────────────────────────────

function checkSameStructure(fresh: string, updated: string): void {
  console.log("\nСтруктура хранилища у новой и обновлённой базы:");
  for (const table of [...STORE_TABLES, ...HANDOFF_TABLES, "services"]) {
    const a = open(fresh, (db) => structure(db, table));
    const b = open(updated, (db) => structure(db, table));
    check(table, a === b, `новая: ${a}\nобновлённая: ${b}`);
  }
  // Защитные триггеры мест показа изображений (C7, M1): строятся из реестра при инициализации
  for (const { table } of MEDIA_REFERENCES) {
    const a = open(fresh, (db) => triggers(db, table));
    const b = open(updated, (db) => triggers(db, table));
    check(`${table}: защитные триггеры изображений`, a === b && a.includes("trg_media_link_"), `новая: ${a}\nобновлённая: ${b}`);
  }
  // bookings (задача 11) — без позиции колонок: старые колонки дописывались миграциями до
  // задачи 20 в другом порядке, чем в schema.sql. Сверяются определения колонок, индексы
  // (в том числе idx_bookings_request) и триггер номера заявки
  const a = open(fresh, (db) => unordered(structure(db, "bookings")) + triggers(db, "bookings"));
  const b = open(updated, (db) => unordered(structure(db, "bookings")) + triggers(db, "bookings"));
  check(
    "bookings (колонки без порядка, индексы, триггеры)",
    a === b && a.includes("idx_bookings_request") && a.includes("trg_bookings_request_id"),
    `новая: ${a}\nобновлённая: ${b}`
  );
}

// ── 2а. наполненное хранилище ─────────────────────────────────────────────────

/**
 * Наполненное хранилище: копия обновлённой базы, на которой переходы при открытии уже наполнили
 * таблицы хранилища (команда переноса этапа 4 удалена — все её части закрыты переходами), затем
 * обычная инициализация: строки хранилища и всё остальное не меняются.
 */
function checkFilled(updated: string): string | null {
  console.log("\nНаполненное хранилище (копия, затем инициализация):");
  const filled = path.join(WORK_DIR, "filled.db");
  fs.copyFileSync(updated, filled);
  const rows = open(filled, (db) => STORE_TABLES.reduce((n, t) => n + count(db, `SELECT COUNT(*) AS n FROM "${t}"`), 0));
  check("хранилище наполнено", rows > 0, "строк нет");
  const photos = open(filled, (db) => count(db, "SELECT COUNT(*) AS n FROM room_category_media"));
  check("фото категорий привязаны к переключённым категориям (переход при открытии базы)", photos > 0, "фото категорий нет");
  return filled;
}

// ── 4. повторный запуск ───────────────────────────────────────────────────────

function checkRepeat(label: string, dbPath: string, admin: boolean): void {
  console.log(`\nПовторный запуск (${label}):`);
  const first = fingerprint(dbPath);
  for (const attempt of [2, 3]) {
    const run = init(dbPath, admin);
    check(`запуск ${attempt}: без ошибок и без stderr`, run.code === 0 && run.stderr === "", `код ${run.code}\n${run.stderr}`);
    check(`запуск ${attempt}: схема и данные не изменились`, fingerprint(dbPath) === first);
  }
}

// ── 5. ограничения ────────────────────────────────────────────────────────────

function checkConstraints(fresh: string): void {
  console.log("\nОграничения (на копии новой базы):");
  const scratch = path.join(WORK_DIR, "constraints.db");
  fs.copyFileSync(fresh, scratch);
  const db = new Database(scratch);
  try {
    check("внешние ключи включены, как у сайта", db.pragma("foreign_keys", { simple: true }) === 1);
    // Новая база уже с каталогом удобств (этап 7) и витриной (этап 9) из конфига: ограничения
    // проверяются на пустых таблицах
    db.exec(
      "DELETE FROM room_category_amenities; DELETE FROM amenities; DELETE FROM showcase_placements; DELETE FROM service_media; DELETE FROM hotel_amenities; DELETE FROM service_page_media; DELETE FROM service_features; DELETE FROM home_care_block; DELETE FROM leisure_place_media;"
    );
    const service = (db.prepare("SELECT id FROM services ORDER BY sort_order LIMIT 1").get() as { id: string }).id;

    expectAccepted(db, "черновик без полей принимается", "INSERT INTO room_categories (id) VALUES ('d1')");
    expectAccepted(db, "второй черновик без slug принимается", "INSERT INTO room_categories (id) VALUES ('d2')");
    const draft = db.prepare("SELECT status, is_active, feature_enabled FROM room_categories WHERE id = 'd1'").get();
    check(
      "черновик по умолчанию: draft, не продаётся, без «Главного в номере»",
      JSON.stringify(draft) === JSON.stringify({ status: "draft", is_active: 0, feature_enabled: 0 }),
      JSON.stringify(draft)
    );
    expectAccepted(
      db,
      "заполненная категория с ценой 0 принимается",
      `INSERT INTO room_categories (id, slug, name, capacity, units_count, price_per_night, area, layout_detail)
       VALUES ('c1', 'c1', 'Категория', 1, 1, 0, 24.5, 'кровать')`
    );
    expectRejected(db, "capacity = 0 отклоняется", "INSERT INTO room_categories (id, capacity) VALUES ('r1', 0)");
    expectRejected(db, "units_count = 0 отклоняется", "INSERT INTO room_categories (id, units_count) VALUES ('r2', 0)");
    expectRejected(db, "отрицательная цена отклоняется", "INSERT INTO room_categories (id, price_per_night) VALUES ('r3', -1)");
    expectRejected(db, "площадь 0 отклоняется", "INSERT INTO room_categories (id, area) VALUES ('r4', 0)");
    expectAccepted(db, "черновик со slug принимается", "INSERT INTO room_categories (id, slug) VALUES ('s1', 'same')");
    expectRejected(db, "повтор slug отклоняется", "INSERT INTO room_categories (id, slug) VALUES ('s2', 'same')");

    // Новая база уже держит фото «Главного в номере» (переход этапа 8) — фикстура начинает с пустой media
    db.exec(`
      UPDATE room_categories SET feature_media_id = NULL;
      DELETE FROM room_category_media;
      DELETE FROM media;
      INSERT INTO media (id, source, path) VALUES (1, 'static_demo', '/a.png'), (2, 'static_demo', '/b.png'),
        (3, 'uploaded', 'u/c.webp'), (4, 'uploaded', 'u/d.webp'), (5, 'uploaded', 'u/e.webp');
      INSERT INTO room_category_media (category_id, media_id, sort_order) VALUES ('c1', 1, 0), ('c1', 2, 1);
      UPDATE room_categories SET feature_media_id = 3 WHERE id = 'c1';
      INSERT INTO amenities (id, name, group_key) VALUES (1, 'Wi-Fi', 'tech');
      INSERT INTO room_category_amenities (category_id, amenity_id) VALUES ('c1', 1), ('d1', 1);
      INSERT INTO service_media (service_id, media_id, sort_order) VALUES ('${service}', 4, 0);
      INSERT INTO hotel_amenities (id, name, media_id) VALUES (1, 'Хранение багажа', 5);
      INSERT INTO media (id, source, path) VALUES (6, 'uploaded', 'u/f.webp'), (7, 'uploaded', 'u/g.webp');
      INSERT INTO service_page_media (service_id, slot, media_id, sort_order) VALUES ('${service}', 'hero', 6, 0), ('${service}', 'gallery', 6, 0);
      INSERT INTO service_features (service_id, sort_order, title, media_id) VALUES ('${service}', 0, 'Пункт', 7);
    `);
    expectRejected(db, "повтор изображения в том же источнике отклоняется", "INSERT INTO media (source, path) VALUES ('static_demo', '/a.png')");
    expectAccepted(
      db,
      "подпись фото услуги — на связи, у одного файла в разных местах своя (этап 9)",
      `UPDATE service_media SET alt = 'Подпись карточки' WHERE media_id = 4; UPDATE media SET alt = 'Подпись файла' WHERE id = 4`
    );
    expectRejected(db, "повтор названия удобства отклоняется", "INSERT INTO amenities (name, group_key) VALUES ('Wi-Fi', 'comfort')");
    expectRejected(db, "ссылка на несуществующее изображение отклоняется", "INSERT INTO room_category_media VALUES ('c1', 99, 2)");
    for (const [id, where] of [
      [1, "в галерее категории"],
      [3, "в «Главном в номере»"],
      [4, "в фото услуги"],
      [5, "у возможности отеля"],
      [6, "на странице расширенной услуги (C8)"],
      [7, "в пункте расширенной услуги (C8)"],
    ] as const) {
      expectRejected(db, `используемое изображение (${where}) не удаляется`, `DELETE FROM media WHERE id = ${id}`);
    }

    expectRejected(db, "размещение без ссылки отклоняется", "INSERT INTO showcase_placements (block, sort_order) VALUES ('home_care', 0)");
    expectRejected(
      db,
      "размещение с двумя ссылками отклоняется",
      `INSERT INTO showcase_placements (block, service_id, hotel_amenity_id, sort_order) VALUES ('home_care', '${service}', 1, 0)`
    );
    expectAccepted(
      db,
      "одна запись в нескольких блоках и группах принимается",
      `INSERT INTO showcase_placements (block, service_id, sort_order) VALUES ('services_featured', '${service}', 0);
       INSERT INTO showcase_placements (block, service_id, sort_order) VALUES ('home_care', '${service}', 0);
       INSERT INTO showcase_placements (block, group_key, hotel_amenity_id, sort_order) VALUES ('services_catalog', 'hotel', 1, 0);
       INSERT INTO showcase_placements (block, group_key, hotel_amenity_id, sort_order) VALUES ('services_catalog', 'trip', 1, 0);`
    );
    expectRejected(
      db,
      "повтор размещения в том же блоке отклоняется",
      `INSERT INTO showcase_placements (block, service_id, sort_order) VALUES ('services_featured', '${service}', 1)`
    );

    expectAccepted(db, "категорию с фото и удобствами можно удалить", "DELETE FROM room_categories WHERE id = 'c1'");
    check(
      "удаление категории снимает её фото и удобства, изображения остаются",
      count(db, "SELECT COUNT(*) AS n FROM room_category_media") === 0 &&
        count(db, "SELECT COUNT(*) AS n FROM room_category_amenities WHERE category_id = 'c1'") === 0 &&
        count(db, "SELECT COUNT(*) AS n FROM media") === 7
    );
    expectAccepted(db, "назначенное удобство можно удалить", "DELETE FROM amenities WHERE id = 1");
    check("удаление удобства снимает его со всех категорий", count(db, "SELECT COUNT(*) AS n FROM room_category_amenities") === 0);
    expectAccepted(
      db,
      "факты услуги разных типов, «Стоимость» без значения (шаг C1)",
      `INSERT INTO service_facts (service_id, fact_key, value, sort_order) VALUES ('${service}', 'hours', '24/7', 0), ('${service}', 'price', NULL, 1)`
    );
    expectRejected(
      db,
      "повтор типа факта у услуги отклоняется",
      `INSERT INTO service_facts (service_id, fact_key, value, sort_order) VALUES ('${service}', 'hours', 'Ежедневно', 2)`
    );
    expectRejected(
      db,
      "факт несуществующей услуги отклоняется",
      "INSERT INTO service_facts (service_id, fact_key, value, sort_order) VALUES ('нет-такой', 'hours', '24/7', 0)"
    );
    expectRejected(db, "факт без порядка отклоняется", `INSERT INTO service_facts (service_id, fact_key) VALUES ('${service}', 'age')`);
    expectAccepted(db, "настройка категории без названия принимается (шаг C1)", "INSERT INTO service_categories (key, sort_order) VALUES ('food', 0)");
    check(
      "настройка категории по умолчанию: включена, название по умолчанию",
      JSON.stringify(db.prepare("SELECT display_name, is_enabled FROM service_categories WHERE key = 'food'").get()) ===
        JSON.stringify({ display_name: null, is_enabled: 1 })
    );
    expectRejected(db, "повтор настройки категории отклоняется", "INSERT INTO service_categories (key, sort_order) VALUES ('food', 1)");
    expectRejected(db, "настройка категории без порядка отклоняется", "INSERT INTO service_categories (key) VALUES ('trip')");
    // C8: адрес страницы услуги уникален, у услуг без адреса NULL не повтор; факт «Полезно знать» не повторяется
    const other = (db.prepare("SELECT id FROM services WHERE id <> ? ORDER BY sort_order LIMIT 1").get(service) as { id: string }).id;
    expectAccepted(db, "адрес расширенной услуги принимается (C8)", `UPDATE services SET slug = 'spa' WHERE id = '${service}'`);
    expectRejected(db, "повтор адреса услуги отклоняется (C8)", `UPDATE services SET slug = 'spa' WHERE id = '${other}'`);
    expectAccepted(
      db,
      "факты «Полезно знать» разных типов (C8)",
      `INSERT INTO service_info_facts (service_id, fact_key, value, sort_order) VALUES ('${service}', 'hours', '24/7', 0), ('${service}', 'bring', 'Купальник', 1)`
    );
    expectRejected(
      db,
      "повтор типа в «Полезно знать» отклоняется (C8)",
      `INSERT INTO service_info_facts (service_id, fact_key, value, sort_order) VALUES ('${service}', 'hours', 'Ежедневно', 2)`
    );
    expectAccepted(db, "услугу с фото и размещениями можно удалить", `DELETE FROM services WHERE id = '${service}'`);
    check(
      "удаление услуги снимает её фото, факты, размещения и страницу расширенной, изображения остаются",
      count(db, "SELECT COUNT(*) AS n FROM service_media") === 0 &&
        count(db, `SELECT COUNT(*) AS n FROM service_facts WHERE service_id = '${service}'`) === 0 &&
        count(db, "SELECT COUNT(*) AS n FROM showcase_placements WHERE service_id IS NOT NULL") === 0 &&
        count(db, "SELECT COUNT(*) AS n FROM service_page_media") === 0 &&
        count(db, "SELECT COUNT(*) AS n FROM service_features") === 0 &&
        count(db, "SELECT COUNT(*) AS n FROM service_info_facts") === 0 &&
        count(db, "SELECT COUNT(*) AS n FROM media") === 7
    );
    expectAccepted(db, "возможность отеля с размещениями можно удалить", "DELETE FROM hotel_amenities WHERE id = 1");
    check("удаление возможности отеля снимает её размещения", count(db, "SELECT COUNT(*) AS n FROM showcase_placements") === 0);
    check("после всего внешние ключи целы", (db.pragma("foreign_key_check") as unknown[]).length === 0);
  } finally {
    db.close();
  }
}

// ── запуск ────────────────────────────────────────────────────────────────────

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`Нет базы ${SOURCE}. Нужна существующая база: npm run db:seed или DATABASE_PATH на неё.`);
    process.exitCode = 1;
    return;
  }

  const { before, updated } = await prepareCopies();
  const updatedOk = checkUpdate(before, updated);
  const fresh = checkFresh();
  if (updatedOk && fresh) checkSameStructure(fresh, updated);
  if (updatedOk) checkRepeat("обновлённая база", updated, false);
  const filled = updatedOk ? checkFilled(updated) : null;
  if (filled) checkRepeat("наполненное хранилище", filled, false);
  if (fresh) {
    checkRepeat("новая база", fresh, true);
    checkConstraints(fresh);
  }

  if (failures.length > 0) {
    console.log(`\nПРОВАЛ (${failures.length}). Временная папка оставлена: ${WORK_DIR}`);
    process.exitCode = 1;
  } else {
    console.log("\nВсё в порядке.");
  }
}

void main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    if (process.exitCode !== 1) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  });
