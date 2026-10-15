import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { handoffRoomAmenities } from "@/lib/db/roomAmenitiesHandoff";
import { handoffRoomCategories } from "@/lib/db/roomCategoriesHandoff";
import { handoffRoomFeatures } from "@/lib/db/roomFeatureHandoff";
import type { ResolvedRoom, Room } from "@/types";

/**
 * Ядро категорий номеров в room_categories и передача правок старого кода (задача 20, этап 5),
 * управление категориями в админке (этап 6): lib/db/roomCategoriesHandoff.ts, lib/rooms.ts,
 * lib/db/rooms.ts.
 *
 *   npm run check:rooms                                # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:rooms    # другая существующая база
 *
 * На копиях во временной папке ОС (РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ), писем нет. Сайт — настоящий
 * код в дочернем процессе (`tsx`), база поднимается тем же `scripts/ensure-admin.ts`, что при
 * выкладке. «Старый код» (до этапа 5) воспроизводится его запросом записи в room_overrides и его
 * выражением чтения — `legacyRooms` ниже, слово в слово как lib/rooms.ts до этапа 5.
 *
 * Проверяет:
 * 1. новая база: категории конфига по порядку, исходные значения и снимок; восемь запусков разом;
 * 2. база до переключения с правками администратора (и рабочая база): сайт показывает то же,
 *    что показывал старый код; порядок — не порядок строк;
 * 3. окно «сборка → перезапуск»: правку старого кода после переключения переносит следующее
 *    открытие базы, по полям; без правок ничего не пишется;
 * 4. правка админки: сразу на сайте, зеркало конкретными значениями, снимок; откат — старое
 *    выражение показывает то же; обратная выкладка переносит правки старой админки;
 * 5. исходные значения: зафиксированы при переключении, «Вернуть исходные» и NULL старого кода
 *    дают их, а не текущий конфиг;
 * 6. старые источники не источник: конфиг ядро не задаёт, room_overrides сайт не читает;
 * 7. непереключённые части (фото) — из конфига; удобства и «Главное в номере» — из базы и на
 *    демо-данных совпадают с конфигом;
 * 8. снятая с продажи категория: нет на сайте, `quoteStay` отказывает, в админке есть;
 * 9. адрес по slug, бронь по id;
 * 10. отказ переключения не оставляет следов; перенос этапа 4 ядро и «Главное в номере» не трогает.
 *
 * Этап 6 — полное управление категориями в админке (функции lib/db/rooms.ts, их вызывают ручки
 * /api/admin/rooms/**):
 * 11. черновик: создаётся по названию, сохраняется частично, нигде не виден и не бронируется;
 *     адрес из названия, уникальный, до публикации следует за названием или правится;
 * 12. публикация: неготовый черновик — отказ со списком полей; готовый — сразу в продаже, адрес
 *     закреплён; без записи в конфиге — заглушка фото, без удобств и «Главного»; цена и
 *     бронирование как у любой категории; зеркало для отката; продажа выкл/вкл;
 * 13. число номеров: меньше самой загруженной ночи с «сегодня» — отказ со списком записей,
 *     горизонта нет, прошлые ночи, истёкшие заявки и закрытые записи не мешают; больше — можно;
 * 14. вместимость: меньше гостей в записи «в работе» — отказ со списком; закрытые и прошлые не мешают;
 * 15. удаление: без записей — можно (черновик, опубликованная, категория из конфига — с зеркалом
 *     «не в продаже»); с любой записью, даже отменённой, — нельзя;
 * 16. два порядка независимы; устаревший состав — отказ; открытие рабочей базы новым кодом
 *     ничего не пишет (отель не меняется сам; единственное исключение — однократное переключение
 *     удобств, если рабочая база его ещё не прошла).
 *
 * Этап 7 — удобства номеров: каталог в базе (lib/db/amenities.ts) и переход
 * lib/db/roomAmenitiesHandoff.ts:
 * 17. переход на новой базе, на базе этапа 6 с пустыми таблицами (как на сервере), на базе после
 *     переноса этапа 4 (id сохраняются, лишнее уходит): страница номера показывает ровно удобства
 *     конфига — те же группы, названия, порядок, иконки; повторное открытие ничего не пишет;
 *     восемь открытий разом — один переход без дублей; противоречивый конфиг — отказ без следов;
 * 18. метка: правки владельца (переименование, снятие, удаление всех удобств) открытие базы не
 *     трогает и из конфига не возвращает, другой конфиг после перехода ни на что не влияет;
 * 19. каталог и выбор: одно удобство в нескольких категориях, переименование и смена группы видны
 *     везде, порядок внутри группы, устаревший состав — отказ; черновик с удобствами нигде не
 *     виден, после публикации — нужные группы; категория без удобств — без блока; удаление
 *     выбранного — отказ со списком (с черновиком), невыбранного — без висящих связей;
 *     удалённое удобство в сохранении категории — отказ без записи; неизвестная группа не роняет сайт;
 * 20. уникальность названия без учёта регистра и пробелов: последовательно и в гонке двух
 *     процессов (создание и переименование); контроль — та же гонка без блокировки записи
 *     создаёт дубль, то есть проверка чувствительна.
 *
 * Этап 8 — «Главное в номере»: колонки feature_* категории, переход lib/db/roomFeatureHandoff.ts,
 * правка через updateRoomCategory:
 * 21. переход на новой базе, на базе этапа 7 без данных блока (как на сервере: колонки пусты,
 *     media пуста), на базе после переноса этапа 4 (блок и галерея делят строку media — переход
 *     её переиспользует и ничего не пишет, кроме метки): страница номера показывает ровно блоки
 *     конфига; восемь открытий разом — один переход; удалённая до перехода категория конфига;
 *     категория не из конфига не тронута; противоречивый конфиг — отказ без следов;
 * 22. метка: скрытый, изменённый и очищенный владельцем блок открытие базы не возвращает, другой
 *     конфиг после перехода ни на что не влияет; сайт не читает блок и его фото из конфига;
 * 23. редактор: блок у черновика (неполный — сохраняется, включённый без заголовка или текста —
 *     отказ без записи по итоговому блоку), после публикации — на сайте без фото и без
 *     надзаголовка; скрыть и показать; снятая с продажи сохраняет блок; блок у категории из
 *     конфига с фото; удаление категории; правка блока не трогает зеркало и снимок.
 *
 * Обязательна при правке lib/db/roomCategoriesHandoff.ts, lib/db/roomAmenitiesHandoff.ts,
 * lib/rooms.ts, lib/db/rooms.ts, lib/db/amenities.ts, ручек /api/admin/rooms и
 * /api/admin/room-amenities и всего, что пишет room_overrides, legacy_handoff, amenities или
 * room_category_amenities. Падение — код 1.
 */

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-rooms-check-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const CONFIG = siteConfig.rooms;

const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

let copies = 0;
function copy(from: string, label: string): string {
  const to = path.join(WORK_DIR, `${String(++copies).padStart(2, "0")}-${label}.db`);
  const db = new Database(from, { readonly: true, fileMustExist: true });
  try {
    fs.writeFileSync(to, db.serialize());
  } finally {
    db.close();
  }
  return to;
}

function withDb<T>(dbPath: string, work: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { fileMustExist: true });
  try {
    return work(db);
  } finally {
    db.close();
  }
}

/** Поднять базу, как при выкладке (`db:ensure-admin`) */
function init(dbPath: string): { code: number; out: string } {
  const result = spawnSync(TSX, ["scripts/ensure-admin.ts"], {
    encoding: "utf-8",
    env: {
      ...process.env,
      DATABASE_PATH: dbPath,
      ADMIN_EMAIL: "rooms-check@example.com",
      ADMIN_PASSWORD: randomBytes(12).toString("hex"),
    },
  });
  return { code: result.status ?? 1, out: `${result.stdout}${result.stderr}` };
}

/**
 * Код сайта в дочернем процессе на этой базе. `body` — тело async-функции с модулями
 * rooms, dbRooms, amenities, quote, db; что она вернёт, приходит JSON'ом.
 */
function site<T>(dbPath: string, body: string): T {
  const code = `(async () => {
    const rooms = await import("@/lib/rooms");
    const dbRooms = await import("@/lib/db/rooms");
    const amenities = await import("@/lib/db/amenities");
    const quote = await import("@/lib/bookingQuote");
    const { db } = await import("@/lib/db");
    const result = await (async () => { ${body} })();
    process.stdout.write("\\n@@" + JSON.stringify(result ?? null));
  })().catch((e) => { console.error(e); process.exit(1); })`;
  const result = spawnSync(TSX, ["-e", code], { encoding: "utf-8", env: { ...process.env, DATABASE_PATH: dbPath } });
  if (result.status !== 0) throw new Error(`код сайта упал: ${result.stderr.slice(-800)}`);
  return JSON.parse(result.stdout.slice(result.stdout.lastIndexOf("@@") + 2)) as T;
}

const getRooms = (dbPath: string) => site<ResolvedRoom[]>(dbPath, "return rooms.getRooms();");

/** Запрос записи старой админки (lib/db/rooms.ts до этапа 5, saveRoomOverride) — слово в слово */
function oldAdminSave(dbPath: string, roomId: string, input: { pricePerNight: number | null; description: string | null; isActive: boolean }) {
  withDb(dbPath, (db) =>
    db
      .prepare(
        `INSERT INTO room_overrides (room_id, price_per_night, description, is_active)
         VALUES (@roomId, @pricePerNight, @description, @isActive)
         ON CONFLICT (room_id) DO UPDATE SET
           price_per_night = excluded.price_per_night,
           description = excluded.description,
           is_active = excluded.is_active,
           updated_at = datetime('now')`
      )
      .run({ roomId, ...input, isActive: input.isActive ? 1 : 0 })
  );
}

interface Override {
  pricePerNight: number | null;
  description: string | null;
  isActive: boolean;
}

function overridesOf(dbPath: string): Map<string, Override> {
  return withDb(dbPath, (db) => {
    const rows = db.prepare("SELECT * FROM room_overrides").all() as {
      room_id: string;
      price_per_night: number | null;
      description: string | null;
      is_active: number;
    }[];
    return new Map(
      rows.map((r) => [r.room_id, { pricePerNight: r.price_per_night, description: r.description, isActive: Boolean(r.is_active) }])
    );
  });
}

/** Чтение старого кода (lib/rooms.ts до этапа 5) — то, что покажет сайт после отката */
function legacyRooms(rooms: Room[], overrides: Map<string, Override>) {
  return rooms.map((room) => {
    const override = overrides.get(room.id);
    return {
      ...room,
      pricePerNight: override?.pricePerNight ?? room.pricePerNight,
      description: override?.description ?? room.description,
      isActive: override?.isActive ?? true,
    };
  });
}

/** Три поля админки в сравнимом виде */
const admin = (rooms: { id: string; pricePerNight: number; description: string; isActive: boolean }[]) =>
  rooms.map(({ id, pricePerNight, description, isActive }) => ({ id, pricePerNight, description, isActive }));

function handoff<T>(dbPath: string, key: string): T | undefined {
  return withDb(dbPath, (db) => {
    const row = db.prepare("SELECT value FROM legacy_handoff WHERE key = ?").get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : undefined;
  });
}

/**
 * Отпечаток данных. `shape` — таблицы и колонки, снятые раньше (shapeOf): тогда сравниваются только
 * они, а дописанные с тех пор пустые таблицы и колонки с умолчаниями проверяет additiveOnly
 */
function fingerprint(dbPath: string, except: string[] = [], shape?: Record<string, string[]>): string {
  return withDb(dbPath, (db) => {
    const tables = (
      shape
        ? Object.keys(shape)
        : (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name)
    ).filter((t) => !except.includes(t));
    const list = (t: string) => (shape ? shape[t]!.map((c) => `"${c}"`).join(", ") : "*");
    const data = tables.map((t) => [t, db.prepare(`SELECT ${list(t)} FROM "${t}" ORDER BY rowid`).raw().all()]);
    return createHash("sha1").update(JSON.stringify(data)).digest("hex");
  });
}

/** Таблицы и их колонки по порядку */
function shapeOf(dbPath: string): Record<string, string[]> {
  return withDb(dbPath, (db) =>
    Object.fromEntries(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => [
        t.name,
        (db.prepare(`PRAGMA table_info("${t.name}")`).all() as { name: string }[]).map((c) => c.name),
      ])
    )
  );
}

/**
 * Аддитивная схема публичной модели услуг (шаг C1): единственное, что открытие может дописать в
 * схему уже переключённой базы, — эти пустые таблицы и эти колонки services. Их умолчания и
 * одинаковость с новой базой проверяет npm run check:schema
 */
