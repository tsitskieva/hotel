import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Бронирование, этап 2: признак услуги «на номер / на всю заявку», хранение услуги всей заявки, настройки формы и
 * предел номеров (задание, разделы 8.5 и 11).
 *
 *   npm run check:service-scope                (-- --skip-http — без сервера)
 *
 * 1. Правило признака: единица × сохранённый выбор, отказ `scope_not_allowed` ничего не пишет, смена единицы туда и обратно выбор не теряет;
 *    правка в черновике редактора: признак уходит в патч, только когда его можно выбрать и он менялся.
 * 2. Показ заявки: услуга в первой строке, в нескольких строках, не в первой, удалённая; сумма показанных строк всегда
 *    равна сумме заявки — и при неизменных ценах, и при изменённых.
 * 3. Запись и пересчёт: услуга считается один раз; правка имени не меняет сумму; убрали номер 1 — услуга перешла на новый
 *    первый, в том числе снятая с предложения; добавить снятую заново нельзя.
 * 4. Настройки: умолчания, мусор в строках, скрытая категория, услуга без категории и с ценой 0, гонка двух процессов.
 * 5. Предел номеров в разборе тела (1, 2, 8), администратор им не ограничен.
 * 6. Миграция и откат: база без колонки получает её без правки данных, повторное открытие ничего не пишет; запись старым
 *    кодом (его запросы) не падает и не даёт «на всю заявку» услуге «с человека»; начальные данные и метка переноса.
 *    Три состояния базы — колонки нет, колонка в новом виде, колонка от эксперимента 16–17 октября (NOT NULL DEFAULT 'room'):
 *    настоящий код в отдельном процессе (открытие базы дважды, запись признака, смена единицы, новая услуга, заявка и правка).
 * 7. HTTP: ручка настроек (401, 403, 400, 200), отказ заявки сверх предела, страница гостя и письма показывают услугу один раз.
 *
 * РАБОЧАЯ БАЗА НЕ ОТКРЫВАЕТСЯ: база во временной папке ОС, путь задан до импорта модулей базы. Писем нет
 * (MAIL_PREVIEW_DIR). Падение — код 1.
 */

const SKIP_HTTP = process.argv.includes("--skip-http");
const TOGGLE = process.argv.find((arg) => arg.startsWith("--toggle="))?.slice("--toggle=".length);
const STATE_WORKER = process.argv.includes("--state-worker");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

interface Reply {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

function request(port: number, method: string, urlPath: string, headers: http.OutgoingHttpHeaders = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, agent: false, headers, timeout: 120_000 }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (data) => parts.push(data));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString("utf8"), headers: res.headers }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`нет ответа: ${method} ${urlPath}`)));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });
}

/** Исполнитель гонки: много раз меняет показ своей категории и оставляет её скрытой */
async function toggleWorker(category: string): Promise<void> {
  await import("./requireScratchDb");
  const { setBookingFormCategoryShown } = await import("@/lib/db/bookingFormSettings");
  const key = category as Parameters<typeof setBookingFormCategoryShown>[0];
  for (let i = 0; i < 40; i += 1) setBookingFormCategoryShown(key, i % 2 === 1);
  setBookingFormCategoryShown(key, false);
}

