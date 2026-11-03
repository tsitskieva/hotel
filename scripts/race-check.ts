import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { hashPassword } from "@/lib/auth/password";
import { siteConfig } from "@/config/site.config";
import { bookingWindow } from "@/lib/availability";
import { hotelToday, shiftDays } from "@/lib/dates";
import { findRequestIntegrityIssues } from "@/lib/db/requestIntegrity";
import { requestEditVersion } from "@/lib/requestEditVersion";
import { roomHoldCondition } from "@/lib/roomHold";

/**
 * Проверка гонок в путях, которые начинают держать номер: параллельные и «разрезанные»
 * запросы к настоящим ручкам сайта на последний свободный номер категории. Падает, если
 * номер хоть в одну ночь держат больше записей, чем номеров в категории.
 *
 *   npm run check:race
 *
 * Запускать перед сдачей любой задачи, которая трогает статусы, занятость, удержание,
 * `quoteStay` или ручки `app/api/bookings`, `app/api/admin/bookings/**`, `app/api/admin/rooms/**`.
 *
 * Уменьшение числа номеров категории (задача 20, этап 6) — тоже путь, после которого номер
 * может оказаться перебронирован: заявка на последний номер и уменьшение не должны пройти оба.
 *
 * Попутно, раз сервер уже поднят и категория, созданная в админке, опубликована: её страница
 * открывается по адресу и не падает без фото, удобств, «Главного в номере» и текстов (у неё нет
 * записи в конфиге) — newCategoryPages ниже; с этапа 7 — и с удобствами из каталога через
 * настоящие ручки /api/admin/room-amenities; с этапа 8 — и с «Главным в номере» через
 * PATCH /api/admin/rooms/[id] (без фото, без надзаголовка, скрыт). Обязательна и при правке lib/rooms.ts и компонентов
 * страницы номера и каталога (components/rooms/**, components/rooms-catalog/**).
 *
 * Удаление услуги (задача 20, этап 9): у bookings.upsell_ids нет внешнего ключа на services, и
 * целостность держит только порядок — проверка и удаление услуги одним синхронным куском против
 * проверки услуги и записи заявки. Заявка с сайта и ручная бронь параллельно с удалением, заявка
 * с задержанным телом: ни одна запись не ссылается на удалённую услугу, и хоть одна сторона
 * проходит. Попутно — новая услуга без конфига через настоящие ручки /api/admin/services: в
 * форме заявки и карточкой на /services; без входа ручки услуг — 401. С шага C5 «Страницы услуг» —
 * список «Ещё для вашего комфорта» через настоящие ручки категорий: переименование и выключение
 * категории видны на /services, порядок услуг с устаревшим составом — 409 `stale`.
 *
 * Зачем сервер, а не прямые вызовы. Гонка живёт между `await` внутри ручки: в задаче 6 запись
 * читалась до `await request.json()`, и пока тело запроса шло по сети, два других запроса
 * успевали перенести бронь и занять освободившийся номер. Прямой вызов функций этого окна
 * не воспроизводит — нужен настоящий HTTP с задержанным телом запроса.
 *
 * РАБОЧАЯ БАЗА НЕ ТРОГАЕТСЯ. Копия снимается через `backup()` во временную папку ОС (источник —
 * DATABASE_PATH или data/hotel.db, открывается только на чтение); сервер `next dev` поднимается
 * на свободном порту против копии, с тестовым администратором и одноразовым секретом сессии.
 * Все записи проверки — в окнах через неделю и дальше, внутри горизонта заявки с сайта (задача
 * 11: заявка гостя на +6 лет теперь законно отклоняется). Чтобы не зависеть от данных копии,
 * все записи копии с выездом позже начала окон отменяются до старта сервера (только в копии).
 *
 * ПИСЕМ НЕТ. `MAIL_PREVIEW_DIR` указывает во временную папку: sendMail в этом режиме пишет
 * письма в файлы и до SMTP не доходит. SMTP-переменные дополнительно заменены заведомо
 * нерабочими (домен .invalid) — пустое значение Next перекрыл бы значением из .env.
 *
 * Сервер проверки собирается в свою папку `tmp/race-check/next` (PANORAMA_CHECK_DIST_DIR,
 * next.config.ts): Next 16 не пускает второй `next dev` в ту же папку сборки, а так проверка
 * работает рядом с обычным `npm run dev` и его не трогает.
 *
 * Кроме перебронирования проверяется согласованность заявок (задача 11): после всех сценариев
 * у каждой заявки строки одинаковы по статусу, датам и сроку, у каждой есть первый номер.
 *
 * Заявки на несколько номеров (задача 11, этап 3) — через ручки админки, новым телом: ручная
 * заявка на последние номера, подтверждения и продления заявок, делящих номера, добавление
 * номера, правка состава с задержанным телом, пара категорий, заявка сверх вместимости; правка
 * несёт отпечаток заявки, из которой открыта форма, — две правки из одной формы и правка после
 * чужой правки той же заявки обязаны получить 409 `edit_conflict`. Нужна
 * категория в продаже с двумя номерами и больше (для пары — ещё одна категория); в данных отеля
 * без такой сценарий печатает SKIP с причиной, а в конце — число пропусков. На демо-данных
 * пропусков быть не должно.
 *
 * Заявки на несколько номеров с сайта (задача 11, этап 2) — через POST /api/bookings новым телом:
 * две многономерные заявки на последние номера и заявка из двух категорий против одиночной —
 * проходит ровно одна, отказ — 409 с нехватками (`shortages`) в тех же числах, что и
 * GET /api/availability/stay; удаление услуги ∥ многономерная заявка с сайта. Попутно через
 * настоящие ручки: предел номеров гостя, взрослый в номере, горизонт у гостя и у администратора
 * (ручная заявка и перенос дат правкой), ответ ручки наличия до и после заявки.
 *
 * Параметры: --rounds=N — повторов каждого параллельного сценария (по умолчанию 10). Окна должны
 * поместиться в горизонт гостя (около 360 окон): при слишком большом N проверка останавливается
 * с объяснением.
 */

const ROUNDS = Number(process.argv.find((a) => a.startsWith("--rounds="))?.slice(9) ?? 10);
const SOURCE = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-race-check-"));
const COPY = path.join(WORK_DIR, "race.db");
const ADMIN = { email: "race-check@example.com", password: randomBytes(12).toString("hex") };
/** Срок удержания заведомо в прошлом — «заявка отпустила номер» */
const EXPIRED = "2000-01-01 00:00:00";

let server: ChildProcess | null = null;
let serverLog = "";
let port = 0;
let cookie = "";
let db: Database.Database;

// ── HTTP ──────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  json: Record<string, unknown>;
}

/** Действующие редакции: без них ручка гостя отказывает раньше всех проверок занятости. Читаются после подъёма сервера (main) */
let acceptedEditions: { booking_terms: number; consent: number } | null = null;

function open(method: string, url: string, body: unknown) {
  const payload = JSON.stringify(url === "/api/bookings" ? { ...(body as object), acceptedEditions } : (body ?? {}));
  let resolveReply!: (r: Reply) => void;
  let rejectReply!: (e: Error) => void;
  const reply = new Promise<Reply>((ok, fail) => {
    resolveReply = ok;
    rejectReply = fail;
  });
  const req = http.request(
    {
      host: "127.0.0.1",
      port,
      method,
      path: url,
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload),
        ...(cookie ? { cookie } : {}),
      },
    },
    (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        const setCookie = res.headers["set-cookie"];
        if (setCookie) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
        let json: Record<string, unknown> = {};
        try {
          json = JSON.parse(data);
        } catch {
          json = { raw: data.slice(0, 200) };
        }
        resolveReply({ status: res.statusCode ?? 0, json });
      });
    }
  );
  req.on("error", rejectReply);
  return { req, payload, reply };
}

function request(method: string, url: string, body?: unknown): Promise<Reply> {
  const { req, payload, reply } = open(method, url, body);
  req.end(payload);
  return reply;
}

/** Заголовки уходят сразу, тело — по команде: ручка успевает начать работу и ждёт тело */
function delayedRequest(method: string, url: string, body: unknown) {
  const { req, payload, reply } = open(method, url, body);
  req.flushHeaders();
  return {
    send(): Promise<Reply> {
      req.end(payload);
      return reply;
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Сервер на копии базы ──────────────────────────────────────────────────────

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port: found } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(found));
    });
    probe.on("error", reject);
  });
}

async function startServer(): Promise<void> {
  port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: COPY,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: "race-check@example.com",
    MAIL_PREVIEW_DIR: path.join(WORK_DIR, "mail"),
    SMTP_HOST: "smtp.race-check.invalid",
    SMTP_USER: "race-check",
    SMTP_PASS: "race-check",
    PUBLIC_SITE_URL: `http://127.0.0.1:${port}`,
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: path.join("tmp", "race-check", "next"),
  };
  const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
  server = spawn(bin, ["dev", "-p", String(port), "-H", "127.0.0.1"], { env, detached: true });
  server.stdout?.on("data", (d) => (serverLog += d));
  server.stderr?.on("data", (d) => (serverLog += d));

  // «Ready» печатается раньше, чем Next проверяет, не занята ли папка сборки другим сервером, —
  // поэтому готовность подтверждается ответом на запрос, а не строкой в журнале
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline && server.exitCode === null) {
    if (/Ready in/.test(serverLog)) {
      const alive = await request("GET", "/robots.txt").then((r) => r.status === 200, () => false);
      if (alive && server.exitCode === null) return;
    }
    await sleep(500);
  }
  const hint = /already running/i.test(serverLog)
    ? "\nВ папке tmp/race-check/next уже работает сервер проверки — дождитесь его или остановите."
    : "";
  throw new Error(`Сервер проверки не поднялся.${hint}\n--- журнал сервера ---\n${serverLog.slice(-2000)}`);
}

function stopServer(): void {
  if (server?.pid && server.exitCode === null) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      // уже завершился
    }
  }
}

// ── Данные проверки ───────────────────────────────────────────────────────────

/**
 * Категория в продаже с наименьшим числом номеров: последний номер занимается быстрее всего.
 * Из room_categories — того, что читает сервер (копия к этому моменту поднята, см. main).
 */
function pickRoom(): { id: string; units: number } {
  const room = db
    .prepare(
      `SELECT id, units_count FROM room_categories
       WHERE status = 'published' AND is_active = 1
       ORDER BY units_count, sort_order, id LIMIT 1`
    )
    .get() as { id: string; units_count: number } | undefined;
  if (!room) throw new Error("Нет ни одной категории в продаже — проверять нечего.");
  return { id: room.id, units: room.units_count };
}

let ROOM = { id: "", units: 0 };