const ADDITIVE_TABLES = [
  "service_facts",
  "service_categories",
  // C7, M1: аренда резервной копии — пустая
  "media_lease",
  // C8, расширенная услуга: фото мест страницы, пункты, «Полезно знать», общие тексты сайта. Пусты, кроме
  // service_page_media — её наполняет перенос прежнего тизера SPA, если база его ещё не прошла
  "service_page_media",
  "service_features",
  "service_info_facts",
  "site_settings",
  // Контакты отеля: таблицу наполняет однократный перенос (lib/db/hotelContactsHandoff.ts), если
  // база его ещё не прошла; у прошедшей таблица уже есть и в новые не попадает
  "hotel_contacts",
  // Реквизиты организации (lib/db/legalDetailsHandoff.ts): строку и версию кладёт однократный перенос, если
  // база его ещё не прошла. documents — PDF-документы страницы «Гостям», пусты (их ведёт только владелец)
  "legal_details",
  "legal_details_version",
  "documents",
];
const ADDITIVE_COLUMNS: Record<string, string[]> = {
  services: [
    "public_visible",
    "representation",
    "category_key",
    "category_sort_order",
    "key_sort_order",
    "popup_enabled",
    "popup_description",
    "popup_action",
    // C8, расширенная услуга (порядок — как в lib/db/migrate.ts); у прежних услуг пусто или умолчание, черновые
    // тексты промо услуге прежнего тизера пишет перенос — она в services, а services тогда в handoffTables
    "slug",
    "expanded_sort_order",
    "expanded_published_at",
    "page_label",
    "page_title",
    "page_intro",
    "about_heading",
    "about_text",
    "features_heading",
    "info_heading",
    "page_cta",
    "promo_label",
    "promo_title",
    "promo_teaser",
  ],
  // C7, M1: жизненный цикл загрузок; M2: размеры, вес и тип мастера. Пустоту у прежних строк проверяют check:schema и check:media-lifecycle
  media: ["orphaned_at", "trashed_at", "width", "height", "bytes", "mime"],
  // C7: подпись фото категории на связи; у существующих связей пусто
  room_category_media: ["alt"],
  // Банковские реквизиты организации: дописываются к уже созданной legal_details (lib/db/migrate.ts), у существующей строки NULL
  legal_details: ["account", "bank_name", "bik", "corr_account"],
};

/**
 * Схема после открытия отличается от `before` только аддитивной схемой C1; новые таблицы пусты,
 * кроме тех, что наполняет однократный переход (`filledByHandoff`, шаг C2 — service_facts)
 */
function additiveOnly(dbPath: string, before: Record<string, string[]>, filledByHandoff: string[] = []): boolean {
  const after = shapeOf(dbPath);
  const newTables = Object.keys(after).filter((t) => !(t in before));
  if (!newTables.every((t) => ADDITIVE_TABLES.includes(t))) return false;
  const mustBeEmpty = newTables.filter((t) => !filledByHandoff.includes(t));
  if (mustBeEmpty.some((t) => withDb(dbPath, (db) => db.prepare(`SELECT 1 FROM "${t}" LIMIT 1`).get() !== undefined))) return false;
  return Object.entries(before).every(([t, cols]) => {
    const now = after[t];
    if (!now || !isDeepStrictEqual(now.slice(0, cols.length), cols)) return false;
    return now.slice(cols.length).every((c) => ADDITIVE_COLUMNS[t]?.includes(c));
  });
}

function exec(dbPath: string, sql: string): void {
  withDb(dbPath, (db) => db.exec(sql));
}

/**
 * Состояние «до этапа 5»: ни снимка, ни категорий (как на сервере до выкладки). И без переноса в
 * единую модель услуг (шаг C2): он идёт после этапа 9, его услуг в такой базе быть не может, а
 * переход этапа 9 без метки приводит витрину всех услуг к конфигу — и перенесённые услуги
 * разошлись бы с картой (перенос тогда отказывает, а не возвращает метку)
 */
function unswitch(dbPath: string, keepCategories = false): void {
  exec(dbPath, `DELETE FROM legacy_handoff;${keepCategories ? "" : " DELETE FROM room_categories;"}`);
  // База до шага C1 переноса не знает — снимать нечего
  const hasModel = withDb(dbPath, (x) => x.prepare("SELECT 1 FROM sqlite_master WHERE name = 'service_facts'").get() !== undefined);
  if (hasModel) {
    exec(
      dbPath,
      `DELETE FROM service_facts; DELETE FROM services WHERE id LIKE 'svc_amenity_%';
       UPDATE services SET public_visible = 0, representation = NULL, key_sort_order = NULL, category_key = NULL, category_sort_order = NULL;`
    );
  }
}

const ids = (rooms: { id: string }[]) => rooms.map((r) => r.id).join(",");

// ── сценарии ──────────────────────────────────────────────────────────────────

function checkFresh(): string {
  console.log("\n1. Новая база:");
  const fresh = path.join(WORK_DIR, "fresh", "hotel.db");
  const run = init(fresh);
  check("первый запуск без ошибок", run.code === 0, run.out.slice(-400));
  const rooms = getRooms(fresh);
  check("категории конфига в его порядке", ids(rooms) === ids(CONFIG), ids(rooms));
  check(
    "ядро = конфиг: цена, описание, число номеров, вместимость, в продаже",
    isDeepStrictEqual(
      rooms.map((r) => [r.id, r.pricePerNight, r.description, r.unitsCount, r.capacity, r.isActive, r.hasPhotos]),
      CONFIG.map((r) => [r.id, r.pricePerNight, r.description, r.unitsCount, r.capacity, true, true])
    )
  );
  check(
    "исходные значения = конфиг на момент первого запуска",
    isDeepStrictEqual(
      handoff(fresh, "room_baseline"),
      Object.fromEntries([...CONFIG].sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => [r.id, { pricePerNight: r.pricePerNight, description: r.description }]))
    )
  );
  check("снимок старой таблицы пуст (правок не было)", isDeepStrictEqual(handoff(fresh, "room_overrides"), {}));
  const before = fingerprint(fresh);
  init(fresh);
  check("повторный запуск ничего не меняет", fingerprint(fresh) === before);

  // Разом, как воркеры `next build` на новой базе
  const togetherDb = path.join(WORK_DIR, "together", "hotel.db");
  const together = spawnSync("bash", ["-c", `for i in 1 2 3 4 5 6 7 8; do "${TSX}" scripts/ensure-admin.ts & done; wait`], {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_PATH: togetherDb, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" },
  });
  const rows = fs.existsSync(togetherDb)
    ? withDb(togetherDb, (db) => (db.prepare("SELECT COUNT(*) AS n FROM room_categories").get() as { n: number }).n)
    : -1;
  check(
    "восемь запусков разом: без ошибок, категорий столько же, сколько в конфиге",
    together.status === 0 && !/Error/.test(together.stderr) && rows === CONFIG.length,
    `код ${together.status}, категорий ${rows}; ${together.stderr.slice(-300)}`
  );
  return fresh;
}

function checkLegacyDatabase(fresh: string): string {
  console.log("\n2. База до переключения с правками администратора:");
  const db = copy(fresh, "pre-switch");
  unswitch(db);
  const [a, b] = [CONFIG[0]!, CONFIG[1] ?? CONFIG[0]!];
  oldAdminSave(db, a.id, { pricePerNight: a.pricePerNight + 777, description: "Описание старой админки", isActive: true });
  oldAdminSave(db, b.id, { pricePerNight: null, description: null, isActive: false });
  oldAdminSave(db, "ghost", { pricePerNight: 1, description: "нет в конфиге", isActive: true });
  const expected = admin(legacyRooms(CONFIG, overridesOf(db)));
  init(db);
  const rooms = getRooms(db);
  check("сайт показывает то же, что старый код (цена, описание, продажа)", isDeepStrictEqual(admin(rooms), expected), JSON.stringify(admin(rooms)));
  check("правка для категории вне конфига не создаёт категорию", !rooms.some((r) => r.id === "ghost"));
  check("исходные значения — из конфига, не из правок", handoff<Record<string, { pricePerNight: number }>>(db, "room_baseline")?.[a.id]?.pricePerNight === a.pricePerNight);

  // Строки категорий от этапа 4 в обратном порядке и с устаревшими значениями: переключение
  // их перезаписывает, порядок берётся не из порядка строк
  const stale = copy(fresh, "pre-switch-stale");
  unswitch(stale);
  withDb(stale, (x) => {
    const insert = x.prepare(
      `INSERT INTO room_categories (id, slug, status, is_active, name, capacity, area, layout_detail, price_per_night, units_count)
       VALUES (?, ?, 'published', 1, 'устарело', 1, 1, 'устарело', 1, 1)`
    );
    for (const room of [...CONFIG].reverse()) insert.run(room.id, room.id);
  });
  init(stale);
  const fixed = getRooms(stale);
  check("устаревшие строки перезаписаны финальным переносом", isDeepStrictEqual(admin(fixed), admin(legacyRooms(CONFIG, new Map()))) && fixed.every((r) => r.name !== "устарело"));
  check("порядок — порядок конфига, а не порядок строк в базе", ids(fixed) === ids(CONFIG), ids(fixed));

  if (fs.existsSync(SOURCE)) {
    const working = copy(SOURCE, "working");
    const unswitched = withDb(working, (x) => x.prepare("SELECT 1 FROM sqlite_master WHERE name = 'legacy_handoff'").get() === undefined);
    if (!unswitched) unswitch(working, true);
    const want = admin(legacyRooms(CONFIG, overridesOf(working)));
    const up = init(working);
    // Категорий, созданных в админке (этап 6), старый код не знал — сверяются категории конфига
    const shown = getRooms(working).filter((r) => CONFIG.some((c) => c.id === r.id));
    check(`рабочая база (${path.basename(SOURCE)}): поднимается и показывает то же, что старый код`, up.code === 0 && isDeepStrictEqual(admin(shown), want), up.out.slice(-300));
  }
  return db;
}

function checkWindow(switched: string): void {
  console.log("\n3. Окно «сборка → перезапуск» (правки старого кода после переключения):");
  const db = copy(switched, "window");
  const [a, b] = [CONFIG[0]!, CONFIG[1] ?? CONFIG[0]!];
  const was = getRooms(db);
  const wasB = was.find((r) => r.id === b.id)!;
  const before = fingerprint(db);
  init(db);
  check("без правок старого кода открытие базы ничего не пишет", fingerprint(db) === before);

  // Старый релиз ещё работает: администратор меняет только цену (форма шлёт все три поля)
  const old = overridesOf(db).get(a.id);
  oldAdminSave(db, a.id, { pricePerNight: 15555, description: old?.description ?? null, isActive: old?.isActive ?? true });
  // и снимает другую категорию с продажи
  oldAdminSave(db, b.id, { pricePerNight: null, description: null, isActive: false });
  const legacyView = admin(legacyRooms(CONFIG, overridesOf(db)));
  init(db); // новый процесс после перезапуска
  const now = getRooms(db);
  check("новый процесс перенёс правку цены", now.find((r) => r.id === a.id)?.pricePerNight === 15555);
  check(
    "описание той категории не тронуто",
    now.find((r) => r.id === a.id)?.description === was.find((r) => r.id === a.id)?.description
  );
  check(
    "снятие с продажи перенесено, цена и описание второй категории — исходные, как показывал старый код",
    isDeepStrictEqual(admin(now), legacyView) && now.find((r) => r.id === b.id)?.pricePerNight === wasB.pricePerNight
  );
  check("снимок совпадает с room_overrides", isDeepStrictEqual(handoff(db, "room_overrides"), Object.fromEntries(overridesOf(db))));
  const after = fingerprint(db);
  init(db);
  check("повторное открытие ничего не переносит заново", fingerprint(db) === after);
}

function checkAdminWriteAndRollback(switched: string): void {
  console.log("\n4. Правка админки, откат и обратная выкладка:");
  const db = copy(switched, "admin");
  const a = CONFIG[0]!;
  const result = site<{ saved: boolean; room: ResolvedRoom; active: string[] }>(
    db,
    `const saved = dbRooms.saveRoomCore(${JSON.stringify(a.id)}, { pricePerNight: 12345, description: "Новое описание", isActive: true });
     return { saved, room: rooms.getRoomById(${JSON.stringify(a.id)}), active: rooms.getActiveRooms().map((r) => r.id) };`
  );
  check("правка сразу видна сайту", result.saved && result.room.pricePerNight === 12345 && result.room.description === "Новое описание");
  const stored = withDb(db, (x) => x.prepare("SELECT price_per_night AS p, description AS d FROM room_categories WHERE id = ?").get(a.id)) as
    | { p: number; d: string }
    | undefined;
  check("записана в room_categories", stored?.p === 12345 && stored.d === "Новое описание", JSON.stringify(stored));
  const mirror = overridesOf(db).get(a.id);
  check("зеркало в room_overrides — конкретные значения", isDeepStrictEqual(mirror, { pricePerNight: 12345, description: "Новое описание", isActive: true }), JSON.stringify(mirror));
  check("снимок обновлён той же записью", isDeepStrictEqual(handoff<Record<string, unknown>>(db, "room_overrides")?.[a.id], mirror));
  const before = fingerprint(db);
  init(db);
  check("открытие базы не принимает свою запись за правку старого кода", fingerprint(db) === before);

  // Снять с продажи и вернуть исходные в новой админке
  site(db, `dbRooms.saveRoomCore(${JSON.stringify(a.id)}, { pricePerNight: null, description: null, isActive: false });`);
  const newView = admin(getRooms(db));
  // Откат: старый код читает room_overrides и конфиг
  check("откат: старый код показывает то же, что новый (цена, описание, продажа)", isDeepStrictEqual(admin(legacyRooms(CONFIG, overridesOf(db))), newView));

  // Во время отката старая админка возвращает категорию в продажу с новой ценой
  oldAdminSave(db, a.id, { pricePerNight: 9999, description: null, isActive: true });
  const legacyView = admin(legacyRooms(CONFIG, overridesOf(db)));
  init(db); // обратная выкладка
  check("обратная выкладка переносит правку старой админки", isDeepStrictEqual(admin(getRooms(db)), legacyView), JSON.stringify(admin(getRooms(db))));
  const missing = site<{ status: number }>(db, `
    return { status: dbRooms.saveRoomCore("no-such-room", { pricePerNight: 1, description: "", isActive: true }) ? 200 : 404 };`);
  check("правка несуществующей категории отклоняется и ничего не пишет", missing.status === 404 && !overridesOf(db).has("no-such-room"));
}

