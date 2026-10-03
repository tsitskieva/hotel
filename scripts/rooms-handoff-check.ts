import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { handoffRoomCategories } from "@/lib/db/roomCategoriesHandoff";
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
 * 7. непереключённые части (фото, удобства, «Главное в номере») — из конфига;
 * 8. снятая с продажи категория: нет на сайте, `quoteStay` отказывает, в админке есть;
 * 9. адрес по slug, бронь по id;
 * 10. отказ переключения не оставляет следов; перенос этапа 4 ядро не трогает.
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
 *     ничего не пишет (отель не меняется сам).
 *
 * Обязательна при правке lib/db/roomCategoriesHandoff.ts, lib/rooms.ts, lib/db/rooms.ts,
 * ручки /api/admin/rooms и всего, что пишет room_overrides или legacy_handoff. Падение — код 1.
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
 * rooms, dbRooms, quote, db; что она вернёт, приходит JSON'ом.
 */
function site<T>(dbPath: string, body: string): T {
  const code = `(async () => {
    const rooms = await import("@/lib/rooms");
    const dbRooms = await import("@/lib/db/rooms");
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

function fingerprint(dbPath: string): string {
  return withDb(dbPath, (db) => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    const data = tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw().all()]);
    return createHash("sha1").update(JSON.stringify(data)).digest("hex");
  });
}

function exec(dbPath: string, sql: string): void {
  withDb(dbPath, (db) => db.exec(sql));
}

/** Состояние «до этапа 5»: ни снимка, ни категорий (как на сервере до выкладки) */
function unswitch(dbPath: string, keepCategories = false): void {
  exec(dbPath, `DELETE FROM legacy_handoff;${keepCategories ? "" : " DELETE FROM room_categories;"}`);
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

  console.log("\n7. Непереключённые части — из конфига:");
  const shown = getRooms(db);
  check(
    "фото, галерея, удобства и «Главное в номере» = конфиг по id",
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
  // Все колонки, кроме feature_* — их пишет часть room_feature
  const core = () =>
    withDb(db, (x) => {
      const cols = (x.prepare("PRAGMA table_info(room_categories)").all() as { name: string }[])
        .map((c) => c.name)
        .filter((c) => !c.startsWith("feature_"));
      return x.prepare(`SELECT ${cols.join(", ")} FROM room_categories ORDER BY id`).all();
    });
  const before = core();
  const run = spawnSync(TSX, ["scripts/content-bootstrap.ts", `--db=${db}`, "--apply"], { encoding: "utf-8" });
  check("полный перенос этапа 4 проходит", run.status === 0, `${run.stdout}${run.stderr}`.slice(-400));
  check("и не трогает ядро категорий (цена из админки на месте)", isDeepStrictEqual(core(), before));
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
const READY = { pricePerNight: 9500, capacity: 4, unitsCount: 5, area: 31.5, layoutDetail: "две двуспальные кровати" };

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
    refused.error === "required_missing" && isDeepStrictEqual(refused.fields, ["pricePerNight", "unitsCount", "area", "layoutDetail"]),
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
  const cleared = update(db, id, { area: null });
  check("обязательное поле опубликованной не очищается", cleared.error === "required_missing" && isDeepStrictEqual(cleared.fields, ["area"]) && adminRow(db, id)?.fields.area === READY.area);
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
    site<string[]>(orderDb, `const { sortRooms } = await import("@/components/rooms-catalog/catalogFilters");
      return sortRooms(rooms.getRooms(), "recommended", []).map((r) => r.id);`);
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
      const was = fingerprint(working);
      init(working);
      const rows = withDb(working, (x) => x.prepare("SELECT COUNT(*) AS n FROM room_categories").get() as { n: number }).n;
      check(`рабочая база (${path.basename(SOURCE)}): открытие новым кодом ничего не пишет — отель не меняется сам`, fingerprint(working) === was && rows > 0);
    } else {
      console.log("  (рабочая база ещё не переключена — её обновление проверяет раздел 2)");
    }
  }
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
