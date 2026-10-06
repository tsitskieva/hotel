import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { fitChips } from "@/components/room-card/fitChips";
import {
  availabilityCapsule,
  formatArea,
  resolveRoomCardSpecs,
  roomCardCapsule,
  roomCardSpecsProblem,
  type RoomCardSpecChoice,
} from "@/lib/roomCardSpecs";

/**
 * Единая карточка номера: правила без DOM и данные карточки в базе.
 *
 *   npm run check:room-card                                # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:room-card    # другая существующая база
 *
 * На копиях во временной папке ОС (РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ), писем нет. Код сайта — в
 * дочернем процессе (`tsx`), база поднимается тем же `scripts/ensure-admin.ts`, что при выкладке.
 *
 * Проверяет:
 * 1. «Ещё N» (fitChips): 0, 1, все помещаются, не помещаются (N верное, k наибольшее, ≤ 2 строк),
 *    длинные названия, ширина кнопки по числу цифр, узкая и широкая карточка, случайные наборы;
 * 2. характеристики: 0, 1, 4, отказ на 5 и на повтор, ручная без значения, Вместимость — только
 *    из системной (ручное значение игнорируется, правка вместимости видна сразу), Площадь — ручная
 *    (правка поля площади её не меняет), пустые не выводятся;
 * 3. капсула: остаток 0/1/2/≥3/неизвестен × капсула владельца пустая/заполненная — приоритет;
 * 4. переход характеристик: база «как на сервере», новая база, база после первого шага; Площадь,
 *    Вместимость, кровать / планировка по стандартной подписи; старые колонки не меняются; повтор
 *    ничего не пишет; метки — удалённые владельцем характеристики (все и одна) не возвращаются;
 *    сайт и ручка не знают старых полей; категория без площади и кровати публикуется;
 * 5. порядок удобств: миграция сохраняет связи, без порядка — прежний порядок каталога, запись
 *    порядка, один порядок у карточки, полного списка и групп страницы номера, связь без порядка
 *    (старый код) — в хвосте, 0 и 1 удобство; удаление категории убирает её характеристики.
 *
 * Падение — код 1.
 */

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-room-card-check-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
const show = (value: unknown) => JSON.stringify(value);

// ── 1. «Ещё N» ──────────────────────────────────────────────────────────────────────────────

/** Строки flex-wrap — независимая от fitChips реализация для сверки */
function rows(widths: number[], container: number, gap: number): number {
  let count = 0;
  let line = 0;
  for (const w of widths) {
    if (w > container) return Infinity;
    if (count === 0 || line + gap + w > container) {
      count += 1;
      line = w;
    } else line += gap + w;
  }
  return count;
}

const moreWidth = (hidden: number) => 40 + 8 * String(hidden).length;

/** Результат честный: ≤ 2 строк, k наибольшее, N = total − k, кнопки нет, только если влезло всё */
function fitIsValid(widths: number[], container: number, gap = 8): { ok: boolean; detail: string } {
  const { visible, hidden } = fitChips({ widths, moreWidth, containerWidth: container, gap, maxRows: 2 });
  const total = widths.length;
  if (visible + hidden !== total) return { ok: false, detail: `visible ${visible} + hidden ${hidden} ≠ ${total}` };
  if (hidden === 0) return { ok: rows(widths, container, gap) <= 2, detail: "всё «влезло», а строк больше двух" };
  if (rows(widths, container, gap) <= 2) return { ok: false, detail: "всё влезает, а кнопка есть" };
  const withMore = (k: number) => [...widths.slice(0, k), moreWidth(total - k)];
  if (rows(withMore(visible), container, gap) > 2) return { ok: false, detail: `k=${visible}: больше двух строк` };
  if (visible + 1 < total && rows(withMore(visible + 1), container, gap) <= 2) {
    return { ok: false, detail: `k=${visible} не наибольшее: k+1 тоже помещается` };
  }
  return { ok: true, detail: "" };
}