function checkBaseline(fresh: string): void {
  console.log("\n5. Исходные значения не зависят от будущего конфига:");
  // Переключение при конфиге X (цена и название другие), затем на сайте — текущий конфиг Y
  const db = copy(fresh, "baseline");
  unswitch(db);
  const x: Room[] = structuredClone(CONFIG).map((room) => ({ ...room, pricePerNight: room.pricePerNight + 111, description: `${room.description} (X)`, name: `${room.name} X`, capacity: room.capacity + 1 }));
  withDb(db, (conn) => handoffRoomCategories(conn, x));
  const a = x[0]!;
  const y = CONFIG[0]!;
  site(db, `dbRooms.saveRoomCore(${JSON.stringify(a.id)}, { pricePerNight: 1, description: "временно", isActive: true });`);
  const reverted = site<ResolvedRoom>(db, `
    dbRooms.saveRoomCore(${JSON.stringify(a.id)}, { pricePerNight: null, description: null, isActive: true });
    return rooms.getRoomById(${JSON.stringify(a.id)});`);
  check("возврат к исходным (null в saveRoomCore) даёт X, а не текущий конфиг Y", reverted.pricePerNight === a.pricePerNight && reverted.description === a.description, `${reverted.pricePerNight} при X=${a.pricePerNight}, Y=${y.pricePerNight}`);
  check("и зеркалит X конкретным значением", overridesOf(db).get(a.id)?.pricePerNight === a.pricePerNight);
  oldAdminSave(db, a.id, { pricePerNight: null, description: null, isActive: true }); // откат, старая админка: NULL
  init(db);
  const forward = getRooms(db).find((r) => r.id === a.id)!;
  check("обратная выкладка: NULL старого кода → X из исходных значений", forward.pricePerNight === a.pricePerNight && forward.description === a.description, String(forward.pricePerNight));
  check("исходные значения после всех шагов не изменились", handoff<Record<string, { pricePerNight: number }>>(db, "room_baseline")?.[a.id]?.pricePerNight === a.pricePerNight);

  console.log("\n6. Старые источники больше не источник:");
  check("название и вместимость — из базы, не из конфига", forward.name === a.name && forward.capacity === a.capacity, `${forward.name}, ${forward.capacity}`);
  const hidden = site<{ same: boolean; error: string }>(db, `
    const before = JSON.stringify(rooms.getRooms());
    db.exec("UPDATE room_overrides SET price_per_night = 1, is_active = 0");
    const afterEdit = JSON.stringify(rooms.getRooms());
    db.exec("ALTER TABLE room_overrides RENAME TO room_overrides_hidden");
    let error = "";
    let afterHide = "";
    try { afterHide = JSON.stringify(rooms.getRooms()); } catch (e) { error = String(e); }
    db.exec("ALTER TABLE room_overrides_hidden RENAME TO room_overrides");
    return { same: before === afterEdit && before === afterHide, error };`);
  check("сайт не читает room_overrides: правка и даже отсутствие таблицы не меняют ответ", hidden.same && hidden.error === "", hidden.error);

  console.log("\n7. Непереключённые части — из конфига, удобства и «Главное в номере» — из базы:");
  const shown = getRooms(db);
  check(
    "фото и галерея = конфиг по id; удобства и «Главное в номере» из базы = конфиг (демо-данные)",
    shown.every((r) => {
      const c = CONFIG.find((x) => x.id === r.id)!;
      return isDeepStrictEqual([r.photo, r.gallery, r.amenityCategories, r.feature], [c.photo, c.gallery, c.amenityCategories, c.feature]);
    })
  );
}

function checkInactiveAndSlug(switched: string): void {
  console.log("\n8. Снятая с продажи категория:");
  const db = copy(switched, "inactive");
  const a = CONFIG[CONFIG.length - 1]!;
  const view = site<{ active: string[]; all: string[]; byId: boolean; bySlug: boolean; quote: unknown }>(db, `
    const room = rooms.getRoomById(${JSON.stringify(a.id)});
    dbRooms.saveRoomCore(room.id, { pricePerNight: room.pricePerNight, description: room.description, isActive: false });
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const checkIn = shiftDays(hotelToday(), 400);
    const q = quote.quoteStay({ roomId: room.id, checkIn, checkOut: shiftDays(checkIn, 1), guests: 1, upsellIds: [] }, { notBefore: hotelToday() });
    return { active: rooms.getActiveRooms().map((r) => r.id), all: rooms.getRooms().map((r) => r.id),
      byId: Boolean(rooms.getRoomById(room.id)), bySlug: Boolean(rooms.getActiveRoomBySlug(room.slug)), quote: q };`);
  check("нет среди продающихся, есть в общем списке (админка, шахматка)", !view.active.includes(a.id) && view.all.includes(a.id));
  check("по id находится, по адресу — нет (страница «не найдено»)", view.byId && !view.bySlug);
  check("quoteStay отказывает room_inactive", JSON.stringify(view.quote).includes("room_inactive"), JSON.stringify(view.quote));

  console.log("\n9. Адрес по slug, бронь по id:");
  const slugDb = copy(switched, "slug");
  exec(slugDb, `UPDATE room_categories SET slug = 'adres-proverki' WHERE id = ${JSON.stringify(a.id).replace(/"/g, "'")}`);
  const slug = site<{ bySlug: string | null; byOldSlug: boolean; byId: string | null }>(slugDb, `
    return { bySlug: rooms.getActiveRoomBySlug("adres-proverki")?.id ?? null, byOldSlug: Boolean(rooms.getActiveRoomBySlug(${JSON.stringify(a.id)})),
      byId: rooms.getRoomById(${JSON.stringify(a.id)})?.slug ?? null };`);
  check("страница находится по новому slug и не находится по id", slug.bySlug === a.id && !slug.byOldSlug);
  check("внутренний поиск по id не зависит от slug", slug.byId === "adres-proverki");
}

function checkRefusalAndBootstrap(fresh: string, switched: string): void {
  console.log("\n10. Отказ переключения и перенос этапа 4:");
  for (const [name, rooms] of [
    ["категория дважды в конфиге", [...CONFIG, CONFIG[0]!]],
    ["вместимость 0", [{ ...CONFIG[0]!, capacity: 0 }, ...CONFIG.slice(1)]],
  ] as [string, Room[]][]) {
    const db = copy(fresh, "refusal");
    unswitch(db);
    oldAdminSave(db, CONFIG[0]!.id, { pricePerNight: 5, description: null, isActive: true });
    const before = fingerprint(db);
    let error = "";
    try {
      withDb(db, (conn) => handoffRoomCategories(conn, rooms));
    } catch (e) {
      error = String(e);
    }
    check(`${name}: отказ, в базе ничего не изменилось`, error !== "" && fingerprint(db) === before, error || "прошло без отказа");
  }

  const db = copy(switched, "bootstrap");
  site(db, `dbRooms.saveRoomCore(${JSON.stringify(CONFIG[0]!.id)}, { pricePerNight: 4242, description: "после переключения", isActive: true });`);
  // Все колонки, включая feature_*: часть room_feature удалена на этапе 8, блок ведёт админка
  const core = () => withDb(db, (x) => x.prepare("SELECT * FROM room_categories ORDER BY id").all());
  const before = core();
  const amenityTables = () => withDb(db, (x) => JSON.stringify([
    x.prepare("SELECT * FROM amenities ORDER BY id").all(),
    x.prepare("SELECT * FROM room_category_amenities ORDER BY category_id, amenity_id").all(),
  ]));
  const amenitiesBefore = amenityTables();
  const run = spawnSync(TSX, ["scripts/content-bootstrap.ts", `--db=${db}`, "--apply"], { encoding: "utf-8" });
  check("полный перенос этапа 4 проходит", run.status === 0, `${run.stdout}${run.stderr}`.slice(-400));
  check("и не трогает ядро категорий и «Главное в номере» (цена из админки на месте)", isDeepStrictEqual(core(), before));
  check("и каталог удобств с выбором категорий (часть room_amenities удалена на этапе 7)", amenityTables() === amenitiesBefore);
  const rooms = spawnSync(TSX, ["scripts/content-bootstrap.ts", `--db=${db}`, "--part=rooms", "--apply"], { encoding: "utf-8" });
  check("части rooms нет — отказ", rooms.status === 2 && `${rooms.stdout}${rooms.stderr}`.includes("неизвестные части: rooms"));
}

// ── этап 6: управление категориями в админке ─────────────────────────────────

/** Запись в bookings для проверок: дни от «сегодня» отеля; pending — с живым или истёкшим сроком */
interface Fixture {
  room: string;
  from: number;
  to: number;
  status: string;
  guests?: number;
  hold?: "live" | "expired";
}

function addBookings(dbPath: string, fixtures: Fixture[]): number[] {
  return site<number[]>(dbPath, `
    const { hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
    const today = hotelToday();
    const insert = db.prepare(\`INSERT INTO bookings (room_id, check_in, check_out, guests, guest_name, contact, total_price, status, hold_until)
      VALUES (@room, @checkIn, @checkOut, @guests, 'Проверка этапа 6', '+79990000000', 1000, @status, @hold)\`);
    return ${JSON.stringify(fixtures)}.map((f) => Number(insert.run({
      room: f.room, checkIn: shiftDays(today, f.from), checkOut: shiftDays(today, f.to), guests: f.guests ?? 2, status: f.status,
      hold: f.hold === undefined ? null : toSqliteTimestamp(new Date(Date.now() + (f.hold === "live" ? 1 : -1) * 3600000)),
    }).lastInsertRowid));`);
}

type Update = { ok: boolean; error?: string; fields?: string[]; needed?: number; night?: string; records?: { id: number }[] };

const call = <T>(dbPath: string, expr: string) => site<T>(dbPath, `return ${expr};`);
const update = (dbPath: string, id: string, patch: object) =>
  call<Update>(dbPath, `dbRooms.updateRoomCategory(${JSON.stringify(id)}, ${JSON.stringify(patch)})`);
const adminRow = (dbPath: string, id: string) =>
  call<{ status: string; isActive: boolean; publishedAt: string | null; sortOrder: number; fields: Record<string, unknown> } | null>(
    dbPath,
    `dbRooms.getRoomCategoryForAdmin(${JSON.stringify(id)}) ?? null`
  );

/** Полный набор обязательных полей для публикации */
// Площадь и кровать с задачи 11 не поля категории, а характеристики карточки — для публикации не нужны
const READY = { pricePerNight: 9500, capacity: 4, unitsCount: 5 };