/** Категории в продаже, по возрастанию числа номеров — из room_categories, как читает сервер */
function activeRooms(): { id: string; units: number; capacity: number }[] {
  return db
    .prepare(
      `SELECT id, units_count AS units, capacity FROM room_categories
       WHERE status = 'published' AND is_active = 1
       ORDER BY units_count, sort_order, id`
    )
    .all() as { id: string; units: number; capacity: number }[];
}

/** Категория для заявок на несколько номеров: наименьшая, где номеров не меньше двух */
let MULTI: { id: string; units: number } | null = null;
/** Вторая категория для заявки из двух категорий */
let PAIR: [{ id: string; units: number }, { id: string; units: number }] | null = null;

/**
 * Окна по две ночи подряд, начиная через неделю, каждое — своё: сценарии не мешают друг другу
 * (выезд одного окна — заезд следующего, общих ночей нет). Внутри горизонта заявки с сайта:
 * за ним POST /api/bookings отвечает beyond_horizon, и сценарии с гостем стали бы пустыми.
 * Неделя — запас для продления удержания (extendBody: +2 дня, не дальше дня заезда).
 */
const BASE = shiftDays(hotelToday(), 7);
const HORIZON = bookingWindow().notAfter;
let windowIndex = 0;
function nextWindow(): { checkIn: string; checkOut: string; nights: string[] } {
  const checkIn = shiftDays(BASE, windowIndex * 2);
  windowIndex++;
  const checkOut = shiftDays(checkIn, 2);
  if (checkOut > HORIZON) {
    throw new Error(`Окна проверки вышли за горизонт заявки с сайта (${HORIZON}) — уменьшите --rounds.`);
  }
  return { checkIn, checkOut, nights: [checkIn, shiftDays(checkIn, 1)] };
}
type Window = ReturnType<typeof nextWindow>;

let phoneSeq = 0;
function stay(w: Window, name: string, roomId = ROOM.id) {
  phoneSeq = (phoneSeq + 1) % 100;
  return {
    roomId,
    checkIn: w.checkIn,
    checkOut: w.checkOut,
    guests: 1,
    upsellIds: [],
    guestName: `Проверка гонки: ${name}`,
    contact: `+7 900 000 01 ${String(phoneSeq).padStart(2, "0")}`,
  };
}

async function createRecord(status: "pending" | "confirmed", w: Window, name: string): Promise<number> {
  const r = await request("POST", "/api/admin/bookings", { ...stay(w, name), status });
  const booking = r.json.booking as { id: number } | undefined;
  if (r.status !== 201 || !booking) {
    throw new Error(`Подготовка: не создана запись «${name}» (${r.status} ${JSON.stringify(r.json)})`);
  }
  return booking.id;
}

/** Занять все номера окна, кроме одного */
async function fillAllButOne(w: Window): Promise<void> {
  for (let i = 0; i < ROOM.units - 1; i++) await createRecord("confirmed", w, `занято ${i + 1}`);
}

async function expiredRequest(w: Window, name: string): Promise<number> {
  const id = await createRecord("pending", w, name);
  db.prepare("UPDATE bookings SET hold_until = ? WHERE id = ?").run(EXPIRED, id);
  return id;
}

function holders(night: string, roomId = ROOM.id): number {
  const hold = roomHoldCondition(new Date());
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookings WHERE room_id = ? AND check_in <= ? AND check_out > ? AND ${hold.sql}`
      )
      .get(roomId, night, night, ...hold.params) as { n: number }
  ).n;
}

/** Тело заявки новым видом: номера списком (задача 11) */
function roomsBody(w: Window, name: string, roomIds: string[]) {
  const { checkIn, checkOut, guestName, contact } = stay(w, name);
  return { checkIn, checkOut, guestName, contact, rooms: roomIds.map((roomId) => ({ roomId, adults: 1, children: 0, upsellIds: [] })) };
}

/** Ручная заявка на несколько номеров через ручку админки; id — номер заявки */
async function createRequestOf(status: "pending" | "confirmed", w: Window, name: string, roomIds: string[]): Promise<number> {
  const r = await request("POST", "/api/admin/bookings", { ...roomsBody(w, name, roomIds), status });
  const booking = r.json.booking as { id: number } | undefined;
  if (r.status !== 201 || !booking) {
    throw new Error(`Подготовка: не создана заявка «${name}» (${r.status} ${JSON.stringify(r.json)})`);
  }
  return booking.id;
}

/** Занять `count` номеров категории в окне подтверждёнными бронями */
async function fillCategory(w: Window, roomId: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const r = await request("POST", "/api/admin/bookings", { ...stay(w, `занято ${i + 1}`, roomId), status: "confirmed" });
    if (r.status !== 201) throw new Error(`Подготовка: не занят номер ${roomId} (${r.status} ${JSON.stringify(r.json)})`);
  }
}

/** Строки заявки по порядку: id и категория — для тела правки с rowId */
function requestRows(requestId: number): { id: number; room_id: string }[] {
  return db.prepare("SELECT id, room_id FROM bookings WHERE request_id = ? ORDER BY id").all(requestId) as {
    id: number;
    room_id: string;
  }[];
}

/**
 * Отпечаток заявки, как его берёт только что открытая форма «Изменить данные» (задача 11, этап 3):
 * без него новое тело правки не пройдёт разбор, и сценарий молча стал бы пустым
 */
function editVersion(requestId: number) {
  const rows = db
    .prepare(
      `SELECT id, room_id, guests, children, upsell_ids, check_in, check_out, guest_name, contact, contact_email
       FROM bookings WHERE request_id = ? ORDER BY id`
    )
    .all(requestId) as {
    id: number;
    room_id: string;
    guests: number;
    children: number | null;
    upsell_ids: string;
    check_in: string;
    check_out: string;
    guest_name: string;
    contact: string;
    contact_email: string | null;
  }[];
  const [anchor] = rows;
  return requestEditVersion(
    {
      checkIn: anchor.check_in,
      checkOut: anchor.check_out,
      guestName: anchor.guest_name,
      contact: anchor.contact,
      contactEmail: anchor.contact_email,
    },
    rows.map((row) => ({
      id: row.id,
      roomId: row.room_id,
      guests: row.guests,
      children: row.children,
      upsellIds: JSON.parse(row.upsell_ids) as string[],
    }))
  );
}

/** Правка заявки новым телом: её номера как есть (по одному взрослому), отпечаток — сейчас */
function compositionEdit(requestId: number, w: Window, guestName: string, extraRoomIds: string[] = []) {
  return {
    type: "details",
    ...roomsBody(w, guestName, []),
    expectedVersion: editVersion(requestId),
    rooms: [
      ...requestRows(requestId).map((row) => ({ rowId: row.id, roomId: row.room_id, adults: 1, children: 0, upsellIds: [] })),
      ...extraRoomIds.map((roomId) => ({ roomId, adults: 1, children: 0, upsellIds: [] })),
    ],
  };
}

function expireRequest(requestId: number): void {
  db.prepare("UPDATE bookings SET hold_until = ? WHERE request_id = ?").run(EXPIRED, requestId);
}

// ── Учёт результатов ──────────────────────────────────────────────────────────

const failures: string[] = [];

function checkWindow(scenario: string, w: Window, categories: { id: string; units: number }[] = [ROOM]): boolean {
  let ok = true;
  for (const category of categories) {
    for (const night of w.nights) {
      const n = holders(night, category.id);
      if (n > category.units) {
        ok = false;
        failures.push(`${scenario}: в ночь ${night} номера «${category.id}» держат ${n} записей при ${category.units} номерах`);
      }
    }
  }
  return ok;
}

const skipped: string[] = [];
function skip(name: string, reason: string): void {
  skipped.push(name);
  console.log(`  SKIP  ${name}: ${reason}`);
}

function expectStatus(scenario: string, what: string, r: Reply, status: number): void {
  if (r.status !== status) {
    failures.push(`${scenario}: подготовка «${what}» — ${r.status} ${JSON.stringify(r.json)}, ожидался ${status}`);
  }
}

const extendBody = (expectedHoldUntil: string | null) => ({
  type: "extend_hold",
  date: shiftDays(hotelToday(), 2),
  time: "21:00",
  expectedHoldUntil,
});
const guestBody = (w: Window, name: string) => stay(w, name);
/** То же самое новым телом (задача 11): номера списком, ровно один */
function guestRoomsBody(w: Window, name: string) {
  const { roomId, guests, upsellIds, ...rest } = stay(w, name);
  return { ...rest, rooms: [{ roomId, adults: guests, children: 0, upsellIds }] };
}

// ── Сценарии ─────────────────────────────────────────────────────────────────

/** Подтверждение, пока тело идёт по сети: заявку переносят, освободившийся номер занимают */
async function stalledConfirm(): Promise<void> {
  const name = "Подтверждение с задержанным телом";
  const from = nextWindow();
  const to = nextWindow();
  await fillAllButOne(to);
  const x = await expiredRequest(from, "X");

  const a = delayedRequest("PATCH", `/api/admin/bookings/${x}`, { type: "status", status: "confirmed" });
  await sleep(700);
  expectStatus(name, "перенос X", await request("PATCH", `/api/admin/bookings/${x}`, { type: "details", ...stay(to, "X") }), 200);
  expectStatus(name, "последний номер другому", await request("POST", "/api/admin/bookings", { ...stay(to, "C"), status: "confirmed" }), 201);
  const result = await a.send();
  const ok = checkWindow(name, to);
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ответ ${result.status}${result.json.error ? ` ${result.json.error}` : ""}`);
}

/** Правка с прежними датами, пока тело идёт по сети: бронь переносят, её место занимают */
async function stalledDetails(): Promise<void> {
  const name = "Правка с задержанным телом";
  const here = nextWindow();
  const there = nextWindow();
  await fillAllButOne(here);
  const y = await createRecord("confirmed", here, "Y");

  const a = delayedRequest("PATCH", `/api/admin/bookings/${y}`, { type: "details", ...stay(here, "Y, имя поправлено") });
  await sleep(700);
  expectStatus(name, "перенос Y", await request("PATCH", `/api/admin/bookings/${y}`, { type: "details", ...stay(there, "Y") }), 200);
  expectStatus(name, "освободившийся номер другому", await request("POST", "/api/admin/bookings", { ...stay(here, "C"), status: "confirmed" }), 201);
  const result = await a.send();
  const ok = checkWindow(name, here);
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ответ ${result.status}${result.json.error ? ` ${result.json.error}` : ""}`);
}

/**
 * Отказ по заявке (задача 10), пока тело идёт по сети, заявку подтверждают. Отказ обязан
 * получить понятный отказ по статусу, а не закрыть уже подтверждённую бронь.
 */
async function stalledDecline(): Promise<void> {
  const name = "Отклонение с задержанным телом";
  const w = nextWindow();
  await fillAllButOne(w);
  const x = await createRecord("pending", w, "X");

  const a = delayedRequest("PATCH", `/api/admin/bookings/${x}`, { type: "status", status: "declined" });
  await sleep(700);
  expectStatus(name, "подтверждение X", await request("PATCH", `/api/admin/bookings/${x}`, { type: "status", status: "confirmed" }), 200);
  const result = await a.send();
  const status = recordStatus(x);
  let ok = checkWindow(name, w);
  if (result.status !== 409 || status !== "confirmed") {
    ok = false;
    failures.push(`${name}: отказ ответил ${result.status}, запись в статусе ${status} — ожидались 409 и confirmed`);
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ответ ${result.status}${result.json.error ? ` ${result.json.error}` : ""}`);
}