function checkFit(): void {
  console.log("\n1. «Ещё N» по реальной ширине");
  const fit = (widths: number[], container: number) => fitChips({ widths, moreWidth, containerWidth: container, gap: 8, maxRows: 2 });

  check("0 удобств — ничего и без кнопки", same(fit([], 300), { visible: 0, hidden: 0 }));
  check("1 удобство — показано, кнопки нет", same(fit([90], 300), { visible: 1, hidden: 0 }));
  check("все помещаются в две строки — все, кнопки нет", same(fit([90, 90, 90, 90, 90, 90], 300), { visible: 6, hidden: 0 }));
  // 3 в строку по 90+8; две строки — 6; седьмому места нет, кнопка 48 встаёт в конец второй строки
  // вместо шестого: [90 90 90][90 90 48] → k = 5, N = 2
  check("не помещаются — k наибольшее, N = остаток", same(fit([90, 90, 90, 90, 90, 90, 90], 300), { visible: 5, hidden: 2 }));
  // Кнопка «Ещё 10» шире «Ещё 9»: при переходе через 10 место под неё считается заново
  const many = Array.from({ length: 20 }, () => 60);
  const result = fit(many, 260);
  check("ширина кнопки — по числу цифр N", fitIsValid(many, 260).ok && result.hidden >= 10, show(result));
  check("длинное название шире карточки — уходит за кнопку вместе с хвостом", same(fit([80, 400, 60], 300), { visible: 1, hidden: 2 }));
  check("первое название шире карточки — видна только кнопка", same(fit([400, 60], 300), { visible: 0, hidden: 2 }));
  const narrow = fit(many, 200).visible;
  const wide = fit(many, 600).visible;
  check("шире карточка — видно не меньше", narrow <= fit(many, 260).visible && fit(many, 260).visible <= wide, `${narrow} / ${wide}`);

  // Случайные наборы: детерминированный генератор, чтобы провал воспроизводился
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  let bad = "";
  for (let i = 0; i < 2000 && !bad; i += 1) {
    const widths = Array.from({ length: Math.floor(random() * 25) }, () => 30 + Math.floor(random() * 260));
    const container = 150 + Math.floor(random() * 600);
    const verdict = fitIsValid(widths, container);
    if (!verdict.ok) bad = `${verdict.detail}; ширины ${show(widths)}, контейнер ${container}`;
  }
  check("2000 случайных наборов: ≤ 2 строк, k наибольшее, N верное", bad === "", bad);
}

// ── 2–3. Характеристики и капсула без базы ──────────────────────────────────────────────────