function checkStage6(fresh: string, switched: string): void {
  console.log("\n11. Черновик:");
  const db = copy(switched, "stage6");
  const before = getRooms(db);
  const created = call<{ id: string }>(db, `dbRooms.createRoomCategoryDraft("Семейный люкс")`);
  const id = created.id;
  const row = adminRow(db, id);
  check("создаётся по одному названию: черновик, не в продаже, в конце списка", /^room_[0-9a-f]{8}$/.test(id) && row?.status === "draft" && row.isActive === false && row.sortOrder === before.length, JSON.stringify(row));
  check("адрес из названия транслитерацией", row?.fields.slug === "semeynyy-lyuks", String(row?.fields.slug));
  check("частичное сохранение", update(db, id, { capacity: 4, description: "Для семьи" }).ok && adminRow(db, id)?.fields.capacity === 4 && adminRow(db, id)?.fields.pricePerNight === null);
  const invisible = site<{ all: boolean; active: boolean; byId: boolean; bySlug: boolean; quote: unknown }>(db, `
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const checkIn = shiftDays(hotelToday(), 30);
    return { all: rooms.getRooms().some((r) => r.id === ${JSON.stringify(id)}), active: rooms.getActiveRooms().some((r) => r.id === ${JSON.stringify(id)}),
      byId: Boolean(rooms.getRoomById(${JSON.stringify(id)})), bySlug: Boolean(rooms.getActiveRoomBySlug("semeynyy-lyuks")),
      quote: quote.quoteStay({ roomId: ${JSON.stringify(id)}, checkIn, checkOut: shiftDays(checkIn, 2), guests: 1, upsellIds: [] }) };`);
  check(
    "черновик не виден: ни сайту, ни админке броней, ни шахматке, ни по адресу; бронирование — unknown_room",
    !invisible.all && !invisible.active && !invisible.byId && !invisible.bySlug && JSON.stringify(invisible.quote).includes("unknown_room"),
    JSON.stringify(invisible)
  );
  const second = call<{ id: string }>(db, `dbRooms.createRoomCategoryDraft("Семейный люкс")`).id;
  check("одинаковое название — адрес с суффиксом", adminRow(db, second)?.fields.slug === "semeynyy-lyuks-2");
  check("занятый адрес вручную — отказ", update(db, second, { slug: "semeynyy-lyuks" }).error === "slug_taken");
  update(db, second, { name: "Студия у парка" });
  check("адрес по названию следует за переименованием черновика", adminRow(db, second)?.fields.slug === "studiya-u-parka", String(adminRow(db, second)?.fields.slug));
  update(db, second, { slug: "park-studio" });
  update(db, second, { name: "Студия у сквера" });
  check("исправленный вручную адрес переименование не меняет", adminRow(db, second)?.fields.slug === "park-studio");
  update(db, second, { slug: "" });
  check("пустой адрес — снова по названию", adminRow(db, second)?.fields.slug === "studiya-u-skvera");

  console.log("\n12. Публикация и продажа:");
  const refused = call<{ ok: boolean; error?: string; fields?: string[] }>(db, `dbRooms.publishRoomCategory(${JSON.stringify(id)})`);
  check(
    "неготовый черновик не публикуется, ответ называет поля",
    refused.error === "required_missing" && isDeepStrictEqual(refused.fields, ["pricePerNight", "unitsCount"]),
    JSON.stringify(refused)
  );
  check("и остаётся черновиком", adminRow(db, id)?.status === "draft");
  update(db, id, READY);
  // Заполненный, но не опубликованный черновик тоже не виден: скрывает статус, а не пустые поля
  const filled = site<{ all: boolean; bySlug: boolean; quote: unknown }>(db, `
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const checkIn = shiftDays(hotelToday(), 30);
    return { all: rooms.getRooms().some((r) => r.id === ${JSON.stringify(id)}), bySlug: Boolean(rooms.getActiveRoomBySlug("semeynyy-lyuks")),
      quote: quote.quoteStay({ roomId: ${JSON.stringify(id)}, checkIn, checkOut: shiftDays(checkIn, 2), guests: 1, upsellIds: [] }) };`);
  check(
    "заполненный черновик до публикации тоже не виден и не бронируется",
    !filled.all && !filled.bySlug && JSON.stringify(filled.quote).includes("unknown_room"),
    JSON.stringify(filled)
  );
  const published = call<{ ok: boolean }>(db, `dbRooms.publishRoomCategory(${JSON.stringify(id)})`);
  const pub = adminRow(db, id);
  check("готовый черновик публикуется и сразу в продаже", published.ok && pub?.status === "published" && pub.isActive && pub.publishedAt !== null, JSON.stringify(pub));
  check("повторная публикация — отказ", call<{ error?: string }>(db, `dbRooms.publishRoomCategory(${JSON.stringify(id)})`).error === "already_published");
  const shown = site<{ room: ResolvedRoom | null; bySlug: boolean; quote: { ok: boolean; totalPrice?: number }; expected: number; order: string[] }>(db, `
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const { calculateTotal } = await import("@/lib/pricing");
    const checkIn = shiftDays(hotelToday(), 30);
    const room = rooms.getActiveRooms().find((r) => r.id === ${JSON.stringify(id)}) ?? null;
    return { room, bySlug: rooms.getActiveRoomBySlug("semeynyy-lyuks")?.id === ${JSON.stringify(id)},
      quote: quote.quoteStay({ roomId: ${JSON.stringify(id)}, checkIn, checkOut: shiftDays(checkIn, 3), guests: 4, upsellIds: [] }, { notBefore: hotelToday() }),
      expected: calculateTotal({ pricePerNight: ${READY.pricePerNight}, nights: 3, guests: 4, services: [] }),
      order: rooms.getRooms().map((r) => r.id) };`);
  const r = shown.room;
  check("на сайте и по адресу", r !== null && shown.bySlug);
  check(
    "без записи в конфиге: заглушка фото, без галереи, удобств и «Главного в номере»",
    r !== null && r.hasPhotos === false && r.photo === "/images/rooms/placeholder.svg" && r.gallery.length === 0 && r.amenityCategories.length === 0 && r.feature === undefined,
    JSON.stringify(r && { photo: r.photo, gallery: r.gallery, feature: r.feature })
  );
  check("файл заглушки на месте", fs.existsSync(path.join("public", "images", "rooms", "placeholder.svg")));
  check("бронирование и цена — как у любой категории", shown.quote.ok && shown.quote.totalPrice === shown.expected, JSON.stringify(shown.quote));
  check("в общем порядке — последней, старые категории на своих местах", isDeepStrictEqual(shown.order, [...ids(before).split(","), id]), shown.order.join(","));
  check("после публикации адрес не меняется", update(db, id, { slug: "drugoy" }).error === "slug_locked" && adminRow(db, id)?.fields.slug === "semeynyy-lyuks");
  update(db, id, { name: "Семейный номер" });
  check("переименование опубликованной не меняет адрес", adminRow(db, id)?.fields.slug === "semeynyy-lyuks" && adminRow(db, id)?.fields.name === "Семейный номер");
  const cleared = update(db, id, { capacity: null });
  check("обязательное поле опубликованной не очищается", cleared.error === "required_missing" && isDeepStrictEqual(cleared.fields, ["capacity"]) && adminRow(db, id)?.fields.capacity === READY.capacity);
  update(db, id, { pricePerNight: 9900 });
  const mirrored = overridesOf(db).get(id);
  check("цена — с зеркалом и снимком для отката", mirrored?.pricePerNight === 9900 && isDeepStrictEqual(handoff<Record<string, unknown>>(db, "room_overrides")?.[id], mirrored), JSON.stringify(mirrored));
  const sale = site<{ off: string; offActive: boolean; offQuote: string; on: string; onActive: boolean; draft: string }>(db, `
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const checkIn = shiftDays(hotelToday(), 30);
    const off = dbRooms.setRoomCategorySale(${JSON.stringify(id)}, false);
    const offActive = rooms.getActiveRooms().some((r) => r.id === ${JSON.stringify(id)});
    const q = quote.quoteStay({ roomId: ${JSON.stringify(id)}, checkIn, checkOut: shiftDays(checkIn, 1), guests: 1, upsellIds: [] });
    const on = dbRooms.setRoomCategorySale(${JSON.stringify(id)}, true);
    return { off, offActive, offQuote: q.ok ? "ok" : q.error, on, onActive: rooms.getActiveRooms().some((r) => r.id === ${JSON.stringify(id)}),
      draft: dbRooms.setRoomCategorySale(${JSON.stringify(second)}, true) };`);
  check("снять с продажи — нет на сайте, заявки не принимаются; вернуть — снова в продаже", sale.off === "ok" && !sale.offActive && sale.offQuote === "room_inactive" && sale.on === "ok" && sale.onActive, JSON.stringify(sale));
  check("черновик в продажу не включается", sale.draft === "draft");
  check("зеркало продажи", overridesOf(db).get(id)?.isActive === true);
  const opened = fingerprint(db);
  init(db);
  check("открытие базы не принимает записи редактора за правку старого кода", fingerprint(db) === opened);

  console.log("\n13. Количество номеров:");
  // Номеров 5. Пик +700 — четыре брони (горизонта нет); ближний пик +11 — две брони и живая заявка;
  // не держат: истёкшая заявка, отменённая, пять прошедших броней
  const far = addBookings(db, [0, 1, 2, 3].map(() => ({ room: id, from: 700, to: 702, status: "confirmed" })));
  const near = addBookings(db, [
    { room: id, from: 10, to: 13, status: "confirmed", guests: 4 },
    { room: id, from: 10, to: 13, status: "confirmed" },
    { room: id, from: 11, to: 12, status: "pending", hold: "live" },
  ]);
  addBookings(db, [
    { room: id, from: 11, to: 12, status: "pending", hold: "expired" },
    { room: id, from: 11, to: 12, status: "cancelled", guests: 6 },
    ...[0, 1, 2, 3, 4].map(() => ({ room: id, from: -10, to: -5, status: "confirmed", guests: 6 })),
  ]);
  const below = update(db, id, { unitsCount: 3 });
  check(
    "меньше пика — отказ: бронь через 700 дней учитывается, ответ называет ночь и записи",
    below.error === "units_conflict" && below.needed === 4 && isDeepStrictEqual(below.records?.map((x) => x.id), far) && adminRow(db, id)?.fields.unitsCount === 5,
    JSON.stringify(below)
  );
  check("ровно по пику — можно (прошлые ночи не считаются)", update(db, id, { unitsCount: 4 }).ok && adminRow(db, id)?.fields.unitsCount === 4);
  exec(db, `DELETE FROM bookings WHERE id IN (${far.join(",")})`);
  check("истёкшая заявка и отменённая запись не держат номер", update(db, id, { unitsCount: 3 }).ok);
  const nearRefused = update(db, id, { unitsCount: 2 });
  check("ближний пик — три записи, отказ", nearRefused.error === "units_conflict" && nearRefused.needed === 3 && isDeepStrictEqual(nearRefused.records?.map((x) => x.id), near), JSON.stringify(nearRefused));
  check("увеличение — можно", update(db, id, { unitsCount: 12 }).ok && adminRow(db, id)?.fields.unitsCount === 12);
  const sameSite = site<{ free: number }>(db, `
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const r = quote.quoteStay({ roomId: ${JSON.stringify(id)}, checkIn: shiftDays(hotelToday(), 11), checkOut: shiftDays(hotelToday(), 12), guests: 1, upsellIds: [] });
    return { free: r.ok ? 1 : 0 };`);
  check("после увеличения ночь пика снова продаётся", sameSite.free === 1);

  console.log("\n14. Вместимость:");
  const capRefused = update(db, id, { capacity: 3 });
  check(
    "меньше гостей в записи «в работе» — отказ со списком (закрытые и прошедшие с 6 гостями не мешают)",
    capRefused.error === "capacity_conflict" && isDeepStrictEqual(capRefused.records?.map((x) => x.id), [near[0]]) && adminRow(db, id)?.fields.capacity === 4,
    JSON.stringify(capRefused)
  );
  check("не меньше гостей в записях — можно", update(db, id, { capacity: 6 }).ok && update(db, id, { capacity: 4 }).ok);

  console.log("\n15. Удаление:");
  const del = (target: string) => call<string>(db, `dbRooms.deleteRoomCategory(${JSON.stringify(target)})`);
  check("категория с записями не удаляется", del(id) === "has_history" && adminRow(db, id) !== null);
  const third = call<{ id: string }>(db, `dbRooms.createRoomCategoryDraft("Мансарда")`).id;
  addBookings(db, [{ room: third, from: 5, to: 6, status: "cancelled" }]);
  check("даже если запись одна и отменена", del(third) === "has_history");
  check("черновик без записей удаляется", del(second) === "ok" && adminRow(db, second) === null);
  const lone = call<{ id: string }>(db, `dbRooms.createRoomCategoryDraft("Одноразовая")`).id;
  update(db, lone, READY);
  call(db, `dbRooms.publishRoomCategory(${JSON.stringify(lone)})`);
  const freedSlug = adminRow(db, lone)?.fields.slug;
  check("опубликованная без записей удаляется", del(lone) === "ok" && adminRow(db, lone) === null && !getRooms(db).some((x) => x.id === lone));
  const again = call<{ id: string }>(db, `dbRooms.createRoomCategoryDraft("Одноразовая")`).id;
  check("её адрес освобождается", adminRow(db, again)?.fields.slug === freedSlug, String(adminRow(db, again)?.fields.slug));
  check("удаление несуществующей — not_found", del("room_nothere") === "not_found");
  // Категория из конфига без записей (новая база): удаляется, а зеркало ставит «не в продаже»
  const clean = copy(fresh, "stage6-delete-config");
  const victim = CONFIG[0]!.id;
  check("категория из конфига без записей удаляется", call<string>(clean, `dbRooms.deleteRoomCategory(${JSON.stringify(victim)})`) === "ok");
  check(
    "после отката на код до этапа 5 она видна снятой с продажи, не продаётся",
    legacyRooms(CONFIG, overridesOf(clean)).find((x) => x.id === victim)?.isActive === false && !getRooms(clean).some((x) => x.id === victim)
  );
  const afterDelete = fingerprint(clean);
  init(clean);
  check("открытие базы после удаления ничего не переносит и не возвращает категорию", fingerprint(clean) === afterDelete);

  console.log("\n16. Два порядка и «отель не меняется сам»:");
  const orderDb = copy(switched, "stage6-order");
  const recommended = () =>
    site<string[]>(orderDb, `const { recommendedOrder } = await import("@/lib/roomOrder");
      return recommendedOrder(rooms.getRooms()).map((r) => r.id);`);
  const recBefore = recommended();
  const adminBefore = ids(getRooms(orderDb)).split(",");
  const reversed = [...adminBefore].reverse();
  check("«Порядок в списке» сохраняется", call<string>(orderDb, `dbRooms.reorderRoomCategories("admin", ${JSON.stringify(reversed)})`) === "ok" && isDeepStrictEqual(ids(getRooms(orderDb)).split(","), reversed));
  check("и не меняет рекомендации", isDeepStrictEqual(recommended(), recBefore), recommended().join(","));
  const recNew = [...recBefore.slice(1), recBefore[0]!];
  check("«Приоритет в рекомендациях» сохраняется", call<string>(orderDb, `dbRooms.reorderRoomCategories("recommended", ${JSON.stringify(recNew)})`) === "ok" && isDeepStrictEqual(recommended(), recNew), recommended().join(","));
  check("и не меняет порядок в списке", isDeepStrictEqual(ids(getRooms(orderDb)).split(","), reversed));
  check(
    "устаревший состав (без одной, с повтором, с чужой) — отказ",
    call<string>(orderDb, `dbRooms.reorderRoomCategories("admin", ${JSON.stringify(reversed.slice(1))})`) === "stale" &&
      call<string>(orderDb, `dbRooms.reorderRoomCategories("admin", ${JSON.stringify([reversed[0], ...reversed.slice(0, -1)])})`) === "stale" &&
      call<string>(orderDb, `dbRooms.reorderRoomCategories("recommended", ${JSON.stringify([...recNew.slice(1), "room_nothere"])})`) === "stale"
  );
  const draftInOrder = call<{ id: string }>(orderDb, `dbRooms.createRoomCategoryDraft("Черновик в списке")`).id;
  check(
    "черновик — в «Порядке в списке», но не в рекомендациях",
    call<string>(orderDb, `dbRooms.reorderRoomCategories("admin", ${JSON.stringify([draftInOrder, ...reversed])})`) === "ok" &&
      call<string>(orderDb, `dbRooms.reorderRoomCategories("recommended", ${JSON.stringify([draftInOrder, ...recNew])})`) === "stale"
  );

  if (fs.existsSync(SOURCE)) {
    const working = copy(SOURCE, "stage6-working");
    const switchedSource = withDb(working, (x) => x.prepare("SELECT 1 FROM sqlite_master WHERE name = 'legacy_handoff'").get() !== undefined) &&
      handoff(working, "room_overrides") !== undefined;
    if (switchedSource) {
      // Однократные переходы удобств (этап 7), «Главного в номере» (этап 8) и витрины услуг (этап 9)
      // — единственное, что новый код может записать в рабочую базу, и только если она их ещё не
      // прошла; всё остальное не меняется. Переход блока пишет колонки feature_* и новые строки
      // media его фото; переход витрины — колонки витрины services, связи фото с подписью,
      // возможности отеля, «Ключевые услуги» и новые строки media (ядро услуг — нет, см. ниже)
      const showcaseSwitchedBefore = handoff(working, "service_showcase") !== undefined;
      // Задача 11, карточка номера: однократный переход характеристик (Площадь и Вместимость)
      const cardSpecsSwitchedBefore =
        handoff(working, "room_card_specs") !== undefined && handoff(working, "room_card_layout") !== undefined;
      // Перенос в единую модель услуг (шаг C2): дописывает услуги из возможностей отеля, их фото,
      // факты и публичные колонки services — состав сверяет npm run check:service-model
      const publicSwitchedBefore = handoff(working, "service_public_model") !== undefined;
      // Фото категорий (C7): однократный переход из конфига в связи галереи и новые строки media
      const photosSwitchedBefore = handoff(working, "room_photos") !== undefined;
      // Прежний тизер SPA (C8): однократный перенос в черновые тексты промо услуги, фото первого экрана
      // (service_page_media) и, если её не было, строку media
      const expandedSwitchedBefore = handoff(working, "service_expanded_legacy") !== undefined;
      // Контакты отеля: однократный перенос в hotel_contacts (lib/db/hotelContactsHandoff.ts)
      const contactsSwitchedBefore = handoff(working, "hotel_contacts") !== undefined;
      // Реквизиты организации: однократный перенос в legal_details (lib/db/legalDetailsHandoff.ts)
      const legalSwitchedBefore = handoff(working, "legal_details") !== undefined;
      const handoffTables = [
        "amenities", "room_category_amenities", "legacy_handoff", "room_categories", "media",
        ...(showcaseSwitchedBefore ? [] : ["services", "service_media", "hotel_amenities", "showcase_placements", "sqlite_sequence"]),
        ...(cardSpecsSwitchedBefore ? [] : ["room_category_specs"]),
        ...(publicSwitchedBefore ? [] : ["services", "service_media", "service_facts"]),
        ...(photosSwitchedBefore ? [] : ["room_category_media", "sqlite_sequence"]),
        ...(expandedSwitchedBefore ? [] : ["services", "service_page_media", "sqlite_sequence"]),
        ...(contactsSwitchedBefore ? [] : ["hotel_contacts"]),
        ...(legalSwitchedBefore ? [] : ["legal_details", "legal_details_version"]),
      ];
      // Ядро прежних услуг не меняет никто из переходов
      const serviceCore = () =>
        withDb(working, (x) =>
          JSON.stringify(
            x
              .prepare(
                "SELECT id, name, description, price, unit, photo, is_active, sort_order, created_at, updated_at FROM services WHERE id NOT LIKE 'svc_amenity_%' ORDER BY id"
              )
              .all()
          )
        );
      const serviceCoreBefore = serviceCore();
      const categories = (withFeature: boolean) =>
        withDb(working, (x) => {
          const cols = (x.prepare("PRAGMA table_info(room_categories)").all() as { name: string }[])
            .map((c) => c.name)
            .filter((c) => withFeature || !c.startsWith("feature_"));
          return JSON.stringify(x.prepare(`SELECT ${cols.join(", ")} FROM room_categories ORDER BY id`).all());
        });
      // Колонки media до C7: дописанные M1 сверяет additiveOnly
      const mediaRows = () => withDb(working, (x) => x.prepare("SELECT id, source, path, alt, focal, created_at FROM media ORDER BY id").all());
      const shapeBefore = shapeOf(working);
      const was = fingerprint(working, handoffTables, shapeBefore);
      const wasCategories = [categories(true), categories(false)];
      const mediaBefore = mediaRows();
      const amenitiesSwitchedBefore = handoff(working, "room_amenities") !== undefined;
      const featureSwitchedBefore = handoff(working, "room_feature") !== undefined;
      init(working);
      const rows = withDb(working, (x) => x.prepare("SELECT COUNT(*) AS n FROM room_categories").get() as { n: number }).n;
      // Переход блока может только дописать колонки feature_* и новые строки media; прошедшая его
      // база не меняется совсем
      const mediaAfter = mediaRows();
      const mediaKept = featureSwitchedBefore && showcaseSwitchedBefore && photosSwitchedBefore && expandedSwitchedBefore
        ? isDeepStrictEqual(mediaAfter, mediaBefore)
        : isDeepStrictEqual(mediaAfter.slice(0, mediaBefore.length), mediaBefore);
      const featureOnly = (featureSwitchedBefore ? categories(true) === wasCategories[0] : categories(false) === wasCategories[1]) && mediaKept;
      check(
        `рабочая база (${path.basename(SOURCE)}): открытие новым кодом не меняет ничего, кроме однократных переходов удобств, «Главного в номере», фото категорий, витрины услуг, характеристик карточки, тизера SPA, контактов и реквизитов и аддитивной схемы услуг (C1, C8)`,
        fingerprint(working, handoffTables, shapeBefore) === was && additiveOnly(working, shapeBefore, handoffTables) && rows > 0 && featureOnly && serviceCore() === serviceCoreBefore
      );
      const settled = fingerprint(working);
      init(working);
      check("повторное открытие рабочей базы ничего не пишет", fingerprint(working) === settled);
      // До этапа 7 сайт брал удобства из конфига по id — то же обязан показать каталог в базе
      // (после перехода состав — дело владельца, с конфигом не сверяется)
      const shownAfter = getRooms(working).filter((r) => CONFIG.some((c) => c.id === r.id));
      if (!amenitiesSwitchedBefore) check(
        "удобства категорий конфига на рабочей базе — те же, что показывал этап 6",
        shownAfter.every((r) => isDeepStrictEqual(r.amenityCategories, CONFIG.find((c) => c.id === r.id)!.amenityCategories)),
        JSON.stringify(shownAfter.map((r) => [r.id, r.amenityCategories.map((g) => g.items.length)]))
      );
      // До этапа 8 сайт брал «Главное в номере» из конфига по id — то же обязана показать база
      if (!featureSwitchedBefore) check(
        "«Главное в номере» категорий конфига на рабочей базе — то же, что показывал этап 7",
        shownAfter.every((r) => isDeepStrictEqual(r.feature, CONFIG.find((c) => c.id === r.id)!.feature)),
        JSON.stringify(shownAfter.map((r) => [r.id, r.feature?.heading]))
      );
    } else {
      console.log("  (рабочая база ещё не переключена — её обновление проверяет раздел 2)");
    }
  }
}

