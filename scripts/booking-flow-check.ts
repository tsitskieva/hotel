import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Бронирование, этап 3: цена заявки «клиент = сервер = база» на настоящей ручке (задание, разделы 0.5, 8.5, 14.10).
 *
 *   npm run check:booking-flow
 *
 * На 1–5 номерах с услугами обоих типов черновик собирается редьюсером страницы, его тело уходит в настоящий
 * `POST /api/bookings`, и сравниваются: `draftTotals` = `total` ответа = сумма `total_price` в базе = сумма строк показа
 * (`requestServicesView`) = карточка администратора = страница гостя. Услуга всей заявки лежит один раз в первой строке и
 * показывается один раз. Владелец сменил признак, пока вкладка открыта: та же услуга в нескольких номерах записывается один раз. Заявка без `acceptedEditions` — отказ.
 *
 * РАБОЧАЯ БАЗА НЕ ОТКРЫВАЕТСЯ: база во временной папке ОС, свой `next dev` на свободном порту и своя папка сборки,
 * письма — в файлы (MAIL_PREVIEW_DIR). Пустая проверка (нет свободных номеров на 5 штук) — тоже провал. Падение — код 1.
 */

const failures: string[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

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
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (address && typeof address === "object" ? resolve(address.port) : reject(new Error("нет порта"))));
    });
  });
}