function checkSpecRules(): void {
  console.log("\n2. Характеристики первого уровня (правила)");
  const four: RoomCardSpecChoice[] = [
    { key: "area", value: "31 м²" },
    { key: "view", value: "на море" },
    { key: "capacity", value: null },
    { key: "beds", value: "King Size + диван" },
  ];
  check("0 — можно", roomCardSpecsProblem([]) === null);
  check("1 — можно", roomCardSpecsProblem([{ key: "capacity", value: null }]) === null);
  check("4 — можно", roomCardSpecsProblem(four) === null);
  check("5 — отказ", roomCardSpecsProblem([...four, { key: "floor", value: "7 этаж" }])?.code === "too_many");
  check("повтор типа — отказ", roomCardSpecsProblem([{ key: "view", value: "a" }, { key: "view", value: "b" }])?.code === "duplicate");
  check("ручная без значения — отказ", roomCardSpecsProblem([{ key: "floor", value: "  " }])?.code === "value_missing");
  check("Площадь — ручная: без значения отказ", roomCardSpecsProblem([{ key: "area", value: null }])?.code === "value_missing");
  check("Вместимость без значения — можно", roomCardSpecsProblem([{ key: "capacity", value: null }]) === null);

  const shown = resolveRoomCardSpecs(four, { capacity: 3 });
  check(
    "показ: порядок как выбран, Вместимость из системной",
    same(shown.map((s) => `${s.label}: ${s.value}`), ["Площадь: 31 м²", "Вид: на море", "Вместимость: до 3 гостей", "Спальные места: King Size + диван"]),
    show(shown)
  );
  check(
    "ручное значение у Вместимости не показывается",
    resolveRoomCardSpecs([{ key: "capacity", value: "до 5 гостей" }], { capacity: 2 })[0]?.value === "до 2 гостей"
  );
  check("Вместимость 1 — «до 1 гостя»", resolveRoomCardSpecs([{ key: "capacity", value: null }], { capacity: 1 })[0]?.value === "до 1 гостя");
  check(
    "пустые и неизвестные не выводятся",
    resolveRoomCardSpecs(
      [
        { key: "view", value: " " },
        { key: "unknown", value: "x" },
        { key: "capacity", value: null },
      ],
      { capacity: null }
    ).length === 0
  );
  check("формат площади", formatArea(31) === "31 м²" && formatArea(24.5) === "24,5 м²", `${formatArea(31)} / ${formatArea(24.5)}`);

  console.log("\n3. Капсула: системная по остатку, затем владельца");
  const texts = siteConfig.booking.flow.card;
  const cases: [number | null, string, string | null][] = [
    [null, "", null],
    [null, "Для семей", "Для семей"],
    [0, "", "Нет мест на эти даты"],
    [0, "Для семей", "Нет мест на эти даты"],
    [1, "Для семей", "Остался 1 номер"],
    [2, "", "Осталось 2 номера"],
    [2, "Для семей", "Осталось 2 номера"],
    [3, "", null],
    [3, "Для семей", "Для семей"],
    [12, "Лучший вид", "Лучший вид"],
  ];
  for (const [free, owner, expected] of cases) {
    const got = roomCardCapsule(free, owner, texts)?.text ?? null;
    check(`free=${free ?? "нет дат"}, капсула владельца «${owner}» → ${expected ?? "нет"}`, got === expected, `получено ${show(got)}`);
  }
  check("3 и больше — системной нет", availabilityCapsule(3) === null && availabilityCapsule(99) === null);
}

// ── База ────────────────────────────────────────────────────────────────────────────────────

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

const exec = (dbPath: string, sql: string) => withDb(dbPath, (db) => db.exec(sql));
const all = <T>(dbPath: string, sql: string, ...params: unknown[]) => withDb(dbPath, (db) => db.prepare(sql).all(...params) as T[]);

function hasTable(dbPath: string, table: string): boolean {
  return all(dbPath, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;
}

function hasColumn(dbPath: string, table: string, column: string): boolean {
  return all<{ name: string }>(dbPath, `PRAGMA table_info(${table})`).some((c) => c.name === column);
}

function fingerprint(dbPath: string): string {
  return withDb(dbPath, (db) => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    return createHash("sha1")
      .update(JSON.stringify(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw().all()])))
      .digest("hex");
  });
}

const initEnv = (dbPath: string) => ({
  ...process.env,
  DATABASE_PATH: dbPath,
  ADMIN_EMAIL: "room-card-check@example.com",
  ADMIN_PASSWORD: randomBytes(12).toString("hex"),
});

/** Поднять базу, как при выкладке (`db:ensure-admin`) */
function init(dbPath: string): { code: number; out: string } {
  const result = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env: initEnv(dbPath) });
  return { code: result.status ?? 1, out: `${result.stdout}${result.stderr}` };
}

/** Код сайта в дочернем процессе: модули rooms (lib/rooms), dbRooms (lib/db/rooms), amenities, db */
function site<T>(dbPath: string, body: string): T {
  const code = `(async () => {
    const rooms = await import("@/lib/rooms");
    const dbRooms = await import("@/lib/db/rooms");
    const amenities = await import("@/lib/db/amenities");
    const { db } = await import("@/lib/db");
    const result = await (async () => { ${body} })();
    process.stdout.write("\\n@@" + JSON.stringify(result ?? null));
  })().catch((e) => { console.error(e); process.exit(1); })`;
  const result = spawnSync(TSX, ["-e", code], { encoding: "utf-8", env: initEnv(dbPath) });
  if (result.status !== 0) throw new Error(`код сайта упал: ${result.stderr.slice(-800)}`);
  return JSON.parse(result.stdout.slice(result.stdout.lastIndexOf("@@") + 2)) as T;
}