// ── этап 7: удобства номеров ─────────────────────────────────────────────────

/** Удобства категорий из конфига так, как их показывает страница номера */
const shownAmenities = (dbPath: string) =>
  getRooms(dbPath)
    .filter((r) => CONFIG.some((c) => c.id === r.id))
    .map((r) => [r.id, r.amenityCategories]);
const CONFIG_AMENITIES = CONFIG.map((r) => [r.id, r.amenityCategories]);
const CONFIG_NAMES = new Set(CONFIG.flatMap((r) => r.amenityCategories.flatMap((g) => g.items)));
const CONFIG_LINKS = CONFIG.reduce((n, r) => n + r.amenityCategories.reduce((m, g) => m + g.items.length, 0), 0);

function amenityRows(dbPath: string) {
  return withDb(dbPath, (x) => ({
    catalog: x.prepare("SELECT id, name, group_key AS groupKey, sort_order AS sortOrder FROM amenities ORDER BY id").all() as {
      id: number;
      name: string;
      groupKey: string;
      sortOrder: number;
    }[],
    links: x.prepare("SELECT category_id, amenity_id FROM room_category_amenities ORDER BY category_id, amenity_id").all(),
  }));
}

/** Позиции в каждой группе — 0…n-1 */
function positionsInGroups(dbPath: string): boolean {
  const { catalog } = amenityRows(dbPath);
  const groups = new Map<string, number[]>();
  for (const a of catalog) groups.set(a.groupKey, [...(groups.get(a.groupKey) ?? []), a.sortOrder]);
  return [...groups.values()].every((orders) => isDeepStrictEqual([...orders].sort((x, y) => x - y), orders.map((_, i) => i)));
}

/** База этапа 6 без перехода удобств — как на сервере: каталог пуст, метки нет */
function serverLike(from: string, label: string): string {
  const db = copy(from, label);
  exec(db, "DELETE FROM room_category_amenities; DELETE FROM amenities; DELETE FROM legacy_handoff WHERE key = 'room_amenities';");
  return db;
}

function checkAmenityHandoff(fresh: string, switched: string): string {
  console.log("\n17. Переход удобств на каталог в базе:");
  check(
    "новая база: страница номера показывает удобства конфига — группы, названия, порядок, иконки",
    isDeepStrictEqual(shownAmenities(fresh), CONFIG_AMENITIES)
  );
  check("новая база: метка перехода записана", handoff(fresh, "room_amenities") !== undefined);

  const server = serverLike(switched, "amenities-server");
  const run = init(server);
  const rows = amenityRows(server);
  check(
    "база этапа 6 с пустыми таблицами (как на сервере): каталог и выбор наполнены из конфига, страницы = конфиг",
    run.code === 0 && isDeepStrictEqual(shownAmenities(server), CONFIG_AMENITIES) && rows.catalog.length === CONFIG_NAMES.size && rows.links.length === CONFIG_LINKS,
    `${run.out.slice(-300)} удобств ${rows.catalog.length}, связей ${rows.links.length}`
  );
  check("позиции — внутри своей группы, 0…n-1", positionsInGroups(server));
  check("иконки у удобств не заводятся (иконка — у группы)", withDb(server, (x) => x.prepare("SELECT 1 FROM amenities WHERE icon IS NOT NULL").get()) === undefined);
  const settled = fingerprint(server);
  init(server);
  check("повторное открытие ничего не пишет", fingerprint(server) === settled);

  // Перенос этапа 4 оставил общий сквозной порядок и мог оставить удобство из старого конфига
  const boot = copy(switched, "amenities-bootstrapped");
  exec(
    boot,
    `DELETE FROM legacy_handoff WHERE key = 'room_amenities';
     UPDATE amenities SET sort_order = id + 1000;
     INSERT INTO amenities (name, group_key, sort_order) VALUES ('Устаревшее из старого конфига', 'tech', 5000);`
  );
  const idsBefore = amenityRows(boot).catalog.filter((a) => CONFIG_NAMES.has(a.name)).map((a) => [a.id, a.name]);
  const bootRun = init(boot);
  const bootRows = amenityRows(boot);
  check(
    "база после переноса этапа 4: те же id, страницы = конфиг",
    bootRun.code === 0 && isDeepStrictEqual(bootRows.catalog.map((a) => [a.id, a.name]), idsBefore) && isDeepStrictEqual(shownAmenities(boot), CONFIG_AMENITIES),
    bootRun.out.slice(-300)
  );
  check("лишнее удобство без связей удалено, позиции перенумерованы внутри групп", !bootRows.catalog.some((a) => !CONFIG_NAMES.has(a.name)) && positionsInGroups(boot));

  const together = serverLike(switched, "amenities-together");
  const parallel = spawnSync("bash", ["-c", `for i in 1 2 3 4 5 6 7 8; do "${TSX}" scripts/ensure-admin.ts & done; wait`], {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_PATH: together, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" },
  });
  const togetherRows = amenityRows(together);
  const switches = (parallel.stdout.match(/переключение на каталог удобств/g) ?? []).length;
  check(
    "восемь открытий разом: один переход, без дублей и ошибок",
    parallel.status === 0 && !/Error/.test(parallel.stderr) && switches === 1 &&
      togetherRows.catalog.length === CONFIG_NAMES.size && togetherRows.links.length === CONFIG_LINKS,
    `код ${parallel.status}, переходов ${switches}, удобств ${togetherRows.catalog.length}, связей ${togetherRows.links.length}; ${parallel.stderr.slice(-300)}`
  );

  const variants: [string, (rooms: Room[]) => void][] = [
    ["удобство в двух группах", (rooms) => rooms[1]!.amenityCategories.find((g) => g.icon === "tech")!.items.push(rooms[0]!.amenityCategories[0]!.items[0]!)],
    ["порядок удобств в категориях противоречит", (rooms) => rooms[0]!.amenityCategories.find((g) => g.icon === "tech")!.items.reverse()],
    ["название группы не совпадает с тем, что показывает сайт", (rooms) => (rooms[0]!.amenityCategories[0]!.title = "Уют")],
    ["группы в конфиге не в порядке сайта", (rooms) => rooms[0]!.amenityCategories.reverse()],
    [
      "два названия различаются только регистром и пробелами",
      (rooms) => {
        const group = rooms[1]!.amenityCategories[0]!;
        group.items.push(` ${rooms[0]!.amenityCategories[0]!.items[0]!.toLocaleUpperCase("ru-RU")} `);
      },
    ],
  ];
  for (const [name, mutate] of variants) {
    const db = serverLike(switched, "amenities-refusal");
    const rooms = structuredClone(CONFIG);
    mutate(rooms);
    const before = fingerprint(db);
    let error = "";
    try {
      withDb(db, (conn) => handoffRoomAmenities(conn, rooms));
    } catch (e) {
      error = String(e);
    }
    check(`${name}: отказ, в базе ни строки и ни метки`, error.includes("остановлено") && fingerprint(db) === before, error || "прошло без отказа");
  }

  const gone = serverLike(fresh, "amenities-deleted-category");
  exec(gone, `DELETE FROM room_categories WHERE id = '${CONFIG[0]!.id}'`);
  const goneRun = init(gone);
  check(
    "категория конфига удалена до перехода: переход проходит, у остальных — удобства конфига",
    goneRun.code === 0 && isDeepStrictEqual(shownAmenities(gone), CONFIG_AMENITIES.slice(1)),
    goneRun.out.slice(-300)
  );
  return server;
}