/** Только видимая разметка, пробелы приведены: в <script> Next дублирует данные страницы, а цены разделены неразрывными пробелами */
const visible = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/[  ]/g, " ").replace(/\s+/g, " ");
const occurrences = (text: string, part: string) => text.split(part).length - 1;

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "panorama-booking-flow-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "flow@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.flow.invalid",
    SMTP_USER: "flow",
    SMTP_PASS: "flow",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const svc = await import("@/lib/db/services");
    const { listBookingFormServices } = await import("@/lib/db/bookingFormSettings");
    const { draftReducer, initialDraft, placementReady } = await import("@/lib/bookingDraft");
    const { bookingRequestBody, draftTotals, serviceSummaryLines } = await import("@/lib/bookingFlowTotals");
    const { requestServicesView } = await import("@/lib/requestServices");
    const { getBookingConsentDocuments } = await import("@/lib/siteDocuments");
    const { getActiveRooms, getRoomById } = await import("@/lib/rooms");
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const { formatPrice } = await import("@/components/booking/formatting");
    type State = ReturnType<typeof initialDraft>;
    type Action = Parameters<typeof draftReducer>[1];
    const run = (state: State, ...actions: Action[]) => actions.reduce(draftReducer, state);
    const money = (value: number) => formatPrice(value).replace(/[  ]/g, " ");

    // Услуги всех единиц и обоих признаков: создаются настоящей записью, а не правкой базы
    const make = (name: string, unit: "once" | "per_night" | "per_person" | "per_person_per_night", price: number, bookingScope?: "room" | "request") => {
      const created = svc.createService({ name, description: "", price, unit });
      const updated = svc.updateService(created.id, { isActive: true, price, ...(bookingScope ? { bookingScope } : {}) });
      if (!updated || "error" in updated) throw new Error(`услуга ${name}: ${JSON.stringify(updated)}`);
      return svc.getServiceById(created.id)!;
    };
    const transfer = make("Проверка: трансфер всей заявки", "once", 1800, "request");
    const parking = make("Проверка: парковка всей заявки", "per_night", 400, "request");
    const crib = make("Проверка: кроватка в номер", "once", 1500, "room");
    const lateRoom = make("Проверка: поздний выезд за ночь", "per_night", 300, "room");
    const guide = make("Проверка: экскурсия с человека", "per_person", 700);
    const breakfast = make("Проверка: завтрак с человека в сутки", "per_person_per_night", 500);
    const free = make("Проверка: бесплатная всей заявки", "once", 0, "request");
    check("признаки услуг: на всю заявку и на номер", transfer.bookingScope === "request" && parking.bookingScope === "request" && crib.bookingScope === "room" && lateRoom.bookingScope === "room" && guide.bookingScope === "room" && breakfast.bookingScope === "room");

    const rooms = getActiveRooms();
    const services = listBookingFormServices().map(({ id, name, description, price, unit, bookingScope, category }) => ({ id, name, description, price, unit, bookingScope, category }));
    const ctx = {
      categories: rooms.map((room) => ({ id: room.id, capacity: room.capacity, units: room.unitsCount })),
      availability: { status: "ready" as const, free: Object.fromEntries(rooms.map((room) => [room.id, room.unitsCount])) },
      maxRooms: 5,
      requestServiceIds: services.filter((service) => service.bookingScope === "request").map((service) => service.id),
    };

    const port = await freePort();
    const distDir = path.join("tmp", "booking-flow-check", "next");
    const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir };
    delete serverEnv.NODE_OPTIONS;
    let serverLog = "";
    server = spawn(path.join(process.cwd(), "node_modules", ".bin", "next"), ["dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true });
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

    const rowsOf = (requestId: number) =>
      (db.prepare("SELECT id, room_id AS roomId, guests, upsell_ids AS upsell, total_price AS totalPrice, guest_token AS token FROM bookings WHERE request_id = ? ORDER BY id").all(requestId) as { id: number; roomId: string; guests: number; upsell: string; totalPrice: number; token: string }[]).map((row) => ({ ...row, upsellIds: JSON.parse(row.upsell) as string[] }));

    const documents = getBookingConsentDocuments();
    const acceptedEditions = { booking_terms: documents?.booking_terms.editionId, consent: documents?.consent.editionId };

    /** Номера из разных категорий, пока хватает: всего в демо-данных может быть мало номеров одной категории */
    function pickRooms(count: number): string[] {
      const left = new Map(rooms.map((room) => [room.id, room.unitsCount]));
      const picks: string[] = [];
      for (let i = 0; picks.length < count && i < count * rooms.length * 4; i += 1) {
        const room = rooms[i % rooms.length];
        if ((left.get(room.id) ?? 0) > 0) {
          left.set(room.id, (left.get(room.id) ?? 0) - 1);
          picks.push(room.id);
        }
      }
      return picks;
    }

    for (let count = 1; count <= 5; count += 1) {
      console.log(`\n${count} ${count === 1 ? "номер" : count < 5 ? "номера" : "номеров"}:`);
      const picks = pickRooms(count);
      check("хватает свободных номеров, проверка не пустая", picks.length === count, String(picks.length));
      if (picks.length !== count) continue;

      const checkIn = shiftDays(hotelToday(), 20 + count * 12);
      const checkOut = shiftDays(checkIn, 3);
      // В первом номере взрослый с ребёнком: услуга «с человека» считается по всем гостям номера
      const adults = picks.map(() => 1);
      const party = { adults: adults.reduce((sum, value) => sum + value, 0), children: 1 };
      let state: State = run(initialDraft({ checkIn, checkOut, party }), { type: "addRooms", roomIds: picks, ctx });
      if (count > 1) {
        for (const [index, room] of state.rooms.entries()) {
          for (let n = 0; n < adults[index]; n += 1) state = run(state, { type: "changeGuests", key: room.key, kind: "adults", delta: 1, ctx });
        }
        state = run(state, { type: "changeGuests", key: state.rooms[0].key, kind: "children", delta: 1, ctx });
      }
      check("размещение готово", placementReady(state, ctx));

      const last = state.rooms[state.rooms.length - 1].key;
      state = run(
        state,
        // Нажатия на услуги всей заявки идут с последнего номера: окажутся всё равно в первом
        { type: "toggleService", key: last, serviceId: transfer.id, ctx },
        { type: "toggleService", key: last, serviceId: parking.id, ctx },
        { type: "toggleService", key: last, serviceId: free.id, ctx },
        { type: "toggleService", key: state.rooms[0].key, serviceId: breakfast.id, ctx },
        { type: "addServiceToAllRooms", serviceId: breakfast.id, ctx },
        { type: "toggleService", key: last, serviceId: crib.id, ctx },
        { type: "toggleService", key: last, serviceId: guide.id, ctx },
        { type: "toggleService", key: state.rooms[0].key, serviceId: lateRoom.id, ctx }
      );
      state = run(state, { type: "setContact", contact: { name: `Цена ${count}`, phone: "+7 900 000 00 33", email: "" } });

      const client = draftTotals(state, rooms, services);
      const posted = await request(port, "POST", "/api/bookings", json, JSON.stringify({ ...bookingRequestBody(state), acceptedEditions }));
      const reply = JSON.parse(posted.body) as { id: number; total: number; requestToken: string };
      check("заявка принята", posted.status === 200, posted.body.slice(0, 300));
      if (posted.status !== 200) continue;

      const rows = rowsOf(reply.id);
      const inBase = rows.reduce((sum, row) => sum + row.totalPrice, 0);
      check("клиент = ответ сервера", client.total === reply.total, `${client.total} / ${reply.total}`);
      check("ответ сервера = сумма в базе", reply.total === inBase, `${reply.total} / ${inBase}`);
      check("строк в базе столько же, сколько номеров", rows.length === count);
      const recorded = db.prepare("SELECT document_acceptance FROM bookings WHERE request_id = ? ORDER BY id").pluck().all(reply.id) as (string | null)[];
      check("запись о согласии одна, в первой строке, с присланными редакциями", recorded.slice(1).every((value) => value === null) && JSON.stringify((JSON.parse(recorded[0] ?? "[]") as { editionId: number }[]).map((entry) => entry.editionId)) === JSON.stringify([acceptedEditions.booking_terms, acceptedEditions.consent]));
      check("в первой строке взрослый и ребёнок", rows[0].guests === 2, String(rows[0].guests));
      check("каждый номер: клиент = база", rows.every((row, index) => row.totalPrice === client.rooms[index].total && row.roomId === client.rooms[index].roomId), JSON.stringify(rows.map((row) => row.totalPrice)));

      for (const service of [transfer, parking, free]) {
        check(`«${service.name}»: один раз, в первой строке`, rows[0].upsellIds.includes(service.id) && rows.slice(1).every((row) => !row.upsellIds.includes(service.id)));
      }
      check("услуга «на номер»: в каждой строке, куда её добавили", rows.every((row) => row.upsellIds.includes(breakfast.id)));
      check("услуга «на номер»: в своей строке", rows[rows.length - 1].upsellIds.includes(crib.id) && (count === 1 || !rows[0].upsellIds.includes(crib.id)));

      const nights = 3;
      const view = requestServicesView(rows, nights, { service: (id) => svc.getServiceById(id), roomPrice: (id) => getRoomById(id)?.pricePerNight });
      const shown = view.rooms.reduce((sum, room) => sum + room.amount, 0) + view.requestLevel.reduce((sum, item) => sum + (item.amount ?? 0), 0);
      check("сумма строк показа = сумма заявки", shown === inBase, `${shown} / ${inBase}`);
      check("показ: все услуги всей заявки отделены", view.requestLevel.length === 3 && view.requestLevel.every((item) => item.amount !== null), JSON.stringify(view.requestLevel));
      check("показ: сумма услуги всей заявки верна", view.requestLevel.find((item) => item.id === parking.id)?.amount === 400 * nights);

      const summary = serviceSummaryLines(client);
      check("сводка: услуги складываются в сумму услуг", summary.reduce((sum, line) => sum + line.amount, 0) === client.servicesAmount);
      check("сводка: услуга всей заявки посчитана один раз", summary.find((line) => line.service.id === parking.id)?.amount === 400 * nights);

      const guestPage = visible((await request(port, "GET", `/request/${reply.requestToken}`)).body);
      check("страница гостя: та же сумма", guestPage.includes(money(inBase)), money(inBase));
      check("страница гостя: услуга всей заявки один раз", occurrences(guestPage, transfer.name) === 1, String(occurrences(guestPage, transfer.name)));
      const adminPage = visible((await request(port, "GET", `/admin/bookings/${rows[0].id}`, { Cookie: cookie })).body);
      check("администратор: та же сумма", adminPage.includes(money(inBase)), money(inBase));
      // В карточке услуга всей заявки стоит в своём блоке и в разбивке стоимости; в строках номеров, что идут раньше них, её нет
      if (count > 1) {
        check("администратор: услуга всей заявки не в строках номеров", !adminPage.split("Для всей заявки")[0].includes(transfer.name));
        check("администратор: услуга всей заявки отдельной строкой суммы", adminPage.includes(`Для всей заявки · ${transfer.name} ${money(1800)}`));
      } else {
        check("администратор: услуга в карточке есть", adminPage.includes(transfer.name));
      }
    }

    // Владелец сменил признак, пока вкладка открыта: услуга всей заявки в каждом номере, сервер считает её один раз
    console.log("\nУслуга всей заявки в каждом номере:");
    {
      const picks = pickRooms(3);
      const checkIn = shiftDays(hotelToday(), 120);
      const body = {
        checkIn,
        checkOut: shiftDays(checkIn, 2),
        guestName: "Открытая вкладка",
        contact: "+7 900 000 00 33",
        contactEmail: "",
        rooms: picks.map((roomId, index) => ({ roomId, adults: 1, children: 0, upsellIds: index === 0 ? [parking.id, breakfast.id] : [parking.id, transfer.id, breakfast.id] })),
        acceptedEditions,
      };
      const posted = await request(port, "POST", "/api/bookings", json, JSON.stringify(body));
      const reply = JSON.parse(posted.body) as { id: number; total: number };
      check("заявка принята", posted.status === 200, posted.body.slice(0, 300));
      const rows = rowsOf(reply.id);
      check("услуги всей заявки — один раз в первой строке", rows[0].upsellIds.includes(parking.id) && rows[0].upsellIds.includes(transfer.id) && rows.slice(1).every((row) => !row.upsellIds.includes(parking.id) && !row.upsellIds.includes(transfer.id)), JSON.stringify(rows.map((row) => row.upsellIds)));
      check("услуга «на номер» осталась в каждой строке", rows.every((row) => row.upsellIds.includes(breakfast.id)));
      const stay = picks.reduce((sum, id) => sum + rooms.find((room) => room.id === id)!.pricePerNight * 2, 0);
      const expected = stay + 400 * 2 + 1800 + 500 * 1 * 2 * 3;
      check("сумма: каждая услуга всей заявки посчитана один раз", reply.total === expected, `${reply.total} / ${expected}`);
      check("база = ответ", rows.reduce((sum, row) => sum + row.totalPrice, 0) === reply.total);
    }

    console.log("\nОтказы:");
    {
      const before = (db.prepare("SELECT COUNT(*) AS n FROM bookings").get() as { n: number }).n;
      const stayIn = shiftDays(hotelToday(), 130);
      const withoutField = await request(port, "POST", "/api/bookings", json, JSON.stringify({ checkIn: stayIn, checkOut: shiftDays(stayIn, 1), guestName: "Без согласия", contact: "+7 900 000 00 33", contactEmail: "", rooms: [{ roomId: rooms[0].id, adults: 1, children: 0, upsellIds: [] }] }));
      check("заявка без `acceptedEditions`: отказ, ничего не записано", withoutField.status === 409 && JSON.parse(withoutField.body).error === "documents_not_accepted" && (db.prepare("SELECT COUNT(*) AS n FROM bookings").get() as { n: number }).n === before, withoutField.body.slice(0, 200));
      const checkIn = shiftDays(hotelToday(), 140);
      const posted = await request(port, "POST", "/api/bookings", json, JSON.stringify({ checkIn, checkOut: shiftDays(checkIn, 1), guestName: "Несуществующая услуга", contact: "+7 900 000 00 33", contactEmail: "", rooms: [{ roomId: rooms[0].id, adults: 1, children: 0, upsellIds: [] }, { roomId: pickRooms(2)[1], adults: 1, children: 0, upsellIds: ["нет-такой"] }], acceptedEditions }));
      check("несуществующая услуга: отказ, ничего не записано", posted.status === 400 && JSON.parse(posted.body).error === "unknown_service" && (db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE guest_name = 'Несуществующая услуга'").get() as { n: number }).n === 0, posted.body.slice(0, 200));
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

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