interface SiteRoom {
  id: string;
  capacity: number;
  cardSpecs: { key: string; label: string; value: string }[];
  amenities: string[];
  amenityCategories: { title: string; items: string[] }[];
}
const siteRooms = (dbPath: string) => site<SiteRoom[]>(dbPath, "return rooms.getRooms();");

/** База «как на сервере»: без перехода характеристик (таблицы может уже не быть — и не будет) */
function serverLike(): string {
  const dbPath = copy(SOURCE, "server");
  if (hasTable(dbPath, "room_category_specs")) {
    exec(dbPath, "DELETE FROM room_category_specs; DELETE FROM legacy_handoff WHERE key IN ('room_card_specs', 'room_card_layout');");
  }
  return dbPath;
}

// ── 4. Переход характеристик ────────────────────────────────────────────────────────────────

function checkHandoff(): void {
  console.log("\n4. Переход характеристик карточки");
  const server = serverLike();
  const before = all<{ id: string; area: number | null; capacity: number | null; label: string | null; detail: string | null }>(
    server,
    "SELECT id, area, capacity, layout_label AS label, layout_detail AS detail FROM room_categories ORDER BY id"
  );
  const legacyBefore = all(server, "SELECT id, area, layout_label, layout_detail, signature_value, signature_label FROM room_categories ORDER BY id");
  const linksBefore = hasTable(server, "room_category_amenities")
    ? all<{ c: string; a: number }>(server, "SELECT category_id AS c, amenity_id AS a FROM room_category_amenities ORDER BY 1, 2")
    : [];
  const made = init(server);
  check("база «как на сервере»: открытие без ошибок", made.code === 0, made.out.slice(-300));
  check("колонка порядка удобств добавлена", hasColumn(server, "room_category_amenities", "sort_order"));
  check(
    "миграция сохранила связи удобств",
    same(all(server, "SELECT category_id AS c, amenity_id AS a FROM room_category_amenities ORDER BY 1, 2"), linksBefore)
  );
  const specs = all<{ c: string; k: string; v: string | null; o: number }>(
    server,
    "SELECT category_id AS c, spec_key AS k, value AS v, sort_order AS o FROM room_category_specs ORDER BY c, o"
  );
  // Кровать / планировка — только по стандартной подписи и не длиннее предела значения
  const layoutKey = (label: string | null) => ({ кровать: "beds", планировка: "rooms" })[(label ?? "").trim().toLocaleLowerCase("ru-RU")];
  const expected = before.flatMap((row) => [
    ...(row.area !== null ? [{ c: row.id, k: "area", v: formatArea(row.area) }] : []),
    ...(row.capacity !== null ? [{ c: row.id, k: "capacity", v: null }] : []),
    ...(layoutKey(row.label) && row.detail?.trim() && row.detail.trim().length <= 30 ? [{ c: row.id, k: layoutKey(row.label)!, v: row.detail.trim() }] : []),
  ]);
  check(
    "каждой категории — Площадь (значение из поля, один раз), Вместимость и кровать / планировка по стандартной подписи",
    same(specs.map(({ c, k, v }) => ({ c, k, v })), expected),
    show(specs)
  );
  check(
    "обе метки перехода стоят",
    all(server, "SELECT 1 FROM legacy_handoff WHERE key IN ('room_card_specs', 'room_card_layout')").length === 2
  );
  check(
    "старые колонки (площадь, кровать / планировка, «особенность») не изменились",
    same(all(server, "SELECT id, area, layout_label, layout_detail, signature_value, signature_label FROM room_categories ORDER BY id"), legacyBefore)
  );

  // База, которая уже прошла первый шаг (как рабочая после npm run dev): второй добавляет только
  // кровать / планировку в конец, ничего не трогая
  const half = serverLike();
  init(half);
  exec(half, "DELETE FROM room_category_specs WHERE spec_key IN ('beds', 'rooms'); DELETE FROM legacy_handoff WHERE key = 'room_card_layout';");
  const halfBefore = all<{ c: string; k: string }>(half, "SELECT category_id AS c, spec_key AS k FROM room_category_specs ORDER BY c, sort_order");
  init(half);
  const halfAfter = all<{ c: string; k: string }>(half, "SELECT category_id AS c, spec_key AS k FROM room_category_specs ORDER BY c, sort_order");
  check(
    "второй шаг на базе после первого: добавляет кровать / планировку в конец, прежнее не меняет",
    same(halfAfter.filter((x) => x.k !== "beds" && x.k !== "rooms"), halfBefore) &&
      halfAfter.filter((x) => x.k === "beds" || x.k === "rooms").length === expected.filter((x) => x.k === "beds" || x.k === "rooms").length,
    show(halfAfter)
  );
  const print = fingerprint(server);
  check("повторное открытие ничего не пишет", init(server).code === 0 && fingerprint(server) === print);

  // Владелец снял все характеристики у одной категории и одну у другой — после перезапуска не вернулись
  const [first, second] = before.map((row) => row.id);
  if (first && second) {
    const query = "SELECT category_id AS c, spec_key AS k FROM room_category_specs WHERE category_id IN (?, ?) ORDER BY c, k";
    const kept = all<{ c: string; k: string }>(server, query, first, second).filter((x) => x.c === second && x.k !== "area");
    exec(server, `DELETE FROM room_category_specs WHERE category_id = '${first}'; DELETE FROM room_category_specs WHERE category_id = '${second}' AND spec_key = 'area';`);
    init(server);
    const left = all<{ c: string; k: string }>(server, query, first, second);
    check("метка: удалённые владельцем характеристики не возвращаются", same(left, kept), show(left));
  }

  const freshPath = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  const fresh = init(freshPath);
  check("новая база: первый запуск без ошибок", fresh.code === 0, fresh.out.slice(-300));
  const freshSpecs = all<{ c: string; k: string }>(freshPath, "SELECT category_id AS c, spec_key AS k FROM room_category_specs ORDER BY c, sort_order");
  const configSorted = [...siteConfig.rooms].sort((a, b) => (a.id < b.id ? -1 : 1));
  check(
    "новая база: категории конфига с Площадью, Вместимостью и кроватью / планировкой",
    same(
      freshSpecs,
      configSorted.flatMap((room) => [
        { c: room.id, k: "area" },
        { c: room.id, k: "capacity" },
        ...(layoutKey(room.layoutLabel) && room.layoutDetail.trim().length <= 30 ? [{ c: room.id, k: layoutKey(room.layoutLabel)! }] : []),
      ])
    ),
    show(freshSpecs)
  );
  const freshRooms = siteRooms(freshPath);
  check(
    "новая база: карточка показывает «N м²» (из конфига) и «до N гостей»",
    freshRooms.every((room) => {
      const config = siteConfig.rooms.find((r) => r.id === room.id)!;
      return (
        room.cardSpecs[0]?.key === "area" &&
        room.cardSpecs[0].value === formatArea(config.area) &&
        room.cardSpecs[1]?.value === `до ${room.capacity} ${room.capacity === 1 ? "гостя" : "гостей"}`
      );
    }),
    show(freshRooms.map((r) => r.cardSpecs))
  );
  check(
    "сайт не отдаёт старые поля (площадь, кровать / планировка, «особенность»)",
    freshRooms.every((room) => !["area", "layoutDetail", "layoutLabel", "signature"].some((key) => key in room))
  );
}