/**
 * Отклонение ∥ подтверждение одной заявки, держащей последний номер, ROUNDS раз (задача 10).
 * Выигрывает ровно один; победил отказ — номер правда свободен и ручная бронь на него проходит,
 * победило подтверждение — не проходит.
 */
async function declineVsConfirm(): Promise<void> {
  const name = "Отклонение ∥ подтверждение";
  let ok = true;
  const wins = { declined: 0, confirmed: 0 };
  for (let i = 0; i < ROUNDS; i++) {
    const w = nextWindow();
    await fillAllButOne(w);
    const x = await createRecord("pending", w, "X");
    const calls = [
      () => request("PATCH", `/api/admin/bookings/${x}`, { type: "status", status: "declined" }),
      () => request("PATCH", `/api/admin/bookings/${x}`, { type: "status", status: "confirmed" }),
    ];
    if (i % 2) calls.reverse();
    const replies = await Promise.all(calls.map((call) => call()));
    const won = replies.filter((r) => r.status < 300).length;
    const status = recordStatus(x);
    if (won !== 1 || (status !== "declined" && status !== "confirmed")) {
      ok = false;
      failures.push(`${name}: прошло запросов ${won}, запись в статусе ${status} — ожидался ровно один`);
      continue;
    }
    wins[status]++;
    const manual = await request("POST", "/api/admin/bookings", { ...stay(w, "после разбора"), status: "confirmed" });
    const expected = status === "declined" ? 201 : 409;
    if (manual.status !== expected) {
      ok = false;
      failures.push(`${name}: после «${status}» ручная бронь на последний номер — ${manual.status}, ожидался ${expected}`);
    }
    if (!checkWindow(name, w)) ok = false;
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: отказ ${wins.declined}×, подтверждение ${wins.confirmed}×`);
}

function recordStatus(id: number): string | undefined {
  return (db.prepare("SELECT status FROM bookings WHERE id = ?").get(id) as { status: string } | undefined)?.status;
}

/**
 * Параллельные запросы на последний номер, ROUNDS раз. Кроме перебронирования ловит и пустую
 * проверку: если ни разу ничего не прошло, сценарий ничего не доказал.
 */
async function parallel(name: string, round: (w: Window) => Promise<Array<() => Promise<Reply>>>): Promise<void> {
  let ok = true;
  let successes = 0;
  const outcomes = new Map<string, number>();
  for (let i = 0; i < ROUNDS; i++) {
    const w = nextWindow();
    await fillAllButOne(w);
    const calls = await round(w);
    if (i % 2) calls.reverse();
    const replies = await Promise.all(calls.map((call) => call()));
    const won = replies.filter((r) => r.status < 300).length;
    successes += won;
    const key = replies.map((r) => r.status).sort().join("+");
    outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
    if (!checkWindow(name, w)) ok = false;
  }
  if (successes === 0) {
    ok = false;
    failures.push(`${name}: ни один запрос не прошёл — проверка пустая, подготовка сломана`);
  }
  const summary = [...outcomes].map(([k, n]) => `${n}×(${k})`).join(", ");
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ${summary}`);
}

/**
 * Уменьшение числа номеров ∥ заявка на последний номер (задача 20, этап 6). Своя категория на
 * два номера, созданная через ручки админки: у категорий из базы копии загрузка от прошлых
 * сценариев не даёт уменьшать вовсе, и гонки бы не было. В каждом раунде один номер занят,
 * заявка с сайта берёт второй, а админка уменьшает до одного — пройти может только одно. После
 * раунда записи окна закрываются и номеров снова два. Отдельно — уменьшение с задержанным телом:
 * пока оно идёт, заявка занимает номер, и уменьшение обязано это увидеть.
 */
async function unitsReduction(): Promise<void> {
  const name = "Уменьшение номеров ∥ заявка с сайта";
  const created = await request("POST", "/api/admin/rooms", { name: "Проверка гонки: номера" });
  const id = (created.json.category as { id: string } | undefined)?.id;
  if (created.status !== 201 || !id) throw new Error(`Подготовка: категория не создана (${created.status} ${JSON.stringify(created.json)})`);
  // Площадь и кровать с задачи 11 не поля категории, а характеристики карточки — для публикации не нужны
  const ready = { pricePerNight: 1000, capacity: 2, unitsCount: 2 };
  expectStatus(name, "заполнить категорию", await request("PATCH", `/api/admin/rooms/${id}`, ready), 200);
  expectStatus(name, "опубликовать", await request("POST", `/api/admin/rooms/${id}/publish`), 200);

  const units = () => (db.prepare("SELECT units_count AS n FROM room_categories WHERE id = ?").get(id) as { n: number }).n;
  const hold = () => roomHoldCondition(new Date());
  const load = (night: string) =>
    (
      db
        .prepare(`SELECT COUNT(*) AS n FROM bookings WHERE room_id = ? AND check_in <= ? AND check_out > ? AND ${hold().sql}`)
        .get(id, night, night, ...hold().params) as { n: number }
    ).n;
  let ok = true;
  const overbooked = (w: Window, label: string) => {
    for (const night of w.nights) {
      if (load(night) > units()) {
        ok = false;
        failures.push(`${label}: в ночь ${night} номер держат ${load(night)} записей при ${units()} номерах`);
      }
    }
  };
  const take = (w: Window, who: string, status?: "confirmed") =>
    status
      ? request("POST", "/api/admin/bookings", { ...stay(w, who), roomId: id, status })
      : request("POST", "/api/bookings", { ...stay(w, who), roomId: id });
  const reset = async (w: Window) => {
    db.prepare("UPDATE bookings SET status = 'cancelled' WHERE room_id = ? AND check_in = ?").run(id, w.checkIn);
    expectStatus(name, "вернуть два номера", await request("PATCH", `/api/admin/rooms/${id}`, { unitsCount: 2 }), 200);
  };

  const won = { guest: 0, reduce: 0, both: 0 };
  for (let i = 0; i < ROUNDS; i++) {
    const w = nextWindow();
    expectStatus(name, "занять один номер", await take(w, "занято", "confirmed"), 201);
    const calls = [() => take(w, "гость"), () => request("PATCH", `/api/admin/rooms/${id}`, { unitsCount: 1 })];
    if (i % 2) calls.reverse();
    const replies = await Promise.all(calls.map((call) => call()));
    const guest = (i % 2 ? replies[1] : replies[0])!.status < 300;
    const reduce = (i % 2 ? replies[0] : replies[1])!.status < 300;
    if (guest && reduce) won.both++;
    else if (guest) won.guest++;
    else if (reduce) won.reduce++;
    overbooked(w, name);
    await reset(w);
  }
  if (won.both > 0) {
    ok = false;
    failures.push(`${name}: заявка и уменьшение прошли оба ${won.both}×`);
  }
  if (won.guest + won.reduce === 0) {
    ok = false;
    failures.push(`${name}: ни один запрос не прошёл — проверка пустая, подготовка сломана`);
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: заявка ${won.guest}×, уменьшение ${won.reduce}×, оба ${won.both}×`);

  const stalledName = "Уменьшение номеров с задержанным телом";
  const w = nextWindow();
  expectStatus(stalledName, "занять один номер", await take(w, "занято", "confirmed"), 201);
  const stalled = delayedRequest("PATCH", `/api/admin/rooms/${id}`, { unitsCount: 1 });
  await sleep(300);
  const guest = await take(w, "гость");
  const reduced = await stalled.send();
  const stalledOk = guest.status < 300 && reduced.status === 409 && reduced.json.error === "units_conflict";
  if (!stalledOk) failures.push(`${stalledName}: заявка ${guest.status}, уменьшение ${reduced.status} ${JSON.stringify(reduced.json)}`);
  overbooked(w, stalledName);
  console.log(`  ${stalledOk ? "PASS" : "FAIL"}  ${stalledName}: заявка ${guest.status}, уменьшение ${reduced.status}`);
  await reset(w);

  // Зеркально: заявка ждёт тело, пока уменьшение проходит, — и обязана увидеть один номер
  const mirrorName = "Заявка с задержанным телом ∥ уменьшение";
  const v = nextWindow();
  expectStatus(mirrorName, "занять один номер", await take(v, "занято", "confirmed"), 201);
  const waiting = delayedRequest("POST", "/api/bookings", { ...stay(v, "гость"), roomId: id });
  await sleep(300);
  const reducedFirst = await request("PATCH", `/api/admin/rooms/${id}`, { unitsCount: 1 });
  const late = await waiting.send();
  const mirrorOk = reducedFirst.status === 200 && late.status === 409 && late.json.error === "unavailable";
  if (!mirrorOk) failures.push(`${mirrorName}: уменьшение ${reducedFirst.status}, заявка ${late.status} ${JSON.stringify(late.json)}`);
  overbooked(v, mirrorName);
  console.log(`  ${mirrorOk ? "PASS" : "FAIL"}  ${mirrorName}: уменьшение ${reducedFirst.status}, заявка ${late.status}`);
  await reset(v);
}

/** Записи, которые ссылаются на услугу, которой нет */
function danglingServiceRefs(): number[] {
  return (
    db
      .prepare(
        `SELECT DISTINCT b.id FROM bookings b, json_each(b.upsell_ids) AS j
         WHERE j.value NOT IN (SELECT id FROM services)`
      )
      .all() as { id: number }[]
  ).map((r) => r.id);
}

/** Услуга, которую можно удалить: новая, включённая в форму заявки, без истории */
async function bookableService(name: string): Promise<string> {
  const created = await request("POST", "/api/admin/services", { name, price: 100, unit: "once" });
  const id = (created.json.service as { id: string } | undefined)?.id;
  if (created.status !== 201 || !id) throw new Error(`Подготовка: услуга не создана (${created.status} ${JSON.stringify(created.json)})`);
  const on = await request("PATCH", `/api/admin/services/${id}`, { isActive: true });
  if (on.status !== 200) throw new Error(`Подготовка: услуга не включена (${on.status} ${JSON.stringify(on.json)})`);
  return id;
}

async function serviceDeletion(): Promise<void> {
  const before = new Set(danglingServiceRefs());
  const name = "Удаление услуги ∥ заявка с сайта ∥ ручная бронь";
  const won = { bookings: 0, deleted: 0, both: 0 };
  let ok = true;
  for (let i = 0; i < ROUNDS; i++) {
    const service = await bookableService(`Проверка гонки: услуга ${i}`);
    const w = nextWindow();
    const book = () =>
      Promise.all([
        request("POST", "/api/bookings", { ...stay(w, "гость"), upsellIds: [service] }),
        request("POST", "/api/admin/bookings", { ...stay(nextWindow(), "ручная"), upsellIds: [service], status: "confirmed" }),
      ]);
    // Кто стартует первым и с каким сдвигом — по кругу: записи приходят и до, и во время, и
    // после удаления. Окно, которое ловит проверка, — запись, пришедшая, пока удаление между
    // своей проверкой истории и самим удалением
    const offset = (i % 5) * 25;
    let removedReply: Promise<Reply>;
    let bookings: Promise<Reply[]>;
    if (i % 2 === 0) {
      removedReply = request("DELETE", `/api/admin/services/${service}`);
      await sleep(offset);
      bookings = book();
    } else {
      bookings = book();
      await sleep(offset);
      removedReply = request("DELETE", `/api/admin/services/${service}`);
    }
    const [[guest, manual], removed] = await Promise.all([bookings, removedReply]);
    const booked = (guest.status < 300 ? 1 : 0) + (manual.status < 300 ? 1 : 0);
    const deleted = removed.status === 200;
    if (booked > 0 && deleted) won.both++;
    else if (deleted) won.deleted++;
    else if (booked > 0) won.bookings++;
    // Отказы — только названные: удалить нельзя из-за истории, заявке — услуги нет
    for (const [who, r, allowed] of [
      ["заявка", guest, "unknown_service"],
      ["бронь", manual, "unknown_service"],
      ["удаление", removed, "has_history"],
    ] as const) {
      if (r.status >= 300 && r.json.error !== allowed) {
        ok = false;
        failures.push(`${name}: ${who} — ${r.status} ${JSON.stringify(r.json)}`);
      }
    }
  }
  const dangling = danglingServiceRefs().filter((id) => !before.has(id));
  if (dangling.length > 0 || won.both > 0) {
    ok = false;
    failures.push(`${name}: записи со ссылкой на удалённую услугу: ${dangling.join(", ") || "—"}; заявка и удаление прошли оба ${won.both}×`);
  }
  if (won.bookings + won.deleted === 0) {
    ok = false;
    failures.push(`${name}: ни одна сторона не прошла — проверка пустая, подготовка сломана`);
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: записи ${won.bookings}×, удаление ${won.deleted}×, оба ${won.both}×`);

  // Заявка ждёт тело, пока услугу удаляют: проверка услуги — после чтения тела, услуги уже нет
  const stalledName = "Заявка с задержанным телом ∥ удаление услуги";
  const service = await bookableService("Проверка гонки: услуга с задержкой");
  const waiting = delayedRequest("POST", "/api/bookings", { ...stay(nextWindow(), "гость"), upsellIds: [service] });
  await sleep(300);
  const removed = await request("DELETE", `/api/admin/services/${service}`);
  const late = await waiting.send();
  const stalledOk = removed.status === 200 && late.status === 400 && late.json.error === "unknown_service" && danglingServiceRefs().every((id) => before.has(id));
  if (!stalledOk) failures.push(`${stalledName}: удаление ${removed.status}, заявка ${late.status} ${JSON.stringify(late.json)}`);
  console.log(`  ${stalledOk ? "PASS" : "FAIL"}  ${stalledName}: удаление ${removed.status}, заявка ${late.status}`);

  // Зеркально: удаление после записанной заявки — отказ, история цела
  const mirrorName = "Заявка ∥ удаление с опозданием";
  const kept = await bookableService("Проверка гонки: услуга в заявке");
  const booked = await request("POST", "/api/bookings", { ...stay(nextWindow(), "гость"), upsellIds: [kept] });
  const refused = await request("DELETE", `/api/admin/services/${kept}`);
  const mirrorOk = booked.status === 200 && refused.status === 409 && refused.json.error === "has_history";
  if (!mirrorOk) failures.push(`${mirrorName}: заявка ${booked.status}, удаление ${refused.status} ${JSON.stringify(refused.json)}`);
  console.log(`  ${mirrorOk ? "PASS" : "FAIL"}  ${mirrorName}: заявка ${booked.status}, удаление ${refused.status}`);
}