function checkAmenityMarker(server: string): void {
  console.log("\n18. Метка перехода защищает правки владельца:");
  const db = copy(server, "amenities-owner");
  const [a, b] = [CONFIG[0]!.id, (CONFIG[1] ?? CONFIG[0]!).id];
  const renamedId = site<number>(db, `
    const first = amenities.listAmenityCatalog().find((x) => x.categories.some((c) => c.id === ${JSON.stringify(b)}));
    amenities.updateAmenity(first.id, { name: "Своё название владельца" });
    dbRooms.updateRoomCategory(${JSON.stringify(a)}, { amenityIds: [] });
    return first.id;`);
  const edited = fingerprint(db);
  init(db);
  init(db);
  const shown = getRooms(db);
  check(
    "переименование и снятие всех удобств категории: открытие базы ничего не возвращает",
    fingerprint(db) === edited && shown.find((r) => r.id === a)!.amenityCategories.length === 0 &&
      shown.find((r) => r.id === b)!.amenityCategories.some((g) => g.items.includes("Своё название владельца")),
    `id ${renamedId}`
  );
  const otherConfig = structuredClone(CONFIG).map((room) => ({
    ...room,
    amenityCategories: [{ icon: "comfort" as const, title: "Комфорт", items: ["Из нового конфига"] }],
  }));
  withDb(db, (conn) => handoffRoomAmenities(conn, otherConfig));
  check("другой конфиг после перехода ни на что не влияет", fingerprint(db) === edited);

  site(db, `
    for (const c of dbRooms.listRoomCategoriesForAdmin()) dbRooms.updateRoomCategory(c.id, { amenityIds: [] });
    for (const x of amenities.listAmenityCatalog()) amenities.deleteAmenity(x.id);`);
  const empty = fingerprint(db);
  init(db);
  const left = amenityRows(db);
  check(
    "владелец удалил все удобства: после открытия базы каталог пуст, блока удобств нет ни у одной категории",
    fingerprint(db) === empty && left.catalog.length === 0 && left.links.length === 0 && getRooms(db).every((r) => r.amenityCategories.length === 0)
  );
}

type Groups = { icon: string; title: string; items: string[] }[];

function checkAmenityCatalog(server: string): void {
  console.log("\n19. Каталог удобств и выбор в категориях:");
  const db = copy(server, "amenities-catalog");
  const [a, b] = [CONFIG[0]!.id, (CONFIG[1] ?? CONFIG[0]!).id];
  const r = site<{
    created: { ok: boolean; amenity?: { id: number } };
    lastInComfort: boolean;
    assigned: boolean;
    both: (Groups | null)[];
    afterRename: (Groups | null)[];
    afterMove: (Groups | null)[];
    renameOnly: Groups | null;
    techOrder: string[];
    beforeReorder: (Groups | null)[];
    afterReorder: (Groups | null)[];
    stale: string[];
    ties: number;
  }>(db, `
    const groups = (id) => rooms.getRoomById(id)?.amenityCategories ?? null;
    const pick = (id) => dbRooms.getRoomCategoryForAdmin(id).amenityIds;
    const created = amenities.createAmenity({ name: "Сейф", group: "comfort" });
    const id = created.amenity.id;
    const lastInComfort = amenities.listAmenityCatalog().filter((x) => x.group === "comfort").at(-1).id === id;
    const assigned = dbRooms.updateRoomCategory(${JSON.stringify(a)}, { amenityIds: [...pick(${JSON.stringify(a)}), id] }).ok &&
      dbRooms.updateRoomCategory(${JSON.stringify(b)}, { amenityIds: [...pick(${JSON.stringify(b)}), id] }).ok;
    const both = [groups(${JSON.stringify(a)}), groups(${JSON.stringify(b)})];
    amenities.updateAmenity(id, { name: "Сейф для ноутбука" });
    const afterRename = [groups(${JSON.stringify(a)}), groups(${JSON.stringify(b)})];
    amenities.updateAmenity(id, { group: "tech" });
    const afterMove = [groups(${JSON.stringify(a)}), groups(${JSON.stringify(b)})];
    amenities.updateAmenity(id, { name: "Сейф" });
    const renameOnly = groups(${JSON.stringify(a)});
    const tech = amenities.listAmenityCatalog().filter((x) => x.group === "tech");
    const beforeReorder = [groups(${JSON.stringify(a)}), groups(${JSON.stringify(b)})];
    const reversed = tech.map((x) => x.id).reverse();
    amenities.reorderAmenityGroup("tech", reversed);
    const techOrder = amenities.listAmenityCatalog().filter((x) => x.group === "tech").map((x) => x.name);
    const afterReorder = [groups(${JSON.stringify(a)}), groups(${JSON.stringify(b)})];
    const stale = [
      amenities.reorderAmenityGroup("tech", reversed.slice(1)),
      amenities.reorderAmenityGroup("tech", [...reversed.slice(1), reversed[1]]),
      amenities.reorderAmenityGroup("tech", [...reversed.slice(1), 999999]),
      amenities.reorderAmenityGroup("comfort", reversed),
    ];
    const ties = db.prepare("SELECT COUNT(*) AS n FROM (SELECT group_key FROM amenities GROUP BY group_key HAVING COUNT(*) <> COUNT(DISTINCT sort_order))").get().n;
    return { created, lastInComfort, assigned, both, afterRename, afterMove, renameOnly, techOrder, beforeReorder, afterReorder, stale, ties };`);
  const items = (g: Groups | null, icon: string) => g?.find((x) => x.icon === icon)?.items ?? [];
  check("новое удобство — в конец своей группы", r.created.ok && r.lastInComfort);
  check(
    "одно удобство выбрано в двух категориях — видно в обеих, последним в группе",
    r.assigned && r.both.every((g) => items(g, "comfort").at(-1) === "Сейф"),
    JSON.stringify(r.both.map((g) => items(g, "comfort")))
  );
  check(
    "переименование видно во всех категориях",
    r.afterRename.every((g) => items(g, "comfort").includes("Сейф для ноутбука") && !items(g, "comfort").includes("Сейф"))
  );
  check(
    "смена группы — во всех категориях, в конец новой группы",
    r.afterMove.every((g) => items(g, "tech").at(-1) === "Сейф для ноутбука" && !items(g, "comfort").includes("Сейф для ноутбука"))
  );
  check("переименование без смены группы место не меняет", items(r.renameOnly, "tech").at(-1) === "Сейф");
  // С задачи 11 у выбора категории свой порядок (карточка номера): категория, сохранённая
  // редактором, держит его, и перестановка в каталоге меняет только каталог и категории без
  // своего порядка (это проверяет npm run check:room-card)
  check(
    "перестановка в каталоге меняет порядок каталога, но не порядок категорий, сохранённый редактором",
    isDeepStrictEqual(r.techOrder.at(0), "Сейф") &&
      r.afterReorder.every((g, i) => isDeepStrictEqual(items(g, "tech"), items(r.beforeReorder[i], "tech"))),
    JSON.stringify([r.techOrder, r.afterReorder.map((g) => items(g, "tech"))])
  );
  check("устаревший состав группы (без одного, с повтором, с чужим, из другой группы) — отказ", r.stale.every((x) => x === "stale"), r.stale.join(","));
  check("позиции в группе не повторяются", r.ties === 0);

  const d = site<{
    draft: string;
    saved: boolean;
    draftIds: number[];
    hidden: { inRooms: boolean; inGroups: boolean };
    blocked: { ok: boolean; error?: string; categories?: { id: string; status: string }[] };
    published: Groups | null;
    emptyGroups: Groups | null;
    offSale: { ids: number[]; bySlug: boolean };
    missing: { ok: boolean; error?: string };
    taglineKept: boolean;
    deletedLinks: number;
    unlinked: boolean;
    delUsed: { ok: boolean };
    delUnused: { ok: boolean };
    notFound: { ok: boolean; error?: string };
    orphans: number;
    fk: number;
    unknown: Groups | null;
  }>(db, `
    const READY = ${JSON.stringify(READY)};
    const groups = (id) => rooms.getRoomById(id)?.amenityCategories ?? null;
    const catalog = amenities.listAmenityCatalog();
    const bathroom = catalog.find((x) => x.group === "bathroom" && x.categories.length > 0).id;
    const service = catalog.find((x) => x.group === "service").id;
    const draft = dbRooms.createRoomCategoryDraft("Студия с удобствами").id;
    const saved = dbRooms.updateRoomCategory(draft, { amenityIds: [service, bathroom] }).ok;
    const draftIds = dbRooms.getRoomCategoryForAdmin(draft).amenityIds;
    const hidden = { inRooms: rooms.getRooms().some((x) => x.id === draft), inGroups: amenities.publishedCategoryAmenities().has(draft) };
    const blocked = amenities.deleteAmenity(bathroom);
    dbRooms.updateRoomCategory(draft, READY);
    dbRooms.publishRoomCategory(draft);
    const published = groups(draft);
    const empty = dbRooms.createRoomCategoryDraft("Номер без удобств").id;
    dbRooms.updateRoomCategory(empty, READY);
    dbRooms.publishRoomCategory(empty);
    const emptyGroups = groups(empty);
    dbRooms.setRoomCategorySale(draft, false);
    const offSale = { ids: dbRooms.getRoomCategoryForAdmin(draft).amenityIds, bySlug: Boolean(rooms.getActiveRoomBySlug(dbRooms.getRoomCategoryForAdmin(draft).fields.slug)) };
    const tagline = dbRooms.getRoomCategoryForAdmin(draft).fields.tagline;
    const missing = dbRooms.updateRoomCategory(draft, { amenityIds: [999999], tagline: "не должно сохраниться" });
    const taglineKept = dbRooms.getRoomCategoryForAdmin(draft).fields.tagline === tagline && dbRooms.getRoomCategoryForAdmin(draft).amenityIds.length === 2;
    const lone = dbRooms.createRoomCategoryDraft("Удаляемая").id;
    dbRooms.updateRoomCategory(lone, { amenityIds: [bathroom] });
    dbRooms.deleteRoomCategory(lone);
    const deletedLinks = db.prepare("SELECT COUNT(*) AS n FROM room_category_amenities WHERE category_id = ?").get(lone).n;
    for (const c of dbRooms.listRoomCategoriesForAdmin()) {
      if (c.amenityIds.includes(bathroom)) dbRooms.updateRoomCategory(c.id, { amenityIds: c.amenityIds.filter((x) => x !== bathroom) });
    }
    const unlinked = (amenities.listAmenityCatalog().find((x) => x.id === bathroom)?.categories.length ?? -1) === 0;
    const delUsed = amenities.deleteAmenity(bathroom);
    const unused = amenities.createAmenity({ name: "Невыбранное", group: "service" });
    const delUnused = amenities.deleteAmenity(unused.amenity.id);
    const notFound = amenities.deleteAmenity(999999);
    const orphans = db.prepare("SELECT COUNT(*) AS n FROM room_category_amenities WHERE amenity_id NOT IN (SELECT id FROM amenities) OR category_id NOT IN (SELECT id FROM room_categories)").get().n;
    const fk = db.pragma("foreign_key_check").length;
    const odd = db.prepare("INSERT INTO amenities (name, group_key, sort_order) VALUES ('Странная группа', 'spa', 0)").run().lastInsertRowid;
    db.prepare("INSERT INTO room_category_amenities (category_id, amenity_id) VALUES (?, ?)").run(${JSON.stringify(a)}, odd);
    const unknown = groups(${JSON.stringify(a)});
    return { draft, saved, draftIds, hidden, blocked, published, emptyGroups, offSale, missing, taglineKept, deletedLinks, unlinked, delUsed, delUnused, notFound, orphans, fk, unknown };`);
  check("черновику можно выбрать удобства", d.saved && d.draftIds.length === 2);
  check("удобства черновика нигде не видны гостю", !d.hidden.inRooms && !d.hidden.inGroups, JSON.stringify(d.hidden));
  check(
    "выбранное удобство не удаляется: отказ со списком категорий, включая черновик",
    d.blocked.error === "in_use" && d.blocked.categories!.some((c) => c.id === d.draft && c.status === "draft") && d.blocked.categories!.length >= 2,
    JSON.stringify(d.blocked)
  );
  check(
    "после публикации — только выбранные группы, в порядке сайта",
    isDeepStrictEqual(d.published?.map((g) => [g.icon, g.title, g.items.length]), [["bathroom", "Ванная комната", 1], ["service", "Сервис", 1]]),
    JSON.stringify(d.published)
  );
  check("категория без удобств — пустой список (блока нет)", isDeepStrictEqual(d.emptyGroups, []));
  check("снятая с продажи: выбор сохраняется, по адресу не находится", d.offSale.ids.length === 2 && !d.offSale.bySlug);
  check("удалённое удобство в сохранении категории — отказ, ничего не записано", d.missing.error === "amenity_missing" && d.taglineKept, JSON.stringify(d.missing));
  check("удаление категории снимает её удобства", d.deletedLinks === 0);
  check("снятое во всех категориях удобство удаляется", d.unlinked && d.delUsed.ok);
  check("невыбранное удобство удаляется, несуществующее — not_found", d.delUnused.ok && d.notFound.error === "not_found");
  check("висящих связей нет, внешние ключи целы", d.orphans === 0 && d.fk === 0);
  check(
    "удобство в неизвестной группе (ручная правка базы) не показывается и не роняет страницу",
    d.unknown !== null && !d.unknown.some((g) => g.items.includes("Странная группа"))
  );
}