// ── Запись характеристик и порядок удобств ──────────────────────────────────────────────────

function checkWrites(): void {
  console.log("\n2б. Характеристики: запись и показ");
  const dbPath = serverLike();
  init(dbPath);
  const id = all<{ id: string }>(dbPath, "SELECT id FROM room_categories WHERE status = 'published' ORDER BY sort_order LIMIT 1")[0].id;

  const write = (specs: unknown) => site<{ ok: boolean; error?: string }>(dbPath, `return dbRooms.updateRoomCategory(${show(id)}, { cardSpecs: ${show(specs)} });`);
  const cardOf = () => siteRooms(dbPath).find((room) => room.id === id)!;

  check("0 характеристик — запись", write([]).ok && cardOf().cardSpecs.length === 0);
  check("1 характеристика", write([{ key: "view", value: "на море" }]).ok && same(cardOf().cardSpecs.map((s) => s.value), ["на море"]));
  const four = [
    { key: "location", value: "отдельный корпус" },
    { key: "capacity", value: "до 9 гостей" },
    { key: "area", value: "42 м²" },
    { key: "beds", value: "2 односпальные" },
  ];
  check("4 характеристики в выбранном порядке", write(four).ok && same(cardOf().cardSpecs.map((s) => s.key), ["location", "capacity", "area", "beds"]));
  const stored = all<{ v: string | null }>(dbPath, "SELECT value AS v FROM room_category_specs WHERE category_id = ? AND spec_key = 'capacity'", id)[0];
  check("ручное значение Вместимости не хранится", stored?.v === null, show(stored));
  const print = fingerprint(dbPath);
  const five = write([...four, { key: "floor", value: "7 этаж" }]);
  check("5 — отказ без записи", !five.ok && five.error === "card_specs_invalid" && fingerprint(dbPath) === print, show(five));
  const empty = write([{ key: "floor", value: "" }]);
  check("ручная без значения — отказ без записи", !empty.ok && fingerprint(dbPath) === print, show(empty));

  const capacity = cardOf().capacity;
  site(dbPath, `return dbRooms.updateRoomCategory(${show(id)}, { capacity: ${capacity + 1} });`);
  const after = cardOf();
  check(
    "правка вместимости видна на карточке сразу, Площадь — своё ручное значение",
    after.cardSpecs.find((s) => s.key === "capacity")?.value === `до ${capacity + 1} гостей` && after.cardSpecs.find((s) => s.key === "area")?.value === "42 м²",
    show(after.cardSpecs)
  );
  const legacyPatch = site<{ ok: boolean; error?: string }>(dbPath, `
    const { roomCategoryPatchSchema } = await import("@/lib/validation");
    return { ok: ["area", "layoutDetail", "layoutLabel", "signatureValue", "signatureLabel"].every((key) => !roomCategoryPatchSchema.safeParse({ [key]: key === "area" ? 30 : "x" }).success) };`);
  check("ручка не принимает старые поля (площадь, кровать / планировка, «особенность»)", legacyPatch.ok);

  // Новая категория вообще без площади и кровати: публикуется и видна на сайте
  const bare = site<{ id: string }>(dbPath, `return dbRooms.createRoomCategoryDraft("Без площади");`);
  const filled = site<{ ok: boolean }>(dbPath, `return dbRooms.updateRoomCategory(${show(bare.id)}, { pricePerNight: 4000, capacity: 2, unitsCount: 1 });`);
  const published = site<{ ok: boolean; error?: string; fields?: string[] }>(dbPath, `return dbRooms.publishRoomCategory(${show(bare.id)});`);
  const bareRoom = siteRooms(dbPath).find((room) => room.id === bare.id);
  const bareRow = all<{ area: number | null; label: string | null; detail: string | null }>(
    dbPath,
    "SELECT area, layout_label AS label, layout_detail AS detail FROM room_categories WHERE id = ?",
    bare.id
  )[0];
  check(
    "категория без площади и кровати публикуется и видна на сайте только с Вместимостью",
    filled.ok && published.ok && bareRoom !== undefined && same(bareRoom.cardSpecs.map((s) => s.key), ["capacity"]) && bareRow.area === null && bareRow.label === null && bareRow.detail === null,
    show({ filled, published, specs: bareRoom?.cardSpecs, bareRow })
  );

  const draft = site<{ id: string }>(dbPath, `return dbRooms.createRoomCategoryDraft("Проверка карточки");`);
  const draftSpecs = all<{ k: string }>(dbPath, "SELECT spec_key AS k FROM room_category_specs WHERE category_id = ?", draft.id);
  check("новый черновик — только Вместимость", same(draftSpecs, [{ k: "capacity" }]), show(draftSpecs));
  site(dbPath, `return dbRooms.deleteRoomCategory(${show(draft.id)});`);
  check("удаление категории убирает её характеристики", all(dbPath, "SELECT 1 FROM room_category_specs WHERE category_id = ?", draft.id).length === 0);

  console.log("\n5. Порядок удобств категории");
  const ordered = all<{ c: string; name: string }>(
    dbPath,
    `SELECT l.category_id AS c, a.name FROM room_category_amenities l JOIN amenities a ON a.id = l.amenity_id
     WHERE l.sort_order IS NULL ORDER BY l.category_id,
       CASE a.group_key WHEN 'comfort' THEN 0 WHEN 'bathroom' THEN 1 WHEN 'tech' THEN 2 WHEN 'service' THEN 3 ELSE 9 END, a.sort_order, a.id`
  );
  const unordered = new Map<string, string[]>();
  for (const row of ordered) unordered.set(row.c, [...(unordered.get(row.c) ?? []), row.name]);
  const rooms = siteRooms(dbPath);
  check(
    "без заданного порядка — прежний порядок каталога (группа → порядок в группе)",
    rooms.every((room) => !unordered.has(room.id) || same(room.amenities, unordered.get(room.id))),
    show(rooms.map((r) => [r.id, r.amenities.slice(0, 4)]))
  );

  const target = rooms.find((room) => room.amenities.length >= 3);
  if (!target) {
    check("есть категория хотя бы с тремя удобствами", false, "в источнике нет — порядок не проверить");
    return;
  }
  const ids = site<number[]>(dbPath, `return amenities.categoryAmenityIds(${show(target.id)});`);
  const reversed = [...ids].reverse();
  site(dbPath, `return dbRooms.updateRoomCategory(${show(target.id)}, { amenityIds: ${show(reversed)} });`);
  const room = siteRooms(dbPath).find((r) => r.id === target.id)!;
  check("перестановка записана: карточка — в новом порядке", same(room.amenities, [...target.amenities].reverse()), show(room.amenities));
  check("редактор читает тот же порядок", same(site<number[]>(dbPath, `return amenities.categoryAmenityIds(${show(target.id)});`), reversed));
  const inGroupsOrder = room.amenityCategories.every((group) => {
    const positions = group.items.map((item) => room.amenities.indexOf(item));
    return positions.every((p, i) => p >= 0 && (i === 0 || p > positions[i - 1]));
  });
  check(
    "страница номера: те же удобства, внутри групп — порядок категории",
    inGroupsOrder && room.amenityCategories.flatMap((g) => g.items).length === room.amenities.length,
    show(room.amenityCategories)
  );

  // Старый код (после отката) вставляет связь без порядка — она встаёт в хвост, остальное не меняется
  const spare = all<{ id: number; name: string }>(
    dbPath,
    "SELECT id, name FROM amenities WHERE id NOT IN (SELECT amenity_id FROM room_category_amenities WHERE category_id = ?) ORDER BY id LIMIT 1",
    target.id
  )[0];
  if (spare) {
    exec(dbPath, `INSERT INTO room_category_amenities (category_id, amenity_id) VALUES ('${target.id}', ${spare.id})`);
    const withTail = siteRooms(dbPath).find((r) => r.id === target.id)!;
    check("связь без порядка — в конце списка", same(withTail.amenities, [...room.amenities, spare.name]), show(withTail.amenities));
  }

  site(dbPath, `return dbRooms.updateRoomCategory(${show(target.id)}, { amenityIds: [] });`);
  check("0 удобств — пустой список и нет групп", (() => {
    const r = siteRooms(dbPath).find((x) => x.id === target.id)!;
    return r.amenities.length === 0 && r.amenityCategories.length === 0;
  })());
  site(dbPath, `return dbRooms.updateRoomCategory(${show(target.id)}, { amenityIds: [${ids[0]}] });`);
  check("1 удобство", siteRooms(dbPath).find((x) => x.id === target.id)!.amenities.length === 1);
}

function main(): void {
  console.log(`Источник: ${SOURCE} (только чтение)`);
  checkFit();
  checkSpecRules();
  checkHandoff();
  checkWrites();

  if (failures.length > 0) {
    console.log(`\nПРОВАЛ (${failures.length}). Временная папка оставлена: ${WORK_DIR}`);
    process.exitCode = 1;
  } else {
    console.log("\nВсё в порядке.");
    fs.rmSync(WORK_DIR, { recursive: true, force: true });
  }
}

main();