/**
 * Новая услуга без конфига через настоящие ручки: форма заявки и ключевая карточка на /services
 * (состав блока — ручкой key-composition, шаг C4); без входа — 401
 */
async function newServicePages(): Promise<void> {
  const name = "Новая услуга без конфига";
  const title = "Проверка гонки: поздний выезд";
  const id = await bookableService(title);
  const text = "Освободим номер позже — по предварительной договорённости.";
  const texts = await request("PATCH", `/api/admin/services/${id}`, {
    showcase: { displayName: "Поздний выезд для проверки", detailDescription: text, cardStatus: "on_request" },
  });
  // Фото — фикстурой в копии базы: загрузки фото ещё нет, а ключевой без фото нельзя
  db.prepare("INSERT OR IGNORE INTO service_media (service_id, media_id, sort_order) VALUES (?, (SELECT id FROM media ORDER BY id LIMIT 1), 0)").run(id);
  const current = (
    db.prepare("SELECT id FROM services WHERE public_visible = 1 AND representation = 'key' ORDER BY key_sort_order, id").all() as { id: string }[]
  ).map((r) => r.id);
  const shown = await request("PUT", "/api/admin/services/key-composition", {
    // Первые три нынешние и новая (при 0–1 нынешних состав из одной-двух — тогда отказ виден в отчёте)
    ids: [...current.slice(0, 3), id],
    expected: current,
  });
  const noText = await request("PATCH", `/api/admin/services/${id}`, { showcase: { detailDescription: null } });
  const services = await page("/services");
  const home = await page("/");
  const problems: string[] = [];
  if (texts.status !== 200) problems.push(`тексты ${texts.status} ${JSON.stringify(texts.json)}`);
  if (shown.status !== 200) problems.push(`состав блока ${shown.status} ${JSON.stringify(shown.json)}`);
  if (noText.status !== 400 || noText.json.error !== "key_teaser_required") problems.push(`очистка текста: ${noText.status} ${JSON.stringify(noText.json)}`);
  if (services.status !== 200 || !services.html.includes("Поздний выезд для проверки") || !services.html.includes(text)) {
    problems.push(`/services ${services.status}: карточки нет`);
  }
  if (home.status !== 200 || !home.html.includes(title)) problems.push(`главная ${home.status}: услуги нет в форме заявки`);

  // Без входа — 401 у каждой ручки услуг
  const saved = cookie;
  cookie = "";
  try {
    for (const [method, url, body] of [
      ["GET", "/api/admin/services", undefined],
      ["POST", "/api/admin/services", { name: "x", price: 1, unit: "once" }],
      ["PATCH", `/api/admin/services/${id}`, { isActive: false }],
      ["DELETE", `/api/admin/services/${id}`, undefined],
      ["PUT", "/api/admin/services/order", { ids: [] }],
      ["PUT", "/api/admin/services/key-composition", { ids: [], expected: [] }],
      ["PUT", "/api/admin/services/categories", { keys: [] }],
      ["PATCH", "/api/admin/services/categories/trip", { enabled: false }],
      ["PUT", "/api/admin/services/categories/trip/services", { ids: [] }],
    ] as const) {
      const r = await request(method, url, body);
      if (r.status !== 401) problems.push(`${method} ${url} без входа — ${r.status}`);
    }
  } finally {
    cookie = saved;
  }
  if (problems.length > 0) failures.push(`${name}: ${problems.join("; ")}`);
  console.log(`  ${problems.length === 0 ? "PASS" : "FAIL"}  ${name}: в форме заявки и карточкой на /services; без входа — 401`);
}

/**
 * «Ещё для вашего комфорта» через настоящие ручки (шаг C5): своё название категории — на
 * /services; выключенная категория пропадает вместе с услугами и возвращается; порядок услуг в
 * категории с устаревшим составом — 409 `stale`, с верным — 200
 */
async function ordinaryCatalogRoutes(): Promise<void> {
  const name = "«Ещё для вашего комфорта» через ручки";
  const problems: string[] = [];
  const rows = db
    .prepare(
      `SELECT id, name, display_name, category_key FROM services
       WHERE public_visible = 1 AND representation = 'ordinary' AND category_key IS NOT NULL ORDER BY category_key, category_sort_order`
    )
    .all() as { id: string; name: string; display_name: string | null; category_key: string }[];
  const category = rows[0]?.category_key;
  if (!category) {
    failures.push(`${name}: в копии базы нет показанных обычных услуг — проверять нечего`);
    console.log(`  FAIL  ${name}: нет обычных услуг`);
    return;
  }
  const inCategory = rows.filter((r) => r.category_key === category);
  const label = `Проверка гонки: категория ${category}`;
  const renamed = await request("PATCH", `/api/admin/services/categories/${category}`, { name: label });
  const withName = await page("/services");
  if (renamed.status !== 200 || !withName.html.includes(label)) problems.push(`переименование ${renamed.status}: на /services названия нет`);

  const off = await request("PATCH", `/api/admin/services/categories/${category}`, { enabled: false });
  const without = await page("/services");
  const service = inCategory[0]!.display_name ?? inCategory[0]!.name;
  if (off.status !== 200 || without.html.includes(label)) problems.push(`выключение ${off.status}: категория осталась на /services`);
  const on = await request("PATCH", `/api/admin/services/categories/${category}`, { enabled: true, name: null });
  const back = await page("/services");
  if (on.status !== 200 || !back.html.includes(service)) problems.push(`включение ${on.status}: услуги «${service}» нет на /services`);

  const ids = inCategory.map((r) => r.id);
  const stale = await request("PUT", `/api/admin/services/categories/${category}/services`, { ids: ids.slice(1) });
  if (stale.status !== 409 || stale.json.error !== "stale") problems.push(`устаревший состав: ${stale.status} ${JSON.stringify(stale.json)}`);
  const reordered = await request("PUT", `/api/admin/services/categories/${category}/services`, { ids: [...ids].reverse() });
  if (reordered.status !== 200) problems.push(`порядок: ${reordered.status} ${JSON.stringify(reordered.json)}`);

  if (problems.length > 0) failures.push(`${name}: ${problems.join("; ")}`);
  console.log(`  ${problems.length === 0 ? "PASS" : "FAIL"}  ${name}: название, выключение и возврат, порядок и stale`);
}

