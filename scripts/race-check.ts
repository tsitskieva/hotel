import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { hashPassword } from "@/lib/auth/password";
import { hotelToday, shiftDays } from "@/lib/dates";
import { roomHoldCondition } from "@/lib/roomHold";

/**
 * Проверка гонок в путях, которые начинают держать номер: параллельные и «разрезанные»
 * запросы к настоящим ручкам сайта на последний свободный номер категории. Падает, если
 * номер хоть в одну ночь держат больше записей, чем номеров в категории.
 *
 *   npm run check:race
 *
 * Запускать перед сдачей любой задачи, которая трогает статусы, занятость, удержание,
 * `quoteStay` или ручки `app/api/bookings`, `app/api/admin/bookings/**`.
 *
 * Зачем сервер, а не прямые вызовы. Гонка живёт между `await` внутри ручки: в задаче 6 запись
 * читалась до `await request.json()`, и пока тело запроса шло по сети, два других запроса
 * успевали перенести бронь и занять освободившийся номер. Прямой вызов функций этого окна
 * не воспроизводит — нужен настоящий HTTP с задержанным телом запроса.
 *
 * РАБОЧАЯ БАЗА НЕ ТРОГАЕТСЯ. Копия снимается через `backup()` во временную папку ОС (источник —
 * DATABASE_PATH или data/hotel.db, открывается только на чтение); сервер `next dev` поднимается
 * на свободном порту против копии, с тестовым администратором и одноразовым секретом сессии.
 * Все записи проверки — на датах через шесть лет, чтобы не зависеть от данных копии.
 *
 * ПИСЕМ НЕТ. `MAIL_PREVIEW_DIR` указывает во временную папку: sendMail в этом режиме пишет
 * письма в файлы и до SMTP не доходит. SMTP-переменные дополнительно заменены заведомо
 * нерабочими (домен .invalid) — пустое значение Next перекрыл бы значением из .env.
 *
 * Сервер проверки собирается в свою папку `tmp/race-check/next` (PANORAMA_CHECK_DIST_DIR,
 * next.config.ts): Next 16 не пускает второй `next dev` в ту же папку сборки, а так проверка
 * работает рядом с обычным `npm run dev` и его не трогает.
 *
 * Параметры: --rounds=N — повторов каждого параллельного сценария (по умолчанию 10).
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

function open(method: string, url: string, body: unknown) {
  const payload = JSON.stringify(body ?? {});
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

/** Окна по две ночи через шесть лет, каждое — своё: сценарии не мешают друг другу */
const BASE = shiftDays(hotelToday(), 6 * 365);
let windowIndex = 0;
function nextWindow(): { checkIn: string; checkOut: string; nights: string[] } {
  const checkIn = shiftDays(BASE, windowIndex * 3);
  windowIndex++;
  return { checkIn, checkOut: shiftDays(checkIn, 2), nights: [checkIn, shiftDays(checkIn, 1)] };
}
type Window = ReturnType<typeof nextWindow>;

let phoneSeq = 0;
function stay(w: Window, name: string) {
  phoneSeq = (phoneSeq + 1) % 100;
  return {
    roomId: ROOM.id,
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

function holders(night: string): number {
  const hold = roomHoldCondition(new Date());
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookings WHERE room_id = ? AND check_in <= ? AND check_out > ? AND ${hold.sql}`
      )
      .get(ROOM.id, night, night, ...hold.params) as { n: number }
  ).n;
}

// ── Учёт результатов ──────────────────────────────────────────────────────────

const failures: string[] = [];

function checkWindow(scenario: string, w: Window): boolean {
  let ok = true;
  for (const night of w.nights) {
    const n = holders(night);
    if (n > ROOM.units) {
      ok = false;
      failures.push(`${scenario}: в ночь ${night} номер держат ${n} записей при ${ROOM.units} номерах`);
    }
  }
  return ok;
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
  ROOM = pickRoom();

  console.log(`Копия базы: ${COPY}`);
  console.log(`Категория: ${ROOM.id}, номеров: ${ROOM.units}; повторов параллельных сценариев: ${ROUNDS}`);
  console.log("Поднимаю сервер проверки…");
  await startServer();

  const login = await request("POST", "/api/admin/auth/login", ADMIN);
  if (login.status !== 200) throw new Error(`Вход тестового администратора: ${login.status}`);
  // Прогрев: в dev маршрут компилируется при первом запросе — компиляция не должна попасть в окно гонки
  await request("PATCH", "/api/admin/bookings/0", { type: "note", internalNote: "" });
  await request("POST", "/api/admin/bookings", {});
  await request("POST", "/api/bookings", {});

  console.log("\nРазрезанные запросы:");
  await stalledConfirm();
  await stalledDetails();
  await stalledDecline();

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