/** Два процесса сайта одновременно делают запись в каталог; барьер — общий момент старта */
function raceOnce(dbPath: string, jobs: { mode: "create" | "rename" | "naive"; name: string; target?: number }[]): Promise<{ result: { ok: boolean; error?: string }; onTime: boolean }[]> {
  const start = Date.now() + 7000;
  return Promise.all(
    jobs.map(
      (job) =>
        new Promise<{ result: { ok: boolean; error?: string }; onTime: boolean }>((resolve, reject) => {
          const code = `(async () => {
            const amenities = await import("@/lib/db/amenities");
            const { db } = await import("@/lib/db");
            const job = ${JSON.stringify(job)};
            const onTime = Date.now() < ${start};
            while (Date.now() < ${start}) {}
            // Задержка между проверкой названия и записью: без блокировки записи второй процесс
            // гарантированно успел бы проверить то же самое
            const hold = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
            let result;
            if (job.mode === "create") result = amenities.createAmenity({ name: job.name, group: "tech" }, { afterNameCheck: hold });
            else if (job.mode === "rename") result = amenities.updateAmenity(job.target, { name: job.name }, { afterNameCheck: hold });
            else {
              const key = (s) => s.trim().toLocaleLowerCase("ru-RU");
              const taken = db.prepare("SELECT name FROM amenities").all().some((r) => key(r.name) === key(job.name));
              hold();
              if (!taken) db.prepare("INSERT INTO amenities (name, group_key, sort_order) VALUES (?, 'tech', 999)").run(job.name.trim());
              result = taken ? { ok: false, error: "name_taken" } : { ok: true };
            }
            process.stdout.write("\\n@@" + JSON.stringify({ result, onTime }));
          })().catch((e) => { console.error(e); process.exit(1); })`;
          const child = spawn(TSX, ["-e", code], { env: { ...process.env, DATABASE_PATH: dbPath } });
          let out = "";
          let err = "";
          child.stdout.on("data", (chunk) => (out += chunk));
          child.stderr.on("data", (chunk) => (err += chunk));
          child.on("close", (status) => {
            if (status !== 0) reject(new Error(`процесс гонки упал: ${err.slice(-500)}`));
            else resolve(JSON.parse(out.slice(out.lastIndexOf("@@") + 2)));
          });
        })
    )
  );
}

async function checkAmenityRace(server: string): Promise<void> {
  console.log("\n20. Уникальность названия удобства:");
  const db = copy(server, "amenities-unique");
  const seq = site<{ ok: boolean; error?: string }[]>(db, `
    const first = amenities.createAmenity({ name: "Wi-Fi на балконе", group: "tech" });
    const other = amenities.createAmenity({ name: "Фен", group: "bathroom" });
    const second = amenities.createAmenity({ name: "  wi-fi НА балконе ", group: "comfort" });
    const renameClash = amenities.updateAmenity(first.amenity.id, { name: other.ok ? "Фен" : "ФЕН" });
    const fen = amenities.listAmenityCatalog().find((x) => x.name === "Фен");
    const ownCase = amenities.updateAmenity(fen.id, { name: "фен" });
    return [first, second, renameClash, ownCase];`);
  check(
    "последовательно: эквивалентное название при создании и переименовании — name_taken",
    seq[0]!.ok && seq[1]!.error === "name_taken" && seq[2]!.error === "name_taken",
    JSON.stringify(seq)
  );
  check("своё же название в другом регистре — можно", seq[3]!.ok, JSON.stringify(seq[3]));

  const count = (name: string) =>
    withDb(db, (x) => (x.prepare("SELECT name FROM amenities").all() as { name: string }[]).filter((r) => r.name.trim().toLocaleLowerCase("ru-RU") === name.trim().toLocaleLowerCase("ru-RU")).length);
  for (const round of [1, 2, 3]) {
    const name = `Гонка ${round}`;
    const results = await raceOnce(db, [
      { mode: "create", name },
      { mode: "create", name: ` ${name.toLocaleUpperCase("ru-RU")} ` },
    ]);
    const okCount = results.filter((x) => x.result.ok).length;
    check(
      `гонка создания, раунд ${round}: одно удобство, второй процесс — name_taken`,
      results.every((x) => x.onTime) && okCount === 1 && results.some((x) => x.result.error === "name_taken") && count(name) === 1,
      JSON.stringify(results) + ` в каталоге ${count(name)}`
    );
  }
  for (const round of [1, 2]) {
    const name = `Тишина ${round}`;
    const targets = site<number[]>(db, `return [amenities.createAmenity({ name: "Старое A${round}", group: "service" }).amenity.id,
      amenities.createAmenity({ name: "Старое B${round}", group: "comfort" }).amenity.id];`);
    const results = await raceOnce(db, [
      { mode: "rename", name, target: targets[0] },
      { mode: "rename", name: ` ${name.toLocaleLowerCase("ru-RU")}  `, target: targets[1] },
    ]);
    check(
      `гонка переименования, раунд ${round}: одно удобство с этим названием, второй — name_taken`,
      results.every((x) => x.onTime) && results.filter((x) => x.result.ok).length === 1 && count(name) === 1,
      JSON.stringify(results) + ` в каталоге ${count(name)}`
    );
  }
  // Контроль: та же гонка с проверкой вне транзакции записи — проверка обязана увидеть дубль
  const control = copy(server, "amenities-unique-control");
  const naive = await raceOnce(control, [
    { mode: "naive", name: "Контроль" },
    { mode: "naive", name: " контроль " },
  ]);
  const controlCount = withDb(control, (x) => (x.prepare("SELECT name FROM amenities").all() as { name: string }[]).filter((r) => r.name.toLocaleLowerCase("ru-RU") === "контроль").length);
  check(
    "контроль: без блокировки записи та же гонка создаёт дубль (проверка чувствительна)",
    naive.every((x) => x.onTime) && controlCount === 2,
    `в каталоге ${controlCount}: ${JSON.stringify(naive)}`
  );
}

// ── этап 8: «Главное в номере» ───────────────────────────────────────────────

type FeatureAdmin = { enabled: boolean; eyebrow: string | null; heading: string | null; text: string | null; image: string | null };

/** Блоки категорий из конфига так, как их показывает страница номера */
const shownFeatures = (dbPath: string) =>
  getRooms(dbPath)
    .filter((r) => CONFIG.some((c) => c.id === r.id))
    .map((r) => [r.id, r.feature ?? null]);
const CONFIG_FEATURES = CONFIG.map((r) => [r.id, r.feature ?? null]);
const FEATURE_IMAGES = new Set(CONFIG.flatMap((r) => (r.feature?.image ? [r.feature.image] : [])));

const featureOf = (dbPath: string, id: string) =>
  call<FeatureAdmin | null>(dbPath, `dbRooms.getRoomCategoryForAdmin(${JSON.stringify(id)})?.feature ?? null`);
const shownFeature = (dbPath: string, id: string) => getRooms(dbPath).find((r) => r.id === id)?.feature ?? null;
const mediaCount = (dbPath: string) => withDb(dbPath, (x) => (x.prepare("SELECT COUNT(*) AS n FROM media").get() as { n: number }).n);

/** База этапа 7 без данных блока — как на сервере: колонки по умолчанию, media пуста, метки нет */
function featureServerLike(from: string, label: string): string {
  const db = copy(from, label);
  exec(
    db,
    `UPDATE room_categories SET feature_enabled = 0, feature_eyebrow = NULL, feature_heading = NULL, feature_text = NULL, feature_media_id = NULL;
     DELETE FROM room_category_media; DELETE FROM service_media; UPDATE hotel_amenities SET media_id = NULL;`
  );
  // Остальные ссылки на media — по текущей схеме (после C8: места фото страницы услуги, фото пунктов), а не по списку из
  // головы: добавленная таблица со ссылкой на media иначе снова роняла бы подготовку копии на DELETE FROM media
  clearMediaLinks(db);
  exec(db, `DELETE FROM media; DELETE FROM legacy_handoff WHERE key = 'room_feature';`);
  return db;
}

/**
 * Снимает все оставшиеся ссылки на `media` по внешним ключам текущей схемы: строка таблицы-связи, у которой ссылка
 * обязательна, удаляется; необязательная ссылка обнуляется. Внешние ключи не отключаются.
 */