/** Страница целиком: статус и HTML (request() разбирает ответ как JSON) */
function page(url: string): Promise<{ status: number; html: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path: url, headers: cookie ? { cookie } : {} }, (res) => {
        let html = "";
        res.on("data", (chunk) => (html += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, html }));
      })
      .on("error", reject);
  });
}

/**
 * Опубликованная категория без записи в конфиге (задача 20, этап 6): страница по её адресу
 * отвечает 200, вместо фото — заглушка, блоков удобств и «Главного в номере» нет, каталог и
 * главная тоже открываются, в журнале сервера при этом нет ошибок. Категория — та, что создал
 * unitsReduction: у неё нет ни фото, ни удобств, ни одного необязательного текста.
 *
 * У неё id (room_…) не равен адресу — у категорий из конфига они совпадают, и ссылка по id
 * выглядела рабочей (ошибка ручной приёмки этапа 6: каталог вёл на /rooms/<id>). Поэтому здесь
 * же: публичные ссылки каталога, главной и «Других номеров» ведут на адрес, а не на id; по id
 * страницы нет; бронь и доступность — по id, а адрес как id не принимается.
 */
async function newCategoryPages(): Promise<void> {
  const name = "Страница новой категории";
  const row = db
    .prepare("SELECT id, slug, name FROM room_categories WHERE name = 'Проверка гонки: номера' AND status = 'published' AND is_active = 1")
    .get() as { id: string; slug: string; name: string } | undefined;
  if (!row) {
    failures.push(`${name}: нет опубликованной категории из сценария числа номеров — проверять нечего`);
    console.log(`  FAIL  ${name}: категории нет`);
    return;
  }
  // На главной — первые три из рекомендаций: новая категория встаёт первой
  const published = (db.prepare("SELECT id FROM room_categories WHERE status = 'published' ORDER BY sort_order, id").all() as { id: string }[]).map((r) => r.id);
  expectStatus(name, "первой в рекомендациях", await request("PUT", "/api/admin/rooms/order", { list: "recommended", ids: [row.id, ...published.filter((id) => id !== row.id)] }), 200);
  const other = db
    .prepare("SELECT slug FROM room_categories WHERE status = 'published' AND is_active = 1 AND id != ? ORDER BY sort_order, id LIMIT 1")
    .get(row.id) as { slug: string } | undefined;

  const logFrom = serverLog.length;
  const room = await page(`/rooms/${row.slug}`);
  const catalog = await page("/rooms");
  const home = await page("/");
  const otherRoom = other ? await page(`/rooms/${other.slug}`) : { status: 0, html: "" };
  const byId = await page(`/rooms/${row.id}`);
  const availabilityById = await request("GET", `/api/availability?roomId=${encodeURIComponent(row.id)}`);
  const availabilityBySlug = await request("GET", `/api/availability?roomId=${encodeURIComponent(row.slug)}`);
  const w = nextWindow();
  const bookedBySlug = await request("POST", "/api/bookings", { ...stay(w, "адрес вместо id"), roomId: row.slug });
  const markupOf = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
  const linksSlug = (html: string) => markupOf(html).includes(`href="/rooms/${row.slug}`);
  const linksId = (html: string) => markupOf(html).includes(`/rooms/${row.id}`);
  const errors = serverLog
    .slice(logFrom)
    .split("\n")
    .filter((line) => /⨯|Error|не показана/.test(line));
  // Только разметка: в <script> лежат данные всех номеров для клиентского каталога, включая
  // «Главное в номере» старых категорий
  const markup = markupOf(room.html);
  const problems = [
    room.status !== 200 && `страница ${room.status}`,
    !markup.includes(row.name) && "на странице нет названия",
    !markup.includes("/images/rooms/placeholder.svg") && "нет заглушки фото",
    markup.includes("Все фото") && "счётчик «Все фото» у заглушки",
    markup.includes("В номере есть всё необходимое") && "пустой блок удобств",
    markup.includes("ГЛАВНОЕ В НОМЕРЕ") && "блок «Главное в номере»",
    (catalog.status !== 200 || !catalog.html.includes(row.name)) && `каталог ${catalog.status} без категории`,
    home.status !== 200 && `главная ${home.status}`,
    (!linksSlug(catalog.html) || linksId(catalog.html)) && "каталог: ссылка на страницу не по адресу",
    (!linksSlug(home.html) || linksId(home.html)) && "главная: ссылка на страницу не по адресу",
    (otherRoom.status !== 200 || !linksSlug(otherRoom.html) || linksId(otherRoom.html)) && `«Другие номера» (${other?.slug}): ссылка не по адресу`,
    byId.status !== 404 && `по id (/rooms/${row.id}) — ${byId.status}, а не 404`,
    availabilityById.status !== 200 && `доступность по id — ${availabilityById.status}`,
    availabilityBySlug.status === 200 && "доступность принимает адрес вместо id",
    (bookedBySlug.status < 300 || bookedBySlug.json.error !== "unknown_room") && `заявка с адресом вместо id — ${bookedBySlug.status} ${JSON.stringify(bookedBySlug.json)}`,
    errors.length > 0 && `журнал сервера: ${errors.slice(0, 3).join(" | ")}`,
  ].filter(Boolean);
  for (const problem of problems) failures.push(`${name}: ${problem}`);
  console.log(
    `  ${problems.length === 0 ? "PASS" : "FAIL"}  ${name}: /rooms/${row.slug} ${room.status}, каталог ${catalog.status}, главная ${home.status}, «Другие номера» ${otherRoom.status}, по id ${byId.status}`
  );
  await newCategoryAmenities(row);
  await newCategoryFeature(row);
}

/**
 * «Главное в номере» категории из админки (задача 20, этап 8) через настоящую ручку: показ без
 * текста — отказ; блок без фото — на странице только текст; без надзаголовка — без его строки;
 * скрытый — блока нет; длинный заголовок и запрос без входа — отказ.
 */