/** Исполнитель состояний базы: настоящий код поверх базы из DATABASE_PATH, итог — строкой JSON */
async function stateWorker(): Promise<void> {
  await import("./requireScratchDb");
  const { db } = await import("@/lib/db");
  const svc = await import("@/lib/db/services");
  const R = await import("@/lib/requestServices");
  const { createRequest, updateRequest } = await import("@/lib/requestWrites");
  const { getRequestRows } = await import("@/lib/db/bookings");
  const { requestEditVersion } = await import("@/lib/requestEditVersion");
  const { getActiveRooms, getRoomById } = await import("@/lib/rooms");
  const { hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");

  const stored = (id: string) => (db.prepare("SELECT booking_scope AS v FROM services WHERE id = ?").get(id) as { v: string | null }).v;
  const column = db.prepare("SELECT \"notnull\" AS notnull_, dflt_value AS dflt FROM pragma_table_info('services') WHERE name = 'booking_scope'").get() as { notnull_: number; dflt: string | null };
  const existing = db.prepare("SELECT id, booking_scope AS scope FROM services ORDER BY id").all() as { id: string; scope: string | null }[];

  const created = svc.createService({ name: `Состояние ${randomBytes(3).toString("hex")}`, description: "", price: 900, unit: "once" });
  const newService = { stored: stored(created.id), scope: created.bookingScope };
  const activated = svc.updateService(created.id, { isActive: true, price: 900 });
  const toRequest = svc.updateService(created.id, { bookingScope: "request" });
  const afterRequest = { stored: stored(created.id), scope: svc.getServiceById(created.id)?.bookingScope };
  const refused = svc.updateService(created.id, { unit: "per_person", bookingScope: "request" });
  const refusedOk = !refused.ok && refused.error === "scope_not_allowed" && stored(created.id) === "request";

  const [r0, r1] = getActiveRooms();
  const checkIn = shiftDays(hotelToday(), 70);
  const checkOut = shiftDays(checkIn, 2);
  const request = createRequest({
    checkIn,
    checkOut,
    guestName: "Состояние Базы",
    contact: "+7 900 000 00 51",
    status: "pending",
    source: "guest",
    holdUntil: toSqliteTimestamp(new Date(Date.now() + 86_400_000)),
    rooms: [
      { roomId: r0.id, guests: 1, children: 0, upsellIds: [created.id] },
      { roomId: r1.id, guests: 1, children: 0, upsellIds: [] },
    ],
  });
  if (!request.ok) throw new Error(JSON.stringify(request));
  const id = request.booking.requestId;
  const lookup = { service: svc.getServiceById, roomPrice: (roomId: string) => getRoomById(roomId)?.pricePerNight };
  const view = R.requestServicesView(getRequestRows(id), 2, lookup);
  const rows = getRequestRows(id);
  const split = R.splitRequestServices(rows, (service) => svc.getServiceById(service)?.bookingScope);
  const moved = R.withRequestServices(
    [{ rowId: rows[1].id, roomId: rows[1].roomId, guests: rows[1].guests, children: rows[1].children, upsellIds: split.perRoom[1] }],
    split.requestLevel
  );
  const edited = updateRequest(
    id,
    { checkIn, checkOut, guestName: rows[0].guestName, contact: rows[0].contact, contactEmail: rows[0].contactEmail, rooms: moved },
    { today: hotelToday(), expectedVersion: requestEditVersion(rows[0], rows) }
  );
  const after = getRequestRows(id);

  const toPerson = svc.updateService(created.id, { unit: "per_person" });
  const afterPerson = { stored: stored(created.id), scope: svc.getServiceById(created.id)?.bookingScope };
  const backToOnce = svc.updateService(created.id, { unit: "once" });
  const afterOnce = { stored: stored(created.id), scope: svc.getServiceById(created.id)?.bookingScope };

  console.log(
    `RESULT ${JSON.stringify({
      column,
      existing,
      newService,
      activated: activated.ok,
      toRequest: toRequest.ok,
      afterRequest,
      refusedOk,
      requestLevel: view.requestLevel,
      editedOk: edited.ok,
      movedToFirst: after.length === 1 && after[0].upsellIds.includes(created.id),
      afterPerson: { ok: toPerson.ok, ...afterPerson },
      afterOnce: { ok: backToOnce.ok, ...afterOnce },
      foreignKeys: (db.pragma("foreign_key_check") as unknown[]).length,
    })}`
  );
}

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-service-scope-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "scope@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.scope.invalid",
    SMTP_USER: "scope",
    SMTP_PASS: "scope",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const svc = await import("@/lib/db/services");
    const { siteConfig } = await import("@/config/site.config");
    const F = await import("@/lib/serviceFields");
    const D = await import("@/lib/serviceEditorDraft");
    const R = await import("@/lib/requestServices");
    const S = await import("@/lib/bookingFormSettings");
    const DS = await import("@/lib/db/bookingFormSettings");
    const { createRequest, updateRequest } = await import("@/lib/requestWrites");
    const { getRequestRows } = await import("@/lib/db/bookings");
    const { requestEditVersion } = await import("@/lib/requestEditVersion");
    const { getActiveRooms, getRoomById } = await import("@/lib/rooms");
    const { hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
    const { nightsBetween } = await import("@/lib/pricing");
    const { formatBookingMessage } = await import("@/lib/notifications/formatMessage");
    const { parseGuestRequest, parseAdminRequestCreate, bookingFormSettingsSchema, servicePatchSchema } = await import("@/lib/validation");
    const { runMigrations } = await import("@/lib/db/migrate");
    const { handoffServicePublicModel } = await import("@/lib/db/servicePublicHandoff");

    const makeService = (name: string, price: number, unit: "once" | "per_night" | "per_person" | "per_person_per_night", scope?: "room" | "request") => {
      const { id } = svc.createService({ name, description: "", price, unit });
      const result = svc.updateService(id, { isActive: true, price, ...(scope ? { bookingScope: scope } : {}) });
      if (!result.ok) throw new Error(`услуга ${name}: ${JSON.stringify(result)}`);
      return id;
    };
    const stored = (id: string) => (db.prepare("SELECT booking_scope AS v FROM services WHERE id = ?").get(id) as { v: string | null }).v;

    // ── 1. Правило признака ──
    console.log("\n1. Правило признака:");
    for (const unit of F.SERVICE_UNITS) {
      const selectable = unit === "once" || unit === "per_night";
      check(`${unit}: выбор ${selectable ? "есть" : "нельзя"}`, F.bookingScopeSelectable(unit) === selectable);
      check(`${unit}: NULL → ${selectable ? "на всю заявку" : "на номер"}`, F.effectiveBookingScope(unit, null) === (selectable ? "request" : "room"));
      check(`${unit}: выбор room → на номер`, F.effectiveBookingScope(unit, "room") === "room");
      check(`${unit}: выбор request → ${selectable ? "на всю заявку" : "на номер (единица важнее колонки)"}`, F.effectiveBookingScope(unit, "request") === (selectable ? "request" : "room"));
    }
    check("вкладка категории: показанная обычная — «На сайте»", F.serviceCategoryTab({ visible: true, representation: "ordinary" }) === "site");
    for (const state of [
      { visible: false, representation: "ordinary" },
      { visible: true, representation: "key" },
      { visible: true, representation: "expanded" },
      { visible: false, representation: null },
    ]) {
      check(`вкладка категории: ${JSON.stringify(state)} — «В заявке»`, F.serviceCategoryTab(state) === "booking");
    }

    const perPerson = makeService("Проверка: с человека", 500, "per_person");
    const before = JSON.stringify(db.prepare("SELECT * FROM services WHERE id = ?").get(perPerson));
    const refused = svc.updateService(perPerson, { bookingScope: "request", name: "Не записывается" });
    check("«на всю заявку» у услуги «с человека» — отказ", !refused.ok && refused.error === "scope_not_allowed");
    check("отказ ничего не пишет", JSON.stringify(db.prepare("SELECT * FROM services WHERE id = ?").get(perPerson)) === before);
    check("ручка принимает признак", servicePatchSchema.safeParse({ bookingScope: "request" }).success && !servicePatchSchema.safeParse({ bookingScope: "whole" }).success);

    const onceRule = makeService("Проверка: разово", 1000, "once");
    check("новая услуга «разово» без выбора — на всю заявку", svc.getServiceById(onceRule)?.bookingScope === "request" && stored(onceRule) === null);
    svc.updateService(onceRule, { bookingScope: "room" });
    check("выбор «на номер» записан", svc.getServiceById(onceRule)?.bookingScope === "room" && stored(onceRule) === "room");
    svc.updateService(onceRule, { unit: "per_person" });
    check("смена единицы на «с человека»: действует «на номер», колонка не тронута", stored(onceRule) === "room" && svc.getServiceById(onceRule)?.bookingScope === "room");
    const combined = svc.updateService(onceRule, { unit: "per_night", bookingScope: "room" });
    check("единица и признак одной правкой", combined.ok && stored(onceRule) === "room");
    const toPerson = svc.updateService(onceRule, { unit: "per_person_per_night", bookingScope: "request" });
    check("«на всю заявку» вместе со сменой на «с человека» — отказ по итоговой единице", !toPerson.ok && toPerson.error === "scope_not_allowed");
    check("правка других полей признак не трогает", svc.updateService(onceRule, { description: "Текст" }).ok && stored(onceRule) === "room");
    const roundTrip = makeService("Проверка: туда и обратно", 600, "once", "request");
    svc.updateService(roundTrip, { unit: "per_person" });
    check("единица «с человека»: на номер, что бы ни лежало в колонке", svc.getServiceById(roundTrip)?.bookingScope === "room");
    svc.updateService(roundTrip, { unit: "once" });
    check("возврат единицы возвращает выбор «на всю заявку»", svc.getServiceById(roundTrip)?.bookingScope === "request");

    const patchOf = (id: string, change: (values: ReturnType<typeof D.toDraft>) => ReturnType<typeof D.toDraft>) => {
      const service = svc.getServiceForAdmin(id)!;
      const result = D.evaluateDraft({ service, bases: D.basesOf(service), counts: svc.publishedCounts() }, change(D.toDraft(service)));
      return result.patch as { bookingScope?: string; public?: { category?: string | null } };
    };
    check("черновик: без правок признака в патче нет", patchOf(onceRule, (values) => values).bookingScope === undefined);
    check("черновик: выбор уходит в патч", patchOf(onceRule, (values) => ({ ...values, bookingScope: "request" })).bookingScope === "request");
    check("черновик: «с человека» признак не отправляет", patchOf(perPerson, (values) => ({ ...values, bookingScope: "request" })).bookingScope === undefined);
    check("черновик: категория с вкладки «В заявке» уходит в патч", patchOf(onceRule, (values) => ({ ...values, category: "food" })).public?.category === "food");

    // ── 2. Показ ──
    console.log("\n2. Показ услуг заявки:");
    const scopeOf = (id: string) => ({ a: "request", b: "request", c: "room" } as Record<string, "room" | "request">)[id];
    const split = (rows: string[][]) => R.splitRequestServices(rows.map((upsellIds) => ({ upsellIds })), scopeOf);
    check("только в первом номере — на всю заявку", JSON.stringify(split([["a", "c"], ["c"]])) === JSON.stringify({ requestLevel: ["a"], perRoom: [["c"], ["c"]] }));
    check("в двух номерах — по номерам (старая заявка)", JSON.stringify(split([["a"], ["a"]])) === JSON.stringify({ requestLevel: [], perRoom: [["a"], ["a"]] }));
    check("не в первом номере — у своего номера", JSON.stringify(split([[], ["b"]])) === JSON.stringify({ requestLevel: [], perRoom: [[], ["b"]] }));
    check("удалённая услуга — у своего номера", JSON.stringify(split([["x"], []])) === JSON.stringify({ requestLevel: [], perRoom: [["x"], []] }));
    check("дубль в первой строке услугу не удваивает", JSON.stringify(split([["a", "a"], []]).requestLevel) === '["a"]');
    check("«на номер» в первом номере — у номера", JSON.stringify(split([["c"], []])) === JSON.stringify({ requestLevel: [], perRoom: [["c"], []] }));
    check("пустая заявка не падает", JSON.stringify(split([])) === JSON.stringify({ requestLevel: [], perRoom: [] }));
    check(
      "запись кладёт услуги всей заявки в первый номер без повторов",
      JSON.stringify(R.withRequestServices([{ upsellIds: ["a"] }, { upsellIds: ["c"] }], ["a", "b"]).map((room) => room.upsellIds)) === JSON.stringify([["a", "b"], ["c"]])
    );

    // ── 3. Запись и пересчёт ──
    console.log("\n3. Запись и пересчёт:");
    const rooms = getActiveRooms();
    if (rooms.length < 2) throw new Error("нужно хотя бы две категории");
    const transfer = makeService("Проверка: трансфер", 1800, "once");
    const parking = makeService("Проверка: парковка", 400, "per_night");
    const freeOnce = makeService("Проверка: бесплатно", 0, "once");
    const cot = makeService("Проверка: кроватка", 700, "once", "room");
    const breakfast = makeService("Проверка: завтрак", 500, "per_person_per_night");
    const checkIn = shiftDays(hotelToday(), 20);
    const checkOut = shiftDays(checkIn, 4);
    const nights = nightsBetween(checkIn, checkOut);
    const [r0, r1] = rooms;
    const stay = (roomId: string) => getRoomById(roomId)!.pricePerNight * nights;
    const lookup = { service: svc.getServiceById, roomPrice: (id: string) => getRoomById(id)?.pricePerNight };
    const viewOf = (requestId: number) => R.requestServicesView(getRequestRows(requestId), nights, lookup);
    const shownSum = (view: ReturnType<typeof viewOf>) =>
      view.rooms.reduce((sum, room) => sum + room.amount, 0) + view.requestLevel.reduce((sum, item) => sum + (item.amount ?? 0), 0);
    const contactFields = { checkIn, checkOut, guestName: "Проверка Признака", contact: "+7 900 000 00 31", status: "pending" as const, source: "guest" as const, holdUntil: toSqliteTimestamp(new Date(Date.now() + 86_400_000)) };

    const created = createRequest({
      ...contactFields,
      rooms: [
        { roomId: r0.id, guests: 1, children: 0, upsellIds: [transfer, parking, freeOnce, breakfast, cot] },
        { roomId: r1.id, guests: 1, children: 0, upsellIds: [breakfast] },
      ],
    });
    if (!created.ok) throw new Error(`заявка: ${JSON.stringify(created)}`);
    const id = created.booking.requestId;
    const breakfastAmount = 500 * 1 * nights;
    const expected = stay(r0.id) + stay(r1.id) + 1800 + 400 * nights + 2 * breakfastAmount + 700;
    check("сумма: услуги всей заявки посчитаны один раз", created.totalPrice === expected, `${created.totalPrice} ≠ ${expected}`);
    const view = viewOf(id);
    check(
      "услуги всей заявки показаны отдельно и точно",
      JSON.stringify(view.requestLevel) === JSON.stringify([{ id: transfer, amount: 1800 }, { id: parking, amount: 400 * nights }, { id: freeOnce, amount: 0 }])
    );
    check("в номере 1 остались его услуги", JSON.stringify(view.rooms[0].serviceIds) === JSON.stringify([breakfast, cot]));
    check("сумма номера 1 без услуг всей заявки", view.rooms[0].amount === stay(r0.id) + breakfastAmount + 700 && !view.rooms[0].includesRequestLevel);
    check("сумма показанных строк = сумме заявки", shownSum(view) === expected);
    check("бесплатная услуга подписана словом", R.requestServiceLabel("Парковка", 0, String) === "Парковка — бесплатно");

    const message = formatBookingMessage(created.booking);
    check("письмо администратору: «Для всей заявки» один раз", occurrences(message, "Для всей заявки") === 1, message);
    check("письмо администратору: услуга один раз", occurrences(message, "Проверка: трансфер") === 1, message);
    check("письмо администратору: завтрак у обоих номеров", occurrences(message, "Проверка: завтрак") === 2, message);

    const gone = R.requestServicesView(getRequestRows(id), nights, { ...lookup, service: (service) => (service === cot ? undefined : svc.getServiceById(service)) });
    check("удалённая услуга в первой строке: сумму услуг всей заявки не отделить, итог верен", gone.requestLevel.every((item) => item.amount === null) && gone.rooms[0].includesRequestLevel && gone.rooms[0].serviceIds.includes(cot) && shownSum(gone) === expected);

    // Цены изменились: сумма записи прежняя, разбивка не называет ложную цифру
    svc.updateService(transfer, { price: 2500 });
    const repriced = viewOf(id);
    check("цены изменились: сумма услуги не называется", repriced.requestLevel.every((item) => item.amount === null));
    check("цены изменились: сумма номера 1 с пометкой и прежняя", repriced.rooms[0].includesRequestLevel && repriced.rooms[0].amount === getRequestRows(id)[0].totalPrice);
    check("цены изменились: сумма показанных строк = сумме заявки", shownSum(repriced) === expected);
    check("письмо при изменённых ценах помечает сумму номера", formatBookingMessage(created.booking).includes(R.INCLUDES_REQUEST_LEVEL));

    const edit = (rows: ReturnType<typeof getRequestRows>, roomsNext: Parameters<typeof updateRequest>[1]["rooms"], guestName = rows[0].guestName) =>
      updateRequest(
        id,
        { checkIn, checkOut, guestName, contact: rows[0].contact, contactEmail: rows[0].contactEmail, rooms: roomsNext },
        { today: hotelToday(), expectedVersion: requestEditVersion(rows[0], rows) }
      );
    const asEdited = (rows: ReturnType<typeof getRequestRows>) => rows.map((row) => ({ rowId: row.id, roomId: row.roomId, guests: row.guests, children: row.children, upsellIds: row.upsellIds }));

    let rows = getRequestRows(id);
    const renamed = edit(rows, asEdited(rows), "Новое Имя");
    check("правка имени не меняет сумму и услуги", renamed.ok && getRequestRows(id).reduce((sum, row) => sum + row.totalPrice, 0) === expected && getRequestRows(id)[0].upsellIds.includes(transfer));

    // Убрали номер 1: услуга всей заявки переходит на новый первый, снятая с предложения — тоже
    svc.updateService(parking, { isActive: false });
    rows = getRequestRows(id);
    const split1 = R.splitRequestServices(rows, (service) => svc.getServiceById(service)?.bookingScope);
    const removedFirst = R.withRequestServices(
      [{ rowId: rows[1].id, roomId: rows[1].roomId, guests: rows[1].guests, children: rows[1].children, upsellIds: split1.perRoom[1] }],
      split1.requestLevel
    );
    const afterRemoval = edit(rows, removedFirst);
    check("убрали номер 1: правка принята, снятая услуга не даёт отказа", afterRemoval.ok, JSON.stringify(afterRemoval));
    const remaining = getRequestRows(id);
    check("услуги всей заявки перешли на новый первый номер", split1.requestLevel.every((service) => remaining[0].upsellIds.includes(service)) && remaining.length === 1);
    check(
      "сумма нового номера включает их один раз по текущим ценам",
      remaining[0].totalPrice === stay(r1.id) + breakfastAmount + 2500 + 400 * nights,
      String(remaining[0].totalPrice)
    );

    const retired = makeService("Проверка: снята давно", 900, "once");
    svc.updateService(retired, { isActive: false });
    const addRetired = edit(remaining, [{ ...asEdited(remaining)[0], upsellIds: [...remaining[0].upsellIds, retired] }]);
    check("контроль: новую снятую услугу добавить нельзя", !addRetired.ok && addRetired.error === "service_inactive", JSON.stringify(addRetired));
    svc.updateService(parking, { isActive: true });

    // keptServiceIds действует только на первый номер: чужому номеру снятую услугу не добавить
    const kept = makeService("Проверка: снята после заявки", 800, "once");
    const keptRequest = createRequest({
      ...contactFields,
      guestName: "Снятая Услуга",
      rooms: [
        { roomId: r0.id, guests: 1, children: 0, upsellIds: [kept] },
        { roomId: r1.id, guests: 1, children: 0, upsellIds: [] },
      ],
    });
    if (!keptRequest.ok) throw new Error(JSON.stringify(keptRequest));
    svc.updateService(kept, { isActive: false });
    const keptRows = getRequestRows(keptRequest.booking.requestId);
    const secondRoom = updateRequest(
      keptRequest.booking.requestId,
      {
        checkIn,
        checkOut,
        guestName: keptRows[0].guestName,
        contact: keptRows[0].contact,
        contactEmail: keptRows[0].contactEmail,
        rooms: [{ ...asEdited(keptRows)[0] }, { ...asEdited(keptRows)[1], upsellIds: [kept] }],
      },
      { today: hotelToday(), expectedVersion: requestEditVersion(keptRows[0], keptRows) }
    );
    check("снятую услугу первого номера нельзя добавить второму", !secondRoom.ok && secondRoom.error === "service_inactive", JSON.stringify(secondRoom));
    check("отказ по услуге называет её и номер: форма показывает его у нужного блока", !secondRoom.ok && secondRoom.serviceId === kept && secondRoom.roomIndex === 1, JSON.stringify(secondRoom));

    // Старая заявка: услуга на двух номерах оплачена дважды, это остаётся
    const legacy = createRequest({
      ...contactFields,
      guestName: "Старая Заявка",
      rooms: [
        { roomId: r0.id, guests: 1, children: 0, upsellIds: [parking] },
        { roomId: r1.id, guests: 1, children: 0, upsellIds: [parking] },
      ],
    });
    if (!legacy.ok) throw new Error(JSON.stringify(legacy));
    const legacyView = viewOf(legacy.booking.requestId);
    check("услуга на двух номерах показана по номерам", legacyView.requestLevel.length === 0 && legacyView.rooms.every((room) => room.serviceIds.includes(parking)));
    check("сумма прежняя: оплачена дважды", legacy.totalPrice === stay(r0.id) + stay(r1.id) + 2 * 400 * nights && shownSum(legacyView) === legacy.totalPrice);

    // ── 4. Настройки ──
    console.log("\n4. Настройки формы:");
    const defaults = DS.getBookingFormSettings();
    check("без строк — умолчания", defaults.maxRooms === siteConfig.booking.maxRoomsPerRequest && defaults.mode === "list" && defaults.hiddenCategories.length === 0);
    for (const bad of ["{не json", '"много"', "0", "21", "2.5", "null"]) {
      db.prepare("INSERT OR REPLACE INTO site_settings (key, value) VALUES ('booking.max_rooms', ?)").run(bad);
      check(`предел «${bad}» — умолчание, чтение не падает`, DS.getMaxRoomsPerRequest() === siteConfig.booking.maxRoomsPerRequest);
    }
    db.prepare("INSERT OR REPLACE INTO site_settings (key, value) VALUES ('booking.form_mode', ?)").run('"grid"');
    db.prepare("INSERT OR REPLACE INTO site_settings (key, value) VALUES ('booking.form_hidden_categories', ?)").run('["food","нет такой","food",7]');
    const dirty = DS.getBookingFormSettings();
    check("мусор в режиме и списке отброшен", dirty.mode === "list" && JSON.stringify(dirty.hiddenCategories) === '["food"]');
    db.prepare("DELETE FROM site_settings WHERE key LIKE 'booking.%'").run();
    for (const [value, ok] of [[{ maxRooms: 1 }, true], [{ maxRooms: 20 }, true], [{ maxRooms: 0 }, false], [{ maxRooms: 21 }, false], [{ maxRooms: 2.5 }, false], [{ mode: "list" }, true], [{ mode: "grid" }, false], [{ category: "food", shown: false }, true], [{ category: "x", shown: false }, false], [{ maxRooms: 2, mode: "list" }, false], [{}, false]] as const) {
      check(`тело ${JSON.stringify(value)} — ${ok ? "принято" : "отказ"}`, bookingFormSettingsSchema.safeParse(value).success === ok);
    }

    const withCategory = makeService("Проверка: в категории", 300, "once");
    svc.updateService(withCategory, { public: { category: "food" } });
    const noCategory = makeService("Проверка: без категории", 0, "once");
    const inForm = () => DS.listBookingFormServices().map((service) => service.id);
    check("услуга без категории и с ценой 0 — в форме", inForm().includes(noCategory));
    DS.setBookingFormCategoryShown("food", false);
    check("скрыта категория — услуга не в форме", !inForm().includes(withCategory) && inForm().includes(noCategory));
    const hiddenRequest = createRequest({ ...contactFields, guestName: "Скрытая Категория", rooms: [{ roomId: r0.id, guests: 1, children: 0, upsellIds: [withCategory] }] });
    check("скрытие не снимает предложение: заявка с этой услугой принимается", hiddenRequest.ok, JSON.stringify(hiddenRequest));
    DS.setBookingFormMode("categories");
    check("режим не меняет состав", !inForm().includes(withCategory) && DS.getBookingFormSettings().mode === "categories");
    DS.setBookingFormCategoryShown(S.FALLBACK_FORM_CATEGORY, false);
    check("услуга без категории скрыта вместе с группой по умолчанию", !inForm().includes(noCategory));
    DS.setBookingFormCategoryShown("food", true);
    DS.setBookingFormCategoryShown(S.FALLBACK_FORM_CATEGORY, true);
    check("показ возвращает услуги", inForm().includes(withCategory) && inForm().includes(noCategory));
    const offKey = svc.getServiceById(perPerson)!;
    svc.updateService(offKey.id, { isActive: false });
    check("снятая с предложения в форме не показывается", !inForm().includes(offKey.id));
    svc.updateService(offKey.id, { isActive: true });

    const workers = ["hotel", "trip"].map(
      (category) =>
        new Promise<number>((resolve) => {
          const child = spawn(TSX, ["scripts/service-scope-check.ts", `--toggle=${category}`], { env: { ...env }, stdio: "ignore" });
          child.on("exit", (code) => resolve(code ?? 1));
        })
    );
    const codes = await Promise.all(workers);
    const raced = DS.getBookingFormSettings().hiddenCategories;
    check("гонка двух процессов: оба завершились и ни один выбор не потерян", codes.every((code) => code === 0) && raced.includes("hotel") && raced.includes("trip"), `${codes} ${raced}`);
    DS.setBookingFormCategoryShown("hotel", true);
    DS.setBookingFormCategoryShown("trip", true);

    // ── 5. Предел номеров ──
    console.log("\n5. Предел номеров в разборе тела:");
    const body = (count: number) => ({
      checkIn,
      checkOut,
      guestName: "Гость",
      contact: "+7 900 000 00 32",
      rooms: Array.from({ length: count }, () => ({ roomId: r0.id, adults: 1, children: 0 })),
    });
    for (const maxRooms of [1, 2, 8]) {
      check(`предел ${maxRooms}: ${maxRooms} номеров принимается`, parseGuestRequest(body(maxRooms), { maxRooms }).success);
      check(`предел ${maxRooms}: ${maxRooms + 1} — отказ`, !parseGuestRequest(body(maxRooms + 1), { maxRooms }).success);
    }
    check("прежнее тело (один номер) проходит при пределе 1", parseGuestRequest({ checkIn, checkOut, guestName: "Гость", contact: "+7 900 000 00 32", roomId: r0.id, guests: 1 }, { maxRooms: 1 }).success);
    check("администратора предел не ограничивает", parseAdminRequestCreate({ ...body(30), status: "pending" }).success);

    // ── 6. Миграция и откат ──
    console.log("\n6. Миграция и откат:");
    const schemaSql = fs.readFileSync(path.join("lib", "db", "schema.sql"), "utf8");
    const fresh = () => (db.prepare("SELECT id FROM services WHERE booking_scope = 'room' AND id LIKE 'svc_amenity_%' ORDER BY id").pluck().all() as string[]).join(",");
    check(
      "начальные данные: кроватка, доп. место, ранний заезд, поздний выезд — на номер",
      fresh() === ["svc_amenity_baby_cot", "svc_amenity_early_checkin", "svc_amenity_extra_bed", "svc_amenity_late_checkout"].join(","),
      fresh()
    );
    check("начальные данные: остальные услуги переноса без явного выбора", (db.prepare("SELECT COUNT(*) AS n FROM services WHERE id LIKE 'svc_amenity_%' AND booking_scope IS NOT NULL").get() as { n: number }).n === 4);

    db.pragma("wal_checkpoint(TRUNCATE)");
    const oldFile = path.join(workDir, "before-column.db");
    fs.copyFileSync(DB_FILE, oldFile);
    const old = new Database(oldFile);
    old.exec("ALTER TABLE services DROP COLUMN booking_scope");
    const digest = (database: Database.Database) =>
      JSON.stringify(database.prepare("SELECT id, name, price, unit, is_active, sort_order, category_key, representation, public_visible, updated_at FROM services ORDER BY id").all());
    const servicesBefore = digest(old);
    const bookingsBefore = JSON.stringify(old.prepare("SELECT * FROM bookings ORDER BY id").all());
    runMigrations(old, schemaSql);
    const nulls = old.prepare("SELECT COUNT(*) AS n FROM services WHERE booking_scope IS NOT NULL").get() as { n: number };
    check("база без колонки получает её: у всех услуг NULL", nulls.n === 0);
    check("услуги и заявки не изменились", digest(old) === servicesBefore && JSON.stringify(old.prepare("SELECT * FROM bookings ORDER BY id").all()) === bookingsBefore);
    runMigrations(old, schemaSql);
    check("повторная миграция ничего не меняет", digest(old) === servicesBefore);
    handoffServicePublicModel(old);
    check("перенос с меткой существующие услуги не меняет: признаков нет", (old.prepare("SELECT COUNT(*) AS n FROM services WHERE booking_scope IS NOT NULL").get() as { n: number }).n === 0);

    // Старый код: его запросы — без колонки, в том числе смена единицы услуги с выбором
    old.prepare("UPDATE services SET booking_scope = 'request' WHERE id = ?").run(transfer);
    old.prepare(
      `INSERT INTO services (id, name, description, price, unit, is_active, sort_order)
       VALUES ('svc_oldcode', 'Создана старым кодом', '', 100, 'once', 0, 999)`
    ).run();
    check("старый код создаёт услугу: NULL, действует правило", (old.prepare("SELECT booking_scope AS v FROM services WHERE id = 'svc_oldcode'").get() as { v: string | null }).v === null);
    old.prepare("UPDATE services SET unit = 'per_person' WHERE id = ?").run(transfer);
    const leftover = (old.prepare("SELECT unit, booking_scope FROM services WHERE id = ?").get(transfer) as { unit: "per_person"; booking_scope: "request" });
    check("старый код сменил единицу: запись не падает, чтение даёт «на номер»", F.effectiveBookingScope(leftover.unit, leftover.booking_scope) === "room");
    old.close();

    // Три состояния колонки: настоящий код в своём процессе, базу открывает он сам (миграции и переносы — как при запуске)
    type StateResult = {
      column: { notnull_: number; dflt: string | null };
      existing: { id: string; scope: string | null }[];
      newService: { stored: string | null; scope: string };
      activated: boolean;
      toRequest: boolean;
      afterRequest: { stored: string | null; scope: string };
      refusedOk: boolean;
      requestLevel: { id: string; amount: number | null }[];
      editedOk: boolean;
      movedToFirst: boolean;
      afterPerson: { ok: boolean; stored: string | null; scope: string };
      afterOnce: { ok: boolean; stored: string | null; scope: string };
      foreignKeys: number;
    };
    const runState = (file: string): StateResult => {
      const run = spawnSync(TSX, ["scripts/service-scope-check.ts", "--state-worker"], { encoding: "utf-8", env: { ...env, DATABASE_PATH: file }, maxBuffer: 16 * 1024 * 1024 });
      const line = run.stdout.split("\n").find((text) => text.startsWith("RESULT "));
      if (run.status !== 0 || !line) throw new Error(`исполнитель состояния ${file}: код ${run.status}\n${run.stderr.slice(-1500)}`);
      return JSON.parse(line.slice("RESULT ".length)) as StateResult;
    };
    const stateFile = (name: string, prepare: (database: Database.Database) => void) => {
      const file = path.join(workDir, `state-${name}.db`);
      fs.copyFileSync(oldFile, file);
      const database = new Database(file);
      prepare(database);
      database.close();
      return file;
    };
    const scopeSnapshot = (file: string) => {
      const database = new Database(file, { readonly: true });
      const rows = database.prepare("SELECT id, booking_scope AS scope FROM services ORDER BY id").all();
      database.close();
      return JSON.stringify(rows);
    };
    const STATES = [
      {
        name: "колонки нет",
        file: stateFile("absent", (database) => database.exec("ALTER TABLE services DROP COLUMN booking_scope")),
        column: { notnull_: 0, dflt: null },
        newStored: null as string | null,
        newScope: "request",
        existingOk: (rows: StateResult["existing"]) => rows.every((row) => row.scope === null),
      },
      {
        name: "колонка в новом виде",
        file: stateFile("current", (database) => database.prepare("UPDATE services SET booking_scope = 'room' WHERE id = ?").run(transfer)),
        column: { notnull_: 0, dflt: null },
        newStored: null as string | null,
        newScope: "request",
        existingOk: (rows: StateResult["existing"]) => rows.find((row) => row.id === transfer)?.scope === "room",
      },
      {
        name: "колонка от эксперимента (NOT NULL DEFAULT 'room')",
        file: stateFile("legacy", (database) => {
          database.exec("ALTER TABLE services DROP COLUMN booking_scope");
          database.exec("ALTER TABLE services ADD COLUMN booking_scope TEXT NOT NULL DEFAULT 'room'");
          database.prepare("UPDATE services SET booking_scope = 'request' WHERE id = ?").run(parking);
        }),
        column: { notnull_: 1, dflt: "'room'" },
        newStored: "room" as string | null,
        newScope: "room",
        existingOk: (rows: StateResult["existing"]) => rows.find((row) => row.id === parking)?.scope === "request" && rows.filter((row) => row.id !== parking).every((row) => row.scope === "room"),
      },
    ];
    for (const state of STATES) {
      console.log(`  Состояние: ${state.name}`);
      const first = runState(state.file);
      const label = (text: string) => `${state.name}: ${text}`;
      check(label("определение колонки ожидаемое, миграция его не меняет"), JSON.stringify(first.column) === JSON.stringify(state.column), JSON.stringify(first.column));
      check(label("существующие значения не тронуты"), state.existingOk(first.existing), JSON.stringify(first.existing.slice(0, 4)));
      check(label(`новая услуга: в колонке ${state.newStored}, действует «${state.newScope}»`), first.newService.stored === state.newStored && first.newService.scope === state.newScope, JSON.stringify(first.newService));
      check(label("явный выбор «на всю заявку» записывается"), first.activated && first.toRequest && first.afterRequest.stored === "request" && first.afterRequest.scope === "request", JSON.stringify(first.afterRequest));
      check(label("«на всю заявку» у «с человека» — отказ без записи"), first.refusedOk);
      check(label("заявка: услуга показана один раз, отдельной строкой с суммой"), first.requestLevel.length === 1 && first.requestLevel[0].amount === 900, JSON.stringify(first.requestLevel));
      check(label("убрали номер 1: правка принята, услуга на новом первом"), first.editedOk && first.movedToFirst);
      check(label("смена единицы на «с человека» не падает: действует «на номер»"), first.afterPerson.ok && first.afterPerson.scope === "room", JSON.stringify(first.afterPerson));
      check(label("возврат единицы возвращает явный выбор"), first.afterOnce.ok && first.afterOnce.stored === "request" && first.afterOnce.scope === "request", JSON.stringify(first.afterOnce));
      check(label("внешние ключи целы"), first.foreignKeys === 0);
      const snapshot = scopeSnapshot(state.file);
      const second = runState(state.file);
      check(label("повторный запуск: колонка та же, прежние значения те же"), JSON.stringify(second.column) === JSON.stringify(state.column) && JSON.stringify(second.existing) === snapshot, "");
    }

    // Колонка от эксперимента, а разового переноса ещё не было: перенос вставляет услуги без колонки, берётся её умолчание
    const legacyFresh = runState(
      stateFile("legacy-no-marker", (database) => {
        database.exec(
          `ALTER TABLE services DROP COLUMN booking_scope;
           ALTER TABLE services ADD COLUMN booking_scope TEXT NOT NULL DEFAULT 'room';
           DELETE FROM service_facts; DELETE FROM service_media WHERE service_id LIKE 'svc_amenity_%';
           DELETE FROM services WHERE id LIKE 'svc_amenity_%';
           UPDATE services SET public_visible = 0, representation = NULL, key_sort_order = NULL, category_key = NULL, category_sort_order = NULL;
           DELETE FROM legacy_handoff WHERE key = 'service_public_model';`
        );
      })
    );
    const amenities = legacyFresh.existing.filter((row) => row.id.startsWith("svc_amenity_"));
    check("колонка от эксперимента без метки переноса: перенос не падает, все новые услуги «на номер»", amenities.length >= 4 && amenities.every((row) => row.scope === "room"), JSON.stringify(amenities.slice(0, 3)));

    // ── 7. HTTP ──
    http: {
      if (SKIP_HTTP) break http;
      console.log("\n7. HTTP (next dev):");
      const port = await freePort();
      const distDir = path.join("tmp", "race-check", "next");
      const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir };
      delete serverEnv.NODE_OPTIONS;
      const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
      let serverLog = "";
      server = spawn(bin, ["dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true });
      server.stdout?.on("data", (data) => (serverLog += data));
      server.stderr?.on("data", (data) => (serverLog += data));
      const deadline = Date.now() + 120_000;
      let up = false;
      while (Date.now() < deadline && server.exitCode === null && !up) {
        up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((reply) => reply.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      const origin = `http://127.0.0.1:${port}`;
      const json = { "Content-Type": "application/json" };
      const login = await request(port, "POST", "/api/admin/auth/login", { ...json, Origin: origin }, JSON.stringify(ADMIN));
      const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0] ?? "";
      check("вход в админку выполнен", login.status === 200 && cookie.startsWith("admin_session="));
      const settings = (payload: unknown, headers: http.OutgoingHttpHeaders) =>
        request(port, "POST", "/api/admin/services/booking-form-settings", { ...json, ...headers }, JSON.stringify(payload));

      check("настройки без входа — 401", (await settings({ maxRooms: 2 }, { Origin: origin })).status === 401);
      check("настройки с чужого адреса — 403", (await settings({ maxRooms: 2 }, { Cookie: cookie, Origin: "http://evil.example" })).status === 403);
      check("настройки с мусором — 400", (await settings({ maxRooms: 99 }, { Cookie: cookie, Origin: origin })).status === 400);
      const saved = await settings({ maxRooms: 2 }, { Cookie: cookie, Origin: origin });
      check("настройки сохранены — 200", saved.status === 200 && JSON.parse(saved.body).settings.maxRooms === 2, saved.body);

      const consentDocuments = (await import("@/lib/siteDocuments")).getBookingConsentDocuments();
      const acceptedEditions = { booking_terms: consentDocuments?.booking_terms.editionId, consent: consentDocuments?.consent.editionId };
      const guestBody = (count: number, extra: Record<string, string[]> = {}) => ({
        checkIn: shiftDays(hotelToday(), 40),
        checkOut: shiftDays(hotelToday(), 42),
        guestName: "Гость Предела",
        contact: "+7 900 000 00 33",
        contactEmail: "limit@example.com",
        rooms: Array.from({ length: count }, (_, index) => ({ roomId: rooms[index % rooms.length].id, adults: 1, children: 0, upsellIds: extra[index] ?? [] })),
        acceptedEditions,
      });
      const tooMany = await request(port, "POST", "/api/bookings", json, JSON.stringify(guestBody(3)));
      check("заявка сверх предела — 400 invalid_input", tooMany.status === 400 && JSON.parse(tooMany.body).error === "invalid_input", tooMany.body);
      const page = await request(port, "GET", "/booking");
      check("страница заявки открывается", page.status === 200);

      const accepted = await request(port, "POST", "/api/bookings", json, JSON.stringify(guestBody(2, { 0: [transfer] })));
      check("заявка в пределах принята", accepted.status >= 200 && accepted.status < 300, accepted.body);
      const requestRow = db.prepare("SELECT guest_token AS token FROM bookings WHERE guest_name = 'Гость Предела' ORDER BY id LIMIT 1").get() as { token: string };
      const guestPage = await request(port, "GET", `/request/${requestRow.token}`);
      // Только видимая разметка: в <script> Next дублирует данные страницы
      const guestVisible = guestPage.body.replace(/<script[\s\S]*?<\/script>/g, "");
      check("страница гостя: «Для всей заявки» один раз", guestPage.status === 200 && occurrences(guestVisible, "Для всей заявки") === 1, String(occurrences(guestVisible, "Для всей заявки")));
      check("страница гостя: услуга один раз", occurrences(guestVisible, "Проверка: трансфер") === 1, String(occurrences(guestVisible, "Проверка: трансфер")));

      await sleep(1500);
      const mailDir = path.join(workDir, "mail");
      const mails = fs.existsSync(mailDir) ? fs.readdirSync(mailDir) : [];
      const mail = (kind: string, extension: string) => {
        const file = mails.find((name) => name.includes(kind) && name.endsWith(extension));
        return file ? fs.readFileSync(path.join(mailDir, file), "utf8") : undefined;
      };
      const guestText = mail("принята", ".txt");
      const guestHtml = mail("принята", ".html");
      const adminText = mail("новая-заявка", ".txt");
      check("письмо гостю (текст): услуга один раз", guestText !== undefined && occurrences(guestText, "Проверка: трансфер") === 1, mails.join(","));
      check("письмо гостю (HTML): услуга один раз", guestHtml !== undefined && occurrences(guestHtml, "Проверка: трансфер") === 1, mails.join(","));
      check("письмо администратору: услуга один раз", adminText !== undefined && occurrences(adminText, "Проверка: трансфер") === 1, mails.join(","));

      const requestId = db.prepare("SELECT request_id AS id FROM bookings WHERE guest_name = 'Гость Предела' LIMIT 1").get() as { id: number };
      const card = await request(port, "GET", `/admin/bookings/${requestId.id}`, { Cookie: cookie });
      const cardVisible = card.body.replace(/<script[\s\S]*?<\/script>/g, "");
      check("карточка: услуга в «Проживании» и строкой в «Стоимости», у номеров её нет", card.status === 200 && occurrences(cardVisible, "Проверка: трансфер") === 2 && occurrences(cardVisible, "Для всей заявки") === 2, String(occurrences(cardVisible, "Проверка: трансфер")));

      const screen = await request(port, "GET", "/admin/services/booking-form", { Cookie: cookie });
      check("экран «Форма заявки» открывается и показывает настройки", screen.status === 200 && screen.body.includes("Номеров в одной заявке") && screen.body.includes("Как показывать услуги"));
      check("категория на экране — ссылка на вкладку услуги", screen.body.includes("?tab=booking"));
      const tabPage = await request(port, "GET", `/admin/services/${transfer}?tab=booking`, { Cookie: cookie });
      check("редактор на вкладке «В заявке»: пример и подпись категории", tabPage.status === 200 && tabPage.body.includes("На номер — кроватка, ранний заезд; на всю заявку — трансфер, парковка") && tabPage.body.includes("Определяет группу в форме заявки, на странице „Услуги“ не влияет"));
      const shownOrdinary = "svc_amenity_wifi";
      const offered = await request(port, "PATCH", `/api/admin/services/${shownOrdinary}`, { ...json, Cookie: cookie, Origin: origin }, JSON.stringify({ isActive: true, price: 100 }));
      check("обычная показанная предложена в форме", offered.status === 200, offered.body);
      const ordinaryPage = await request(port, "GET", `/admin/services/${shownOrdinary}?tab=booking`, { Cookie: cookie });
      check("показанная обычная: категория только для чтения со ссылкой", ordinaryPage.body.includes("Категория из вкладки „На сайте“") && !ordinaryPage.body.includes("field-form-category"));
      const screenAfter = await request(port, "GET", "/admin/services/booking-form", { Cookie: cookie });
      check("экран: у показанной обычной ссылка на вкладку «На сайте»", screenAfter.body.includes(`/admin/services/${shownOrdinary}?tab=site`));
      const personPage = await request(port, "GET", `/admin/services/${breakfast}?tab=booking`, { Cookie: cookie });
      check("редактор услуги «с человека»: текст вместо выбора", personPage.body.includes("На номер — считается с человека") && !personPage.body.includes("field-booking-scope"));
      check("в журнале сервера нет ошибок", !/⨯|Error:/.test(serverLog), serverLog.slice(-1500));
    }
  } finally {
    if (server?.pid) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // Сервер уже завершился
      }
      await sleep(500);
    }
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) fs.writeFileSync("tsconfig.json", tsconfigBefore);
  }

  console.log("");
  fs.rmSync(workDir, { recursive: true, force: true });
  if (failures.length > 0) {
    console.log(`Провалов: ${failures.length}`);
    for (const failure of failures) console.log(` - ${failure}`);
    process.exit(1);
  }
  console.log("Все проверки пройдены.");
  process.exit(0);
}

(TOGGLE ? toggleWorker(TOGGLE).then(() => process.exit(0)) : STATE_WORKER ? stateWorker().then(() => process.exit(0)) : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