function clearMediaLinks(dbPath: string): void {
  withDb(dbPath, (x) => {
    const tables = (x.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((row) => row.name);
    for (const table of tables) {
      const columns = x.prepare(`PRAGMA table_info(${table})`).all() as { name: string; notnull: number }[];
      for (const fk of x.prepare(`PRAGMA foreign_key_list(${table})`).all() as { table: string; from: string }[]) {
        if (fk.table !== "media") continue;
        const required = columns.find((column) => column.name === fk.from)?.notnull === 1;
        x.exec(required ? `DELETE FROM ${table}` : `UPDATE ${table} SET ${fk.from} = NULL`);
      }
    }
  });
}

/**
 * Что записал бы перенос этапа 4 (части room_photos и удалённая room_feature): фото категорий и
 * блок, одна строка media на путь — блок и галерея делят строку
 */
function stage4Bootstrap(dbPath: string): void {
  withDb(dbPath, (x) => {
    const media = (p: string) => {
      const row = x.prepare("SELECT id FROM media WHERE source = 'static_demo' AND path = ?").get(p) as { id: number } | undefined;
      return row ? row.id : Number(x.prepare("INSERT INTO media (source, path) VALUES ('static_demo', ?)").run(p).lastInsertRowid);
    };
    for (const room of CONFIG) {
      [room.photo, ...room.gallery].forEach((p, i) =>
        x.prepare("INSERT INTO room_category_media (category_id, media_id, sort_order) VALUES (?, ?, ?)").run(room.id, media(p), i)
      );
      const f = room.feature;
      x.prepare(
        "UPDATE room_categories SET feature_enabled = ?, feature_eyebrow = ?, feature_heading = ?, feature_text = ?, feature_media_id = ? WHERE id = ?"
      ).run(f ? 1 : 0, f?.eyebrow ?? null, f?.heading ?? null, f?.text ?? null, f?.image ? media(f.image) : null, room.id);
    }
  });
}

function checkFeatureHandoff(fresh: string, switched: string): string {
  console.log("\n21. Переход «Главного в номере» на базу:");
  check("новая база: страница номера показывает блоки конфига — тексты и фото", isDeepStrictEqual(shownFeatures(fresh), CONFIG_FEATURES), JSON.stringify(shownFeatures(fresh)));
  check("новая база: метка перехода записана", handoff(fresh, "room_feature") !== undefined);
  const freshMedia = withDb(fresh, (x) =>
    x.prepare("SELECT m.source, m.path, m.alt, m.focal FROM room_categories rc JOIN media m ON m.id = rc.feature_media_id").all() as {
      source: string;
      path: string;
      alt: string | null;
      focal: string | null;
    }[]
  );
  check(
    "фото блоков — строки media static_demo по пути из конфига, без подписи и кадрирования",
    freshMedia.length === CONFIG.filter((r) => r.feature?.image).length &&
      freshMedia.every((m) => m.source === "static_demo" && FEATURE_IMAGES.has(m.path) && m.alt === null && m.focal === null),
    JSON.stringify(freshMedia)
  );

  const server = featureServerLike(switched, "feature-server");
  const run = init(server);
  check(
    "база этапа 7 без данных блока (как на сервере): блоки и их фото из конфига, страницы = конфиг",
    run.code === 0 && run.out.includes("переключение «Главного в номере»") && isDeepStrictEqual(shownFeatures(server), CONFIG_FEATURES),
    run.out.slice(-300)
  );
  check("строк media — по одной на фото блока", mediaCount(server) === FEATURE_IMAGES.size, String(mediaCount(server)));
  const settled = fingerprint(server);
  init(server);
  check("повторное открытие ничего не пишет", fingerprint(server) === settled);

  const boot = featureServerLike(switched, "feature-bootstrapped");
  stage4Bootstrap(boot);
  const bootBefore = fingerprint(boot, ["legacy_handoff"]);
  const sharedExpected = CONFIG.filter((r) => r.feature?.image && [r.photo, ...r.gallery].includes(r.feature.image)).length;
  const shared = () =>
    withDb(boot, (x) => (x.prepare(
      "SELECT COUNT(DISTINCT rc.id) AS n FROM room_categories rc JOIN room_category_media l ON l.category_id = rc.id AND l.media_id = rc.feature_media_id"
    ).get() as { n: number }).n);
  const bootRun = init(boot);
  check(
    "база после переноса этапа 4 (блок и галерея делят строку media): переход переиспользует строку и не пишет ничего, кроме метки",
    bootRun.code === 0 && fingerprint(boot, ["legacy_handoff"]) === bootBefore && handoff(boot, "room_feature") !== undefined && shared() === sharedExpected,
    `${bootRun.out.slice(-300)} общих строк: ${shared()} из ${sharedExpected}`
  );
  check("и показывает блоки конфига", isDeepStrictEqual(shownFeatures(boot), CONFIG_FEATURES));

  const stale = featureServerLike(switched, "feature-stale");
  stage4Bootstrap(stale);
  exec(stale, `UPDATE room_categories SET feature_enabled = 0, feature_heading = 'устарело', feature_media_id = NULL WHERE id = '${CONFIG[0]!.id}'`);
  init(stale);
  check("устаревший перенос этапа 4 приводится к конфигу (до метки владельца нет)", isDeepStrictEqual(shownFeatures(stale), CONFIG_FEATURES));

  const together = featureServerLike(switched, "feature-together");
  const parallel = spawnSync("bash", ["-c", `for i in 1 2 3 4 5 6 7 8; do "${TSX}" scripts/ensure-admin.ts & done; wait`], {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_PATH: together, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" },
  });
  const switches = (parallel.stdout.match(/переключение «Главного в номере»/g) ?? []).length;
  check(
    "восемь открытий разом: один переход, без дублей фото и ошибок",
    parallel.status === 0 && !/Error/.test(parallel.stderr) && switches === 1 && mediaCount(together) === FEATURE_IMAGES.size &&
      isDeepStrictEqual(shownFeatures(together), CONFIG_FEATURES),
    `код ${parallel.status}, переходов ${switches}, фото ${mediaCount(together)}; ${parallel.stderr.slice(-300)}`
  );

  const withFeature = CONFIG.findIndex((r) => r.feature);
  const variants: [string, (rooms: Room[]) => void][] = [
    ["категория дважды в конфиге", (rooms) => rooms.push(structuredClone(rooms[0]!))],
    ["пустой заголовок блока", (rooms) => (rooms[withFeature]!.feature!.heading = "  ")],
    ["пустой текст блока", (rooms) => (rooms[withFeature]!.feature!.text = "")],
  ];
  for (const [name, mutate] of variants) {
    const db = featureServerLike(switched, "feature-refusal");
    const rooms = structuredClone(CONFIG);
    mutate(rooms);
    const before = fingerprint(db);
    let error = "";
    try {
      withDb(db, (conn) => handoffRoomFeatures(conn, rooms));
    } catch (e) {
      error = String(e);
    }
    check(`${name}: отказ, в базе ни строки и ни метки`, error.includes("остановлено") && fingerprint(db) === before, error || "прошло без отказа");
  }

  const gone = featureServerLike(switched, "feature-deleted-category");
  exec(gone, `DELETE FROM room_categories WHERE id = '${CONFIG[0]!.id}'`);
  const goneRun = init(gone);
  check(
    "категория конфига удалена до перехода: переход проходит, у остальных — блоки конфига",
    goneRun.code === 0 && isDeepStrictEqual(shownFeatures(gone), CONFIG_FEATURES.slice(1)),
    goneRun.out.slice(-300)
  );

  const foreign = featureServerLike(switched, "feature-foreign");
  exec(foreign, "INSERT INTO room_categories (id, slug, status, name, sort_order) VALUES ('room_0f0f0f0f', 'ne-iz-konfiga', 'draft', 'Не из конфига', 99)");
  init(foreign);
  check(
    "категория не из конфига переходом не тронута",
    isDeepStrictEqual(featureOf(foreign, "room_0f0f0f0f"), { enabled: false, eyebrow: null, heading: null, text: null, image: null })
  );
  return server;
}

function checkFeatureMarker(server: string): void {
  console.log("\n22. Метка перехода защищает правки владельца:");
  const db = copy(server, "feature-owner");
  const [a, b, c] = [CONFIG[0]!.id, (CONFIG[1] ?? CONFIG[0]!).id, (CONFIG[2] ?? CONFIG[0]!).id];
  const edits = [
    update(db, a, { feature: { enabled: false } }),
    update(db, b, { feature: { text: "Свой текст владельца" } }),
    update(db, c, { feature: { eyebrow: null } }),
  ];
  check("правки владельца сохранены", edits.every((e) => e.ok), JSON.stringify(edits));
  const ownerView = shownFeatures(db);
  check(
    "на сайте: скрытого блока нет, изменённый текст, без надзаголовка — пустая строка",
    shownFeature(db, a) === null && shownFeature(db, b)?.text === "Свой текст владельца" && shownFeature(db, c)?.eyebrow === "",
    JSON.stringify(ownerView)
  );
  const cfgA = CONFIG[0]!.feature;
  check(
    "скрытый блок хранит тексты и фото",
    cfgA === undefined || isDeepStrictEqual(featureOf(db, a), { enabled: false, eyebrow: cfgA.eyebrow, heading: cfgA.heading, text: cfgA.text, image: cfgA.image ?? null })
  );
  const edited = fingerprint(db);
  init(db);
  check("открытие базы (перезапуск) правки не возвращает и ничего не пишет", fingerprint(db) === edited);
  const other = structuredClone(CONFIG);
  for (const room of other) room.feature = { eyebrow: "Другой", heading: "Другой конфиг", text: "Другой текст", image: "/images/rooms/shared/room-bed-detail.png" };
  withDb(db, (conn) => handoffRoomFeatures(conn, other));
  check("другой конфиг после перехода ни на что не влияет", fingerprint(db) === edited && isDeepStrictEqual(shownFeatures(db), ownerView));

  const view = site<{ before: unknown; after: unknown }>(db, `
    const { siteConfig } = await import("@/config/site.config");
    const before = rooms.getRooms().map((r) => [r.id, r.feature ?? null]);
    for (const room of siteConfig.rooms) room.feature = { eyebrow: "из конфига", heading: "из конфига", text: "из конфига", image: "/images/rooms/shared/room-bed-detail.png" };
    const after = rooms.getRooms().map((r) => [r.id, r.feature ?? null]);
    return { before, after };`);
  check("сайт не читает блок из конфига: подмена feature в конфиге ответ не меняет", isDeepStrictEqual(view.before, view.after), JSON.stringify(view.after));

  const withImage = CONFIG.find((r) => r.feature?.image);
  if (withImage) {
    const noImage = copy(server, "feature-no-image");
    exec(noImage, `UPDATE room_categories SET feature_media_id = NULL WHERE id = '${withImage.id}'`);
    const f = shownFeature(noImage, withImage.id);
    check(
      "фото блока — только из базы: без feature_media_id блок без фото, хотя в конфиге оно есть",
      f !== null && f.image === undefined && f.heading === withImage.feature!.heading,
      JSON.stringify(f)
    );
  }
}

function checkFeatureEditor(server: string): void {
  console.log("\n23. «Главное в номере» в редакторе категории:");
  const db = copy(server, "feature-editor");
  const id = call<{ id: string }>(db, `dbRooms.createRoomCategoryDraft("Номер с блоком")`).id;
  const none = { enabled: false, eyebrow: null, heading: null, text: null, image: null };
  check("у новой категории блока нет", isDeepStrictEqual(featureOf(db, id), none), JSON.stringify(featureOf(db, id)));
  const partial = update(db, id, { feature: { eyebrow: "Главное в номере", heading: "Только заголовок" } });
  check(
    "черновик: неполный блок с выключенным показом сохраняется",
    partial.ok && isDeepStrictEqual(featureOf(db, id), { enabled: false, eyebrow: "Главное в номере", heading: "Только заголовок", text: null, image: null })
  );
  let before = fingerprint(db);
  const refused = update(db, id, { feature: { enabled: true } });
  check(
    "включить показ без текста — отказ feature_incomplete без записи (проверяется итоговый блок)",
    refused.error === "feature_incomplete" && isDeepStrictEqual(refused.fields, ["text"]) && fingerprint(db) === before,
    JSON.stringify(refused)
  );
  const mixed = update(db, id, { capacity: 3, feature: { enabled: true, heading: null, text: "Текст" } });
  check(
    "отказ блока не записывает и остальные поля правки",
    mixed.error === "feature_incomplete" && isDeepStrictEqual(mixed.fields, ["heading"]) && fingerprint(db) === before,
    JSON.stringify(mixed)
  );
  const enabled = update(db, id, { feature: { enabled: true, text: "Текст блока без фото" } });
  check("заголовок из базы + текст из правки — показ включается", enabled.ok && featureOf(db, id)?.enabled === true, JSON.stringify(enabled));
  check("черновик с включённым блоком на сайте не виден", !getRooms(db).some((r) => r.id === id));
  update(db, id, READY);
  const published = call<{ ok: boolean }>(db, `dbRooms.publishRoomCategory(${JSON.stringify(id)})`);
  check(
    "после публикации блок на сайте: без фото (поля image нет), с надзаголовком",
    published.ok && isDeepStrictEqual(shownFeature(db, id), { eyebrow: "Главное в номере", heading: "Только заголовок", text: "Текст блока без фото" }),
    JSON.stringify(shownFeature(db, id))
  );
  // Как присылает ручка: тело проходит ту же схему (пробелы обрезаются, пустое — null)
  site(db, `const { roomCategoryPatchSchema } = await import("@/lib/validation");
    return dbRooms.updateRoomCategory(${JSON.stringify(id)}, roomCategoryPatchSchema.parse({ feature: { eyebrow: "   " } }));`);
  check("пустой надзаголовок хранится как «нет», на сайте — пустая строка", featureOf(db, id)?.eyebrow === null && shownFeature(db, id)?.eyebrow === "");
  before = fingerprint(db);
  const cleared = update(db, id, { feature: { heading: null } });
  check("у показываемого блока заголовок не очищается", cleared.error === "feature_incomplete" && fingerprint(db) === before, JSON.stringify(cleared));
  update(db, id, { feature: { enabled: false } });
  check("скрыть: блока на сайте нет, тексты на месте", shownFeature(db, id) === null && featureOf(db, id)?.heading === "Только заголовок" && featureOf(db, id)?.text === "Текст блока без фото");
  check("скрытый блок можно сделать неполным", update(db, id, { feature: { heading: null } }).ok && featureOf(db, id)?.heading === null);
  update(db, id, { feature: { heading: "Снова заголовок", enabled: true } });
  check("снова показать — блок на сайте с текущими данными", shownFeature(db, id)?.heading === "Снова заголовок" && shownFeature(db, id)?.text === "Текст блока без фото");
  call(db, `dbRooms.setRoomCategorySale(${JSON.stringify(id)}, false)`);
  check(
    "снята с продажи: на сайте нет, блок сохранён",
    !getRooms(db).some((r) => r.id === id && r.isActive) && featureOf(db, id)?.heading === "Снова заголовок" && featureOf(db, id)?.enabled === true
  );
  call(db, `dbRooms.setRoomCategorySale(${JSON.stringify(id)}, true)`);
  check("возвращена в продажу — блок снова на сайте", shownFeature(db, id)?.heading === "Снова заголовок");

  const withImage = CONFIG.find((r) => r.feature?.image);
  if (withImage) {
    const snapshot = handoff(db, "room_overrides");
    const overrides = overridesOf(db);
    update(db, withImage.id, { feature: { text: "Новый текст при старом фото" } });
    const f = shownFeature(db, withImage.id);
    check("категория из конфига: правка текста, фото блока прежнее", f?.text === "Новый текст при старом фото" && f?.image === withImage.feature!.image, JSON.stringify(f));
    check("правка блока не трогает зеркало и снимок для отката", isDeepStrictEqual(handoff(db, "room_overrides"), snapshot) && isDeepStrictEqual(overridesOf(db), overrides));
  }
  const settled = fingerprint(db);
  init(db);
  check("открытие базы после правок блока ничего не пишет", fingerprint(db) === settled);

  const media = mediaCount(db);
  const removed = call<string>(db, `dbRooms.deleteRoomCategory(${JSON.stringify(id)})`);
  const broken = withDb(db, (x) => (x.pragma("foreign_key_check") as unknown[]).length);
  check("удаление категории с блоком: строка уходит, ссылок не остаётся, строки фото не тронуты", removed === "ok" && broken === 0 && mediaCount(db) === media, `${removed}, нарушений ${broken}`);
}

async function main() {
  const fresh = checkFresh();
  const switched = checkLegacyDatabase(fresh);
  checkWindow(switched);
  checkAdminWriteAndRollback(switched);
  checkBaseline(fresh);
  checkInactiveAndSlug(switched);
  checkRefusalAndBootstrap(fresh, switched);
  checkStage6(fresh, switched);
  const server = checkAmenityHandoff(fresh, switched);
  checkAmenityMarker(server);
  checkAmenityCatalog(server);
  await checkAmenityRace(server);
  const featureServer = checkFeatureHandoff(fresh, switched);
  checkFeatureMarker(featureServer);
  checkFeatureEditor(featureServer);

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