async function newCategoryFeature(row: { id: string; slug: string }): Promise<void> {
  const name = "«Главное в номере» новой категории";
  const heading = "Проверка гонки: главное";
  const text = "Текст блока без фото";
  const markupOf = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
  const logFrom = serverLog.length;
  const incomplete = await request("PATCH", `/api/admin/rooms/${row.id}`, { feature: { enabled: true, heading } });
  const tooLong = await request("PATCH", `/api/admin/rooms/${row.id}`, { feature: { heading: "х".repeat(121) } });
  const shown = await request("PATCH", `/api/admin/rooms/${row.id}`, { feature: { enabled: true, eyebrow: "Главное в номере", heading, text } });
  const withFeature = markupOf((await page(`/rooms/${row.slug}`)).html);
  const noEyebrow = await request("PATCH", `/api/admin/rooms/${row.id}`, { feature: { eyebrow: "" } });
  const withoutEyebrow = markupOf((await page(`/rooms/${row.slug}`)).html);
  const hidden = await request("PATCH", `/api/admin/rooms/${row.id}`, { feature: { enabled: false } });
  const withoutFeature = markupOf((await page(`/rooms/${row.slug}`)).html);
  const kept = db.prepare("SELECT feature_heading AS heading, feature_text AS text, feature_media_id AS media FROM room_categories WHERE id = ?").get(row.id) as {
    heading: string | null;
    text: string | null;
    media: number | null;
  };
  const anonymous = await new Promise<number>((resolve, reject) => {
    http
      .request({ host: "127.0.0.1", port, path: `/api/admin/rooms/${row.id}`, method: "PATCH", headers: { "Content-Type": "application/json" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
      .on("error", reject)
      .end(JSON.stringify({ feature: { enabled: true } }));
  });
  const errors = serverLog
    .slice(logFrom)
    .split("\n")
    .filter((line) => /⨯|Error|не показано/.test(line));
  const problems = [
    (incomplete.status !== 400 || incomplete.json.error !== "feature_incomplete") && `показ без текста — ${incomplete.status} ${JSON.stringify(incomplete.json)}`,
    (tooLong.status !== 400 || tooLong.json.error !== "invalid_input") && `заголовок длиннее предела — ${tooLong.status}`,
    shown.status !== 200 && `блок без фото — ${shown.status} ${JSON.stringify(shown.json)}`,
    (!withFeature.includes(heading) || !withFeature.includes(text) || !withFeature.includes("Главное в номере")) && "блока без фото нет на странице",
    withFeature.includes(`alt="${heading}"`) && "у блока без фото есть изображение",
    noEyebrow.status !== 200 && `пустой надзаголовок — ${noEyebrow.status}`,
    (!withoutEyebrow.includes(heading) || withoutEyebrow.includes("Главное в номере")) && "без надзаголовка: блок пропал или строка надзаголовка осталась",
    hidden.status !== 200 && `скрыть — ${hidden.status}`,
    withoutFeature.includes(heading) && "скрытый блок на странице",
    (kept.heading !== heading || kept.text !== text || kept.media !== null) && `скрытый блок не сохранил тексты: ${JSON.stringify(kept)}`,
    anonymous !== 401 && `без входа — ${anonymous}, а не 401`,
    errors.length > 0 && `журнал сервера: ${errors.slice(0, 3).join(" | ")}`,
  ].filter(Boolean);
  for (const problem of problems) failures.push(`${name}: ${problem}`);
  console.log(
    `  ${problems.length === 0 ? "PASS" : "FAIL"}  ${name}: без текста ${incomplete.status}, без фото ${shown.status}, без надзаголовка ${noEyebrow.status}, скрыть ${hidden.status}, без входа ${anonymous}`
  );
}

/**
 * Удобства категории из админки (задача 20, этап 7) через настоящие ручки: новое удобство в
 * каталоге, выбор у категории — на странице блок ровно с одной группой; выбранное не удаляется;
 * снятое — удаляется, и блок исчезает.
 */
async function newCategoryAmenities(row: { id: string; slug: string }): Promise<void> {
  const name = "Удобства новой категории";
  const amenity = "Проверка гонки: сейф";
  const markupOf = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
  const created = await request("POST", "/api/admin/room-amenities", { name: amenity, group: "service" });
  const id = (created.json.amenity as { id?: number } | undefined)?.id;
  const duplicate = await request("POST", "/api/admin/room-amenities", { name: ` ${amenity.toLocaleUpperCase("ru-RU")} `, group: "tech" });
  const chosen = await request("PATCH", `/api/admin/rooms/${row.id}`, { amenityIds: id ? [id] : [] });
  const withAmenity = markupOf((await page(`/rooms/${row.slug}`)).html);
  const blocked = await request("DELETE", `/api/admin/room-amenities/${id}`);
  const cleared = await request("PATCH", `/api/admin/rooms/${row.id}`, { amenityIds: [] });
  const removed = await request("DELETE", `/api/admin/room-amenities/${id}`);
  const without = markupOf((await page(`/rooms/${row.slug}`)).html);
  const anonymous = await new Promise<number>((resolve, reject) => {
    http
      .request({ host: "127.0.0.1", port, path: "/api/admin/room-amenities", method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
      .on("error", reject)
      .end(JSON.stringify({ name: "Без входа", group: "tech" }));
  });
  const problems = [
    (created.status !== 201 || !id) && `создание — ${created.status} ${JSON.stringify(created.json)}`,
    (duplicate.status !== 409 || duplicate.json.error !== "name_taken") && `дубль без учёта регистра — ${duplicate.status} ${JSON.stringify(duplicate.json)}`,
    chosen.status !== 200 && `выбор у категории — ${chosen.status} ${JSON.stringify(chosen.json)}`,
    !withAmenity.includes("В номере есть всё необходимое") && "блока удобств нет после выбора",
    !withAmenity.includes(amenity) && "выбранного удобства нет на странице",
    (withAmenity.match(/<h3[^>]*>[^<]*<\/h3>/g) ?? []).filter((h) => /Комфорт|Ванная комната|Технологии|Сервис/.test(h)).length !== 1 &&
      "групп на странице не одна",
    (blocked.status !== 409 || blocked.json.error !== "in_use") && `удаление выбранного — ${blocked.status} ${JSON.stringify(blocked.json)}`,
    cleared.status !== 200 && `снятие у категории — ${cleared.status}`,
    removed.status !== 200 && `удаление снятого — ${removed.status} ${JSON.stringify(removed.json)}`,
    without.includes("В номере есть всё необходимое") && "блок удобств остался без удобств",
    anonymous !== 401 && `без входа — ${anonymous}, а не 401`,
  ].filter(Boolean);
  for (const problem of problems) failures.push(`${name}: ${problem}`);
  console.log(`  ${problems.length === 0 ? "PASS" : "FAIL"}  ${name}: создание ${created.status}, выбор ${chosen.status}, удаление выбранного ${blocked.status}, снятого ${removed.status}`);
}

interface Call {
  method: string;
  url: string;
  body: unknown;
}

/**
 * Как parallel, но окно готовит сам сценарий (занимает нужные категории) и проверка
 * перебронирования — по его категориям. Ровно один победитель в каждом раунде: запросы
 * сценариев вместе просят больше номеров, чем свободно.
 *
 * Запросы уходят заголовками заранее, тела — в одном такте, по очереди, в каждом втором раунде
 * в обратном порядке. Иначе у ручек разная дорога до записи (ручка админки сначала проверяет
 * сессию), и одна сторона выигрывала бы всегда — путь, где побеждает другая, не проверялся бы.
 */
async function parallelOwn(
  name: string,
  categories: { id: string; units: number }[],
  round: (w: Window) => Promise<Call[]>,
  /** Своя проверка раунда после ответов (в порядке сценария): текст провала или null */
  verify?: (replies: Reply[]) => string | null
): Promise<void> {
  let ok = true;
  let successes = 0;
  const outcomes = new Map<string, number>();
  for (let i = 0; i < ROUNDS; i++) {
    const w = nextWindow();
    const calls = (await round(w)).map((call) => delayedRequest(call.method, call.url, call.body));
    await sleep(300);
    // Каждый второй раунд тела уходят в обратном порядке; в сводке — статусы в порядке
    // сценария, чтобы было видно, кто из них побеждал
    const order = calls.map((_, index) => index);
    if (i % 2) order.reverse();
    const pending = order.map((index) => calls[index].send());
    const sent = await Promise.all(pending);
    const replies = calls.map((_, index) => sent[order.indexOf(index)]);
    const won = replies.filter((r) => r.status < 300).length;
    successes += won;
    const key = replies.map((r) => r.status).join(" / ");
    outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
    if (won !== 1) {
      ok = false;
      failures.push(`${name}: прошло запросов ${won} (${key}) — ожидался ровно один`);
    }
    if (!checkWindow(name, w, categories)) ok = false;
    const problem = verify?.(replies);
    if (problem) {
      ok = false;
      failures.push(`${name}: ${problem}`);
    }
  }
  if (successes === 0) {
    ok = false;
    failures.push(`${name}: ни один запрос не прошёл — проверка пустая, подготовка сломана`);
  }
  const summary = [...outcomes].map(([k, n]) => `${n}×(${k})`).join(", ");
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ${summary}`);
}

/**
 * Правка состава, пока тело идёт по сети (задача 11, этап 3): форма открыта сейчас (отпечаток
 * свежий) и переносит заявку на два номера на даты, где их пока ровно два свободных; пока тело
 * идёт, один из них занимает другая бронь. Обязан быть отказ по занятости (`unavailable`), а не
 * заявка поверх чужой брони: занятость проверяется после чтения тела, в одной транзакции с
 * записью. Отпечаток здесь не мешает — заявку никто не менял, — поэтому проверяется именно
 * занятость.
 */
async function stalledComposition(): Promise<void> {
  const name = "Правка состава с задержанным телом";
  if (!MULTI) return skip(name, "нет категории в продаже с двумя номерами и больше");
  const M = MULTI;
  const here = nextWindow();
  const there = nextWindow();
  const y = await createRequestOf("confirmed", here, "Y", [M.id, M.id]);
  await fillCategory(there, M.id, M.units - 2);

  const a = delayedRequest("PATCH", `/api/admin/bookings/${y}`, compositionEdit(y, there, "Y"));
  await sleep(700);
  expectStatus(
    name,
    "свободный номер другому",
    await request("POST", "/api/admin/bookings", { ...roomsBody(there, "C", [M.id]), status: "confirmed" }),
    201
  );
  const result = await a.send();
  let ok = checkWindow(name, here, [M]) && checkWindow(name, there, [M]);
  if (result.status !== 409 || result.json.error !== "unavailable") {
    ok = false;
    failures.push(`${name}: задержанная правка ответила ${result.status} ${String(result.json.error)}, ожидался 409 unavailable`);
  }
  const stayed = db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE request_id = ? AND check_in = ?").get(y, here.checkIn) as { n: number };
  if (stayed.n !== 2) {
    ok = false;
    failures.push(`${name}: у заявки на прежних датах ${stayed.n} номеров из 2`);
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ответ ${result.status}${result.json.error ? ` ${result.json.error}` : ""}`);
}

/**
 * Правка из формы, открытой до чужой правки той же заявки, пока тело идёт по сети (задача 11,
 * этап 3): отпечаток сверяется с тем, что лежит в базе к моменту записи, а не к моменту, когда
 * пришли заголовки. Обязан быть 409 `edit_conflict`, и данные чужой правки целы.
 */
async function stalledStaleForm(): Promise<void> {
  const name = "Правка из устаревшей формы с задержанным телом";
  if (!MULTI) return skip(name, "нет категории в продаже с двумя номерами и больше");
  const M = MULTI;
  const w = nextWindow();
  const y = await createRequestOf("confirmed", w, "Y", [M.id]);

  const a = delayedRequest("PATCH", `/api/admin/bookings/${y}`, compositionEdit(y, w, "Y, имя из первого окна"));
  await sleep(700);
  expectStatus(name, "второе окно добавило номер", await request("PATCH", `/api/admin/bookings/${y}`, compositionEdit(y, w, "Y", [M.id])), 200);
  const result = await a.send();
  let ok = checkWindow(name, w, [M]);
  if (result.status !== 409 || result.json.error !== "edit_conflict") {
    ok = false;
    failures.push(`${name}: задержанная правка ответила ${result.status} ${String(result.json.error)}, ожидался 409 edit_conflict`);
  }
  const rows = db.prepare("SELECT guest_name FROM bookings WHERE request_id = ?").all(y) as { guest_name: string }[];
  if (rows.length !== 2 || rows.some((row) => row.guest_name.endsWith("Y, имя из первого окна"))) {
    ok = false;
    failures.push(`${name}: правка второго окна затёрта — номеров ${rows.length}, имена ${rows.map((r) => r.guest_name).join(", ")}`);
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: ответ ${result.status}${result.json.error ? ` ${result.json.error}` : ""}`);
}

async function multiRoomScenarios(): Promise<void> {
  if (!MULTI) {
    for (const name of [
      "Ручная заявка на 2 номера ∥ заявка с сайта",
      "Подтверждение двух заявок, делящих номера",
      "Добавление номера ∥ заявка с сайта",
      "Продление заявки на 2 номера ∥ подтверждение другой",
      "Две правки из одной открытой формы",
    ]) {
      skip(name, "нет категории в продаже с двумя номерами и больше");
    }
  } else {
    const M = MULTI;
    await parallelOwn("Ручная заявка на 2 номера ∥ заявка с сайта", [M], async (w) => {
      await fillCategory(w, M.id, M.units - 2);
      return [
        { method: "POST", url: "/api/admin/bookings", body: { ...roomsBody(w, "группа", [M.id, M.id]), status: "confirmed" } },
        { method: "POST", url: "/api/bookings", body: stay(w, "гость", M.id) },
      ];
    });
    await parallelOwn("Подтверждение двух заявок, делящих номера", [M], async (w) => {
      await fillCategory(w, M.id, M.units - 2);
      const a = await createRequestOf("pending", w, "A", [M.id, M.id]);
      expireRequest(a);
      const b = await createRequestOf("pending", w, "B", [M.id, M.id]);
      expireRequest(b);
      return [
        { method: "PATCH", url: `/api/admin/bookings/${a}`, body: { type: "status", status: "confirmed" } },
        { method: "PATCH", url: `/api/admin/bookings/${b}`, body: { type: "status", status: "confirmed" } },
      ];
    });
    await parallelOwn("Добавление номера ∥ заявка с сайта", [M], async (w) => {
      await fillCategory(w, M.id, M.units - 2);
      const r = await createRequestOf("confirmed", w, "R", [M.id]);
      return [
        { method: "PATCH", url: `/api/admin/bookings/${r}`, body: compositionEdit(r, w, "R", [M.id]) },
        { method: "POST", url: "/api/bookings", body: stay(w, "гость", M.id) },
      ];
    });
    await parallelOwn("Продление заявки на 2 номера ∥ подтверждение другой", [M], async (w) => {
      await fillCategory(w, M.id, M.units - 2);
      const a = await createRequestOf("pending", w, "A", [M.id, M.id]);
      expireRequest(a);
      const b = await createRequestOf("pending", w, "B", [M.id, M.id]);
      expireRequest(b);
      return [
        { method: "PATCH", url: `/api/admin/bookings/${a}`, body: extendBody(EXPIRED) },
        { method: "PATCH", url: `/api/admin/bookings/${b}`, body: { type: "status", status: "confirmed" } },
      ];
    });
  }

  if (MULTI) {
    // Два окна открыли форму одной заявки и сохраняют одновременно: одно добавляет номер,
    // другое правит имя. Сохраниться обязано ровно одно; второе — 409 edit_conflict, и в базе
    // ровно то, что сохранил победитель, а не смесь
    const M = MULTI;
    let y = 0;
    await parallelOwn(
      "Две правки из одной открытой формы",
      [M],
      async (w) => {
        y = await createRequestOf("confirmed", w, "Y", [M.id]);
        return [
          { method: "PATCH", url: `/api/admin/bookings/${y}`, body: compositionEdit(y, w, "Y", [M.id]) },
          { method: "PATCH", url: `/api/admin/bookings/${y}`, body: compositionEdit(y, w, "Y, имя поправлено") },
        ];
      },
      (replies) => {
        const loser = replies.find((r) => r.status >= 300);
        if (loser && (loser.status !== 409 || loser.json.error !== "edit_conflict")) {
          return `проигравшая правка ответила ${loser.status} ${String(loser.json.error)}, ожидался 409 edit_conflict`;
        }
        const rows = db.prepare("SELECT guest_name FROM bookings WHERE request_id = ?").all(y) as { guest_name: string }[];
        const addWon = replies[0].status < 300;
        // stay() приписывает к имени «Проверка гонки: »
        const expected = addWon ? { n: 2, name: "Проверка гонки: Y" } : { n: 1, name: "Проверка гонки: Y, имя поправлено" };
        return rows.length === expected.n && rows.every((row) => row.guest_name === expected.name)
          ? null
          : `в базе не то, что сохранил победитель: номеров ${rows.length}, имена ${rows.map((r) => r.guest_name).join(", ")}`;
      }
    );
  }

  const pairName = "Заявка из двух категорий на последние номера ∥ заявка с сайта";
  if (!PAIR) {
    skip(pairName, "в продаже меньше двух категорий");
  } else {
    const [P, Q] = PAIR;
    await parallelOwn(pairName, [P, Q], async (w) => {
      await fillCategory(w, P.id, P.units - 1);
      await fillCategory(w, Q.id, Q.units - 1);
      return [
        { method: "POST", url: "/api/admin/bookings", body: { ...roomsBody(w, "пара", [P.id, Q.id]), status: "confirmed" } },
        { method: "POST", url: "/api/bookings", body: stay(w, "гость", Q.id) },
      ];
    });
  }

  // Найдено на этапе 1: у заявки гостей больше, чем теперь вмещает категория, — подтверждение
  // останавливалось на вместимости и занятость не проверяло
  await parallelOwn("Подтверждение заявки сверх вместимости ∥ заявка с сайта", [ROOM], async (w) => {
    await fillAllButOne(w);
    const b = await expiredRequest(w, "B, гостей больше вместимости");
    const capacity = activeRooms().find((r) => r.id === ROOM.id)!.capacity;
    db.prepare("UPDATE bookings SET guests = ? WHERE request_id = ?").run(capacity + 1, b);
    return [
      { method: "POST", url: "/api/bookings", body: guestBody(w, "гость") },
      { method: "PATCH", url: `/api/admin/bookings/${b}`, body: { type: "status", status: "confirmed" } },
    ];
  });
}

// ── Заявки на несколько номеров с сайта (задача 11, этап 2) ───────────────────

/** Тело заявки с сайта новым видом: номера списком, по одному взрослому, услуги — у каждого */
function guestRequestBody(w: Window, name: string, roomIds: string[], upsellIds: string[] = []) {
  const body = roomsBody(w, name, roomIds);
  return { ...body, rooms: body.rooms.map((room) => ({ ...room, upsellIds })) };
}

/** Отказ по занятости называет ровно эти нехватки — в числах ручки наличия */
function expectShortages(reply: Reply | undefined, expected: { roomId: string; need: number; free: number }[]): string | null {
  if (!reply) return null;
  const got = JSON.stringify(reply.json.shortages ?? null);
  return reply.status === 409 && reply.json.error === "unavailable" && got === JSON.stringify(expected)
    ? null
    : `отказ ${reply.status} ${String(reply.json.error)}, нехватки ${got} — ждали 409 unavailable ${JSON.stringify(expected)}`;
}

async function guestMultiRoomScenarios(): Promise<void> {
  const twoName = "Две заявки с сайта на 2 номера на последние два";
  if (!MULTI) {
    skip(twoName, "нет категории в продаже с двумя номерами и больше");
  } else {
    const M = MULTI;
    await parallelOwn(
      twoName,
      [M],
      async (w) => {
        await fillCategory(w, M.id, M.units - 2);
        return [
          { method: "POST", url: "/api/bookings", body: guestRequestBody(w, "группа 1", [M.id, M.id]) },
          { method: "POST", url: "/api/bookings", body: guestRequestBody(w, "группа 2", [M.id, M.id]) },
        ];
      },
      (replies) => expectShortages(replies.find((r) => r.status >= 300), [{ roomId: M.id, need: 2, free: 0 }])
    );
  }

  const pairName = "Заявка с сайта из двух категорий ∥ заявка с сайта на последний номер";
  if (!PAIR) {
    skip(pairName, "в продаже меньше двух категорий");
  } else {
    const [P, Q] = PAIR;
    await parallelOwn(
      pairName,
      [P, Q],
      async (w) => {
        await fillCategory(w, P.id, P.units - 1);
        await fillCategory(w, Q.id, Q.units - 1);
        return [
          { method: "POST", url: "/api/bookings", body: guestRequestBody(w, "пара", [P.id, Q.id]) },
          { method: "POST", url: "/api/bookings", body: guestRequestBody(w, "гость", [Q.id]) },
        ];
      },
      // Проиграла пара — не хватило только Q; проиграл одиночный — тоже Q
      (replies) => expectShortages(replies.find((r) => r.status >= 300), [{ roomId: Q.id, need: 1, free: 0 }])
    );
  }

  await guestServiceDeletion();
  await guestRequestLimits();
}

/** Удаление услуги ∥ многономерная заявка с сайта, где услуга выбрана в двух номерах */
async function guestServiceDeletion(): Promise<void> {
  const name = "Удаление услуги ∥ заявка с сайта на 2 номера";
  const roomIds = MULTI ? [MULTI.id, MULTI.id] : PAIR ? PAIR.map((r) => r.id) : null;
  if (!roomIds) {
    skip(name, "нет двух свободных номеров: категории с двумя номерами или двух категорий");
    return;
  }
  const before = new Set(danglingServiceRefs());
  const won = { booking: 0, deleted: 0, both: 0 };
  let ok = true;
  for (let i = 0; i < ROUNDS; i++) {
    const service = await bookableService(`Проверка гонки: услуга заявки ${i}`);
    const body = guestRequestBody(nextWindow(), "группа с услугой", roomIds, [service]);
    const offset = (i % 5) * 25;
    let removedReply: Promise<Reply>;
    let bookedReply: Promise<Reply>;
    if (i % 2 === 0) {
      removedReply = request("DELETE", `/api/admin/services/${service}`);
      await sleep(offset);
      bookedReply = request("POST", "/api/bookings", body);
    } else {
      bookedReply = request("POST", "/api/bookings", body);
      await sleep(offset);
      removedReply = request("DELETE", `/api/admin/services/${service}`);
    }
    const [booked, removed] = await Promise.all([bookedReply, removedReply]);
    const isBooked = booked.status < 300;
    const deleted = removed.status === 200;
    if (isBooked && deleted) won.both++;
    else if (deleted) won.deleted++;
    else if (isBooked) won.booking++;
    for (const [who, r, allowed] of [
      ["заявка", booked, "unknown_service"],
      ["удаление", removed, "has_history"],
    ] as const) {
      if (r.status >= 300 && r.json.error !== allowed) {
        ok = false;
        failures.push(`${name}: ${who} — ${r.status} ${JSON.stringify(r.json)}`);
      }
    }
  }
  const dangling = danglingServiceRefs().filter((id) => !before.has(id));
  if (dangling.length > 0 || won.both > 0) {
    ok = false;
    failures.push(`${name}: записи со ссылкой на удалённую услугу: ${dangling.join(", ") || "—"}; заявка и удаление прошли оба ${won.both}×`);
  }
  if (won.booking + won.deleted === 0) {
    ok = false;
    failures.push(`${name}: ни одна сторона не прошла — проверка пустая, подготовка сломана`);
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}: заявка ${won.booking}×, удаление ${won.deleted}×, оба ${won.both}×`);
}

/** Наличие по категориям как его видит сервер — тем же запросом, что страница заявки */
async function stayAvailability(w: { checkIn: string; checkOut: string }): Promise<Reply> {
  return request("GET", `/api/availability/stay?checkIn=${w.checkIn}&checkOut=${w.checkOut}`);
}

/**
 * Не гонки, а границы через настоящие ручки: предел номеров и взрослый в номере у гостя, горизонт
 * у гостя и администратора, ручка наличия до и после заявки.
 */
async function guestRequestLimits(): Promise<void> {
  const name = "Границы заявки с сайта через ручки";
  const problems: string[] = [];
  const expect = (what: string, ok: boolean, r: Reply) => {
    if (!ok) problems.push(`${what}: ${r.status} ${JSON.stringify(r.json)}`);
  };
  const max = siteConfig.booking.maxRoomsPerRequest;
  const category = activeRooms().reduce((a, b) => (b.units > a.units ? b : a));

  const w = nextWindow();
  const ids = (n: number) => Array.from({ length: n }, () => category.id);
  const six = await request("POST", "/api/bookings", guestRequestBody(w, "сверх предела", ids(max + 1)));
  expect(`${max + 1} номеров с сайта — 400 invalid_input`, six.status === 400 && six.json.error === "invalid_input", six);
  const childOnly = guestRequestBody(w, "без взрослого", [category.id]);
  childOnly.rooms[0] = { ...childOnly.rooms[0], adults: 0, children: 1 };
  const noAdult = await request("POST", "/api/bookings", childOnly);
  expect("номер без взрослого с сайта — 400", noAdult.status === 400 && noAdult.json.error === "invalid_input", noAdult);
  const adminNoAdult = await request("POST", "/api/admin/bookings", { ...childOnly, status: "confirmed" });
  expect("номер без взрослого у администратора — принят", adminNoAdult.status === 201, adminNoAdult);

  // Наличие до и после: заявка на min(свободно, предел) номеров уменьшает «свободно» ровно на столько
  const v = nextWindow();
  const before = await stayAvailability(v);
  const listed = (before.json.rooms as { roomId: string; units: number; free: number }[] | undefined) ?? [];
  const free = listed.find((r) => r.roomId === category.id)?.free;
  expect(
    "ручка наличия: все категории в продаже, свободно = всего",
    before.status === 200 &&
      JSON.stringify(listed.map((r) => r.roomId).sort()) === JSON.stringify(activeRooms().map((r) => r.id).sort()) &&
      listed.every((r) => r.free === r.units),
    before
  );
  const take = Math.min(free ?? 0, max);
  const booked = await request("POST", "/api/bookings", guestRequestBody(v, "группа", ids(take)));
  expect(`заявка с сайта на ${take} номеров — принята, roomsCount = ${take}`, booked.status === 200 && booked.json.roomsCount === take, booked);
  const after = await stayAvailability(v);
  const freeAfter = (after.json.rooms as { roomId: string; free: number }[] | undefined)?.find((r) => r.roomId === category.id)?.free;
  expect(`после заявки свободно ${(free ?? 0) - take}`, freeAfter === (free ?? 0) - take, after);

  // Горизонт: последний допустимый выезд проходит, на день дальше — отказ.
  // Окна у горизонта своими записями копии не заняты: всё позже BASE отменено при подготовке
  const edge = { checkIn: shiftDays(HORIZON, -2), checkOut: HORIZON };
  const beyond = { checkIn: shiftDays(HORIZON, -1), checkOut: shiftDays(HORIZON, 1), nights: [] };
  const edgeReply = await request("POST", "/api/bookings", { ...guestRequestBody({ ...edge, nights: [] }, "у горизонта", [category.id]) });
  expect("выезд в последний день горизонта — принято", edgeReply.status === 200, edgeReply);
  const beyondReply = await request("POST", "/api/bookings", guestRequestBody(beyond, "за горизонтом", [category.id]));
  expect("выезд за горизонтом с сайта — 400 beyond_horizon", beyondReply.status === 400 && beyondReply.json.error === "beyond_horizon", beyondReply);
  const beyondAvailability = await stayAvailability(beyond);
  expect("ручка наличия за горизонтом — 400 beyond_horizon", beyondAvailability.status === 400 && beyondAvailability.json.error === "beyond_horizon", beyondAvailability);
  // Горизонт один и для администратора: ручная заявка и перенос дат правкой — тот же отказ
  const adminBeyond = await request("POST", "/api/admin/bookings", {
    ...roomsBody(beyond, "администратор за горизонтом", [category.id]),
    status: "confirmed",
  });
  expect("администратор за горизонтом — 400 beyond_horizon", adminBeyond.status === 400 && adminBeyond.json.error === "beyond_horizon", adminBeyond);
  const movable = await createRequestOf("confirmed", nextWindow(), "перенос за горизонт", [category.id]);
  const moved = await request("PATCH", `/api/admin/bookings/${movable}`, compositionEdit(movable, beyond, "перенос за горизонт"));
  expect("администратор: перенос дат за горизонт — 400 beyond_horizon", moved.status === 400 && moved.json.error === "beyond_horizon", moved);

  const ok = problems.length === 0;
  if (!ok) for (const problem of problems) failures.push(`${name}: ${problem}`);
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: ${problems.length} расхождений`}`);
}

// ── Запуск ───────────────────────────────────────────────────────────────────

async function main() {
  if (!fs.existsSync(SOURCE)) throw new Error(`Нет базы ${SOURCE}. Запустите сначала «npm run db:seed».`);
  const source = new Database(SOURCE, { readonly: true });
  await source.backup(COPY);
  source.close();
  // Поднять копию так же, как при выкладке: схема, миграции и переключение категорий номеров
  // (задача 20, этап 5) — без этого на копии базы до этапа 5 категорий ещё нет
  const prepared = spawnSync(path.join(process.cwd(), "node_modules", ".bin", "tsx"), ["scripts/ensure-admin.ts"], {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_PATH: COPY, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" },
  });
  if (prepared.status !== 0) throw new Error(`Копия базы не поднялась: ${prepared.stderr}`);

  db = new Database(COPY);
  // Только тестовый администратор с одноразовым паролем. Заводится здесь, а не сервером при
  // пустой таблице: у сервера на пустой базе первый вход падает на циклическом импорте
  // (открытая задача реестра «Ошибка первого запуска на пустой базе»).
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')").run(
    ADMIN.email,
    hashPassword(ADMIN.password)
  );
  // Окна проверки — в ближайших двух годах, где у копии есть свои записи: они отменяются, иначе
  // «занять все номера, кроме одного» не оставило бы последний номер. Только копия
  db.prepare("UPDATE bookings SET status = 'cancelled' WHERE check_out > ? AND status <> 'cancelled'").run(BASE);
  ROOM = pickRoom();
  const categories = activeRooms();
  MULTI = categories.find((r) => r.units >= 2) ?? null;
  const second = categories.find((r) => r.id !== MULTI?.id);
  PAIR = MULTI && second ? [MULTI, second] : categories.length >= 2 ? [categories[0], categories[1]] : null;

  console.log(`Копия базы: ${COPY}`);
  console.log(`Категория: ${ROOM.id}, номеров: ${ROOM.units}; повторов параллельных сценариев: ${ROUNDS}`);
  console.log(
    `Несколько номеров: ${MULTI ? `${MULTI.id} (${MULTI.units})` : "нет категории с 2+ номерами"}; ` +
      `пара: ${PAIR ? PAIR.map((r) => `${r.id} (${r.units})`).join(" + ") : "нет"}`
  );
  console.log("Поднимаю сервер проверки…");
  await startServer();

  const login = await request("POST", "/api/admin/auth/login", ADMIN);
  if (login.status !== 200) throw new Error(`Вход тестового администратора: ${login.status}`);
  const editions = db.prepare("SELECT role, current_edition_id AS edition FROM site_documents WHERE role IN ('booking_terms', 'consent')").all() as { role: "booking_terms" | "consent"; edition: number | null }[];
  const editionOf = (role: "booking_terms" | "consent") => editions.find((row) => row.role === role)?.edition;
  const [terms, consent] = [editionOf("booking_terms"), editionOf("consent")];
  if (!terms || !consent) throw new Error("В копии базы условия или согласие не опубликованы: заявки с сайта не принимаются, проверять нечего");
  acceptedEditions = { booking_terms: terms, consent };
  // Прогрев: в dev маршрут компилируется при первом запросе — компиляция не должна попасть в окно гонки
  await request("PATCH", "/api/admin/bookings/0", { type: "note", internalNote: "" });
  await request("POST", "/api/admin/bookings", {});
  await request("POST", "/api/bookings", {});
  await request("GET", "/api/availability/stay");
  await request("POST", "/api/admin/services", {});
  await request("PATCH", "/api/admin/services/warmup", {});
  await request("DELETE", "/api/admin/services/warmup");

  console.log("\nРазрезанные запросы:");
  await stalledConfirm();
  await stalledDetails();
  await stalledDecline();
  await stalledComposition();
  await stalledStaleForm();

  console.log("\nПараллельные запросы на последний номер:");
  await parallel("Продление ∥ подтверждение", async (w) => {
    const a = await expiredRequest(w, "A");
    const b = await expiredRequest(w, "B");
    return [
      () => request("PATCH", `/api/admin/bookings/${a}`, extendBody(EXPIRED)),
      () => request("PATCH", `/api/admin/bookings/${b}`, { type: "status", status: "confirmed" }),
    ];
  });
  await parallel("Заявка с сайта ∥ подтверждение", async (w) => {
    const b = await expiredRequest(w, "B");
    return [
      () => request("POST", "/api/bookings", guestBody(w, "гость")),
      () => request("PATCH", `/api/admin/bookings/${b}`, { type: "status", status: "confirmed" }),
    ];
  });
  await parallel("Заявка с сайта новым телом ∥ подтверждение", async (w) => {
    const b = await expiredRequest(w, "B");
    return [
      () => request("POST", "/api/bookings", guestRoomsBody(w, "гость, новое тело")),
      () => request("PATCH", `/api/admin/bookings/${b}`, { type: "status", status: "confirmed" }),
    ];
  });
  await parallel("Две заявки с сайта ∥ ручная бронь", async (w) => [
    () => request("POST", "/api/bookings", guestBody(w, "гость 1")),
    () => request("POST", "/api/bookings", guestBody(w, "гость 2")),
    () => request("POST", "/api/admin/bookings", { ...stay(w, "ручная"), status: "confirmed" }),
  ]);
  await declineVsConfirm();
  await parallel("Правка дат ∥ продление", async (w) => {
    const a = await expiredRequest(w, "A");
    const y = await createRecord("confirmed", nextWindow(), "Y");
    return [
      () => request("PATCH", `/api/admin/bookings/${y}`, { type: "details", ...stay(w, "Y") }),
      () => request("PATCH", `/api/admin/bookings/${a}`, extendBody(EXPIRED)),
    ];
  });

  console.log("\nЧисло номеров категории:");
  await unitsReduction();

  console.log("\nКатегория, созданная в админке:");
  await newCategoryPages();

  console.log("\nУслуги:");
  await serviceDeletion();
  await newServicePages();
  await ordinaryCatalogRoutes();

  console.log("\nЗаявки на несколько номеров через ручки админки:");
  await multiRoomScenarios();

  console.log("\nЗаявки на несколько номеров с сайта:");
  await guestMultiRoomScenarios();

  const integrity = findRequestIntegrityIssues(db);
  const integrityOk = integrity.issues.length === 0 && integrity.emptyRequestIds === 0;
  if (!integrityOk) {
    failures.push(
      `Согласованность заявок: нарушений ${integrity.issues.length}, строк без номера заявки ${integrity.emptyRequestIds}`
    );
  }
  console.log(`\n  ${integrityOk ? "PASS" : "FAIL"}  Согласованность заявок`);

  console.log(`\nПропущено сценариев: ${skipped.length}${skipped.length ? ` (${skipped.join("; ")})` : ""}`);
  if (failures.length > 0) {
    console.log(`\nПРОВАЛ — ${failures.length}:`);
    for (const f of failures) console.log(`  • ${f}`);
    console.log(`\nКопия базы и письма оставлены для разбора: ${WORK_DIR}`);
    process.exitCode = 1;
  } else {
    console.log("\nПеребронирований нет.");
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    if (serverLog) console.log(`--- журнал сервера (конец) ---\n${serverLog.slice(-1500)}`);
    console.log(`Копия базы оставлена для разбора: ${WORK_DIR}`);
    process.exitCode = 1;
  })
  .finally(() => {
    stopServer();
    db?.close();
    if (process.exitCode !== 1) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  });
