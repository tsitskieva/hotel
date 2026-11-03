import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Документы, этап 3: с какой редакцией согласился гость (задание docs/footer-docs, п. 7) и запрет скобок в реквизитах.
 *
 *   npm run check:document-acceptance
 *
 * На настоящей ручке `POST /api/bookings`: запись одна на заявку, значения полей совпадают со страницей документа на момент отправки,
 * новая редакция → новая заявка на ней, старая на старой; устаревшая вкладка — отказ без единой записи и письма; публикация под блокировкой
 * против заявки, задержанное тело, публикации из другого процесса против потока заявок; неопубликованный документ; карточка и предпросмотр
 * с теми значениями, страница и PDF; вкладка без поля — отказ; ручная бронь без поля; заявки старого
 * кода в карточке; правка заявки и очистка базы.
 *
 * РАБОЧАЯ БАЗА НЕ ОТКРЫВАЕТСЯ: база во временной папке ОС, свой `next dev` на свободном порту и своя папка сборки, письма — в файлы
 * (MAIL_PREVIEW_DIR). Пустая проверка (в гонке ни одного принятого или ни одного отказа) — тоже провал. Падение — код 1.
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

/** Только видимая разметка: в <script> Next дублирует данные страницы */
const visible = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/[  ]/g, " ").replace(/\s+/g, " ");

/** Режим второго процесса: публикует редакции условий бронирования, пока первый шлёт заявки */
async function publisher(count: number): Promise<void> {
  await import("./requireScratchDb");
  const { db } = await import("@/lib/db");
  const docs = await import("@/lib/db/siteDocuments");
  const { unsupportedPdfChars } = await import("@/lib/documentFont");
  for (let i = 0; i < count; i += 1) {
    const doc = docs.getSiteDocumentByRole(db, "booking_terms")!;
    const draft = docs.updateDraft(db, doc.id, doc.revision, { summary: `Поток ${randomBytes(4).toString("hex")}` });
    if (!draft.ok) throw new Error(`черновик: ${draft.error}`);
    const published = docs.publishDocument(db, doc.id, draft.document.revision, { unsupportedChars: unsupportedPdfChars });
    if (!published.ok) throw new Error(`публикация: ${published.error}`);
    await sleep(120);
  }
}

/** Реквизиты без замечаний: от них меняется по одному полю */
const VALID_COMPANY = { form: "company" as const, formShort: "ООО", formLabel: "Общество", name: "Панорама", inn: "1234567890", kpp: "123456789", ogrn: "1234567890123", ogrnip: "", legalAddress: "Город, ул. Деловая, 5", registryNumber: "12345", registryHref: "https://example.com/r", category: "Три звезды", account: "12345678901234567890", bankName: "Банк", bik: "123456789", corrAccount: "12345678901234567890" };

async function main(): Promise<void> {
  console.log("\nЧистые правила:");
  const { parseAcceptance, parseAcceptedEditions } = await import("@/lib/documentAcceptance");
  check("нет поля — вкладка до этапа 3: отказ `missing`", (() => { const r = parseAcceptedEditions({ checkIn: "2030-01-01" }); return !r.ok && r.reason === "missing"; })());
  check("оба номера принимаются", (() => { const r = parseAcceptedEditions({ acceptedEditions: { booking_terms: 3, consent: 2 } }); return r.ok && r.value?.booking_terms === 3 && r.value.consent === 2; })());
  const garbage: unknown[] = [null, 5, "1", [], {}, { booking_terms: 1 }, { booking_terms: "1", consent: 2 }, { booking_terms: 1, consent: 2, extra: 3 }, { booking_terms: -1, consent: 2 }, { booking_terms: 1.5, consent: 2 }, { booking_terms: 0, consent: 2 }];
  check("мусор в поле — отказ `invalid`", garbage.every((value) => { const r = parseAcceptedEditions({ acceptedEditions: value }); return !r.ok && r.reason === "invalid"; }));
  check("запись: пусто и мусор — нет записи", [null, "", "{", "[]", "[1]", '[{"role":"privacy","editionId":1,"fieldValues":{}}]', '[{"role":"consent","editionId":"1","fieldValues":{}}]'].every((json) => parseAcceptance(json) === null));
  check("запись: разбирается", parseAcceptance('[{"role":"consent","editionId":1,"fieldValues":{"name":"А"}}]')?.[0].fieldValues.name === "А");

  console.log("\nРеквизиты: квадратные скобки:");
  const { checkLegalDetails } = await import("@/lib/legalDetailsFields");
  check("контроль: реквизиты без скобок проходят", checkLegalDetails(VALID_COMPANY).ok);
  const companyFields = ["formShort", "formLabel", "name", "inn", "kpp", "ogrn", "legalAddress", "registryNumber", "registryHref", "category", "account", "bankName", "bik", "corrAccount"] as const;
  for (const value of ["[Значение]", "[", "]"]) {
    const refused = companyFields.filter((field) => {
      const result = checkLegalDetails({ ...VALID_COMPANY, [field]: value });
      return !result.ok && result.errors[field]?.includes("квадратные скобки");
    });
    check(`организация: «${value}» отклоняется в каждом поле с понятной ошибкой`, refused.length === companyFields.length, companyFields.filter((f) => !refused.includes(f as never)).join());
  }
  const entrepreneur = { ...VALID_COMPANY, form: "entrepreneur" as const, inn: "123456789012", ogrnip: "123456789012345" };
  check("ИП: контроль без скобок проходит", checkLegalDetails(entrepreneur).ok);
  check("ИП: скобка в ОГРНИП — отказ у поля", (() => { const r = checkLegalDetails({ ...entrepreneur, ogrnip: "[ОГРНИП]" }); return !r.ok && Boolean(r.errors.ogrnip?.includes("скобки")); })());
  check("ИП: скобка в полях другой формы не мешает, они отбрасываются", checkLegalDetails({ ...entrepreneur, kpp: "[КПП]", ogrn: "[ОГРН]", formShort: "[", formLabel: "]" }).ok);
  check("организация: скобка в ОГРНИП не мешает", checkLegalDetails({ ...VALID_COMPANY, ogrnip: "[ОГРНИП]" }).ok);
  check("скобка внутри текста тоже отклоняется", !checkLegalDetails({ ...VALID_COMPANY, legalAddress: "Город, ул. [улица], 5" }).ok);

  const workDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "panorama-acceptance-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  const MAIL = path.join(workDir, "mail");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "acceptance@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: MAIL,
    SMTP_HOST: "smtp.acceptance.invalid",
    SMTP_USER: "acceptance",
    SMTP_PASS: "acceptance",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const docs = await import("@/lib/db/siteDocuments");
    const { documentAcceptanceHref } = await import("@/lib/documentPaths");
    const { resolveBody, resolvedText } = await import("@/lib/documentBody");
    const { unsupportedPdfChars } = await import("@/lib/documentFont");
    const { getBookingConsentDocuments, getPublicDocumentView, unpublishedConsentDocuments } = await import("@/lib/siteDocuments");
    const { getActiveRooms } = await import("@/lib/rooms");
    const { hotelToday, shiftDays } = await import("@/lib/dates");
    const { getRequestRows } = await import("@/lib/db/bookings");
    const { requestEditVersion } = await import("@/lib/requestEditVersion");
    const { updateRequest } = await import("@/lib/requestWrites");

    const port = await freePort();
    const distDir = path.join("tmp", "document-acceptance-check", "next");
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
    // Поле «домен» — из этой переменной: скрипт сверяет текст с сайтом и считает значения так же, как сервер
    process.env.PUBLIC_SITE_URL = origin;
    const json = { "Content-Type": "application/json" };
    const login = await request(port, "POST", "/api/admin/auth/login", { ...json, Origin: origin }, JSON.stringify(ADMIN));
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0] ?? "";
    check("вход в админку выполнен", login.status === 200 && cookie.startsWith("admin_session="));
    const asAdmin = { Cookie: cookie, Origin: origin };

    const rooms = getActiveRooms();
    const roomRow = (index: number) => ({ roomId: rooms[index % rooms.length].id, adults: 1, children: 0, upsellIds: [] as string[] });
    let dayOffset = 30;
    const stay = (name: string, roomsCount = 1) => {
      const checkIn = shiftDays(hotelToday(), (dayOffset += 2));
      return { checkIn, checkOut: shiftDays(checkIn, 1), guestName: name, contact: "+7 900 000 00 41", contactEmail: "", rooms: Array.from({ length: roomsCount }, (_, index) => roomRow(index)) };
    };
    const current = () => {
      const documents = getBookingConsentDocuments();
      if (!documents) throw new Error("документы не опубликованы");
      return { booking_terms: documents.booking_terms.editionId, consent: documents.consent.editionId };
    };
    const post = (body: object) => request(port, "POST", "/api/bookings", json, JSON.stringify(body));
    const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    const acceptanceOf = (id: number) => {
      const raw = db.prepare("SELECT document_acceptance FROM bookings WHERE id = ?").pluck().get(id) as string | null;
      return raw ? (JSON.parse(raw) as { role: string; editionId: number; fieldValues: Record<string, string> }[]) : null;
    };
    const mailCount = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL).length : 0);
    const docOf = (role: "booking_terms" | "consent") => docs.getSiteDocumentByRole(db, role)!;
    const publishRole = (role: "booking_terms" | "consent") => {
      const doc = docOf(role);
      const draft = docs.updateDraft(db, doc.id, doc.revision, { summary: `Кратко ${randomBytes(4).toString("hex")}` });
      if (!draft.ok) throw new Error(draft.error);
      const published = docs.publishDocument(db, doc.id, draft.document.revision, { unsupportedChars: unsupportedPdfChars });
      if (!published.ok) throw new Error(published.error);
      return published.edition.id;
    };
    const pageText = (role: "booking_terms" | "consent") => resolvedText(getPublicDocumentView(docOf(role).slug as string)!.blocks);
    const recordedText = (entry: { editionId: number; fieldValues: Record<string, string> }) => resolvedText(resolveBody(docs.getEdition(db, entry.editionId)!.body, entry.fieldValues));

    console.log("\nЗапись редакции:");
    check("в демо системные документы опубликованы", getBookingConsentDocuments() !== null && unpublishedConsentDocuments().length === 0);
    const initial = current();
    const oneRoom = await post({ ...stay("Гость один номер"), acceptedEditions: initial });
    const oneId = JSON.parse(oneRoom.body).id as number;
    const oneRecord = acceptanceOf(oneId);
    check("заявка принята, ответ прежнего вида", oneRoom.status === 200 && typeof oneId === "number" && JSON.parse(oneRoom.body).status === "pending", oneRoom.body.slice(0, 200));
    check("записаны обе редакции, присланные вкладкой", oneRecord?.length === 2 && oneRecord.find((e) => e.role === "booking_terms")?.editionId === initial.booking_terms && oneRecord.find((e) => e.role === "consent")?.editionId === initial.consent);
    check("значения полей дают текст страницы документа", oneRecord !== null && oneRecord.every((entry) => recordedText(entry) === pageText(entry.role as "consent")));
    const threeRooms = await post({ ...stay("Гость три номера", 3), acceptedEditions: initial });
    const threeId = JSON.parse(threeRooms.body).id as number;
    const threeRows = db.prepare("SELECT id, document_acceptance FROM bookings WHERE request_id = ? ORDER BY id").all(threeId) as { id: number; document_acceptance: string | null }[];
    check("заявка на 3 номера: запись одна, в первой строке", threeRows.length === 3 && threeRows[0].document_acceptance !== null && threeRows.slice(1).every((row) => row.document_acceptance === null), JSON.stringify(threeRows.map((r) => r.document_acceptance !== null)));

    console.log("\nВкладка без поля и мусор:");
    const { fieldErrors } = await import("@/lib/apiErrors");
    // Письма принятых выше заявок пишутся после ответа: снимок — когда они дописаны
    await sleep(500);
    const noField = { bookings: count("bookings"), guests: count("guests"), mail: mailCount() };
    const oldTabBody = stay("Вкладка до выкладки");
    const oldTab = await post(oldTabBody);
    const oldTabReply = JSON.parse(oldTab.body);
    check("вкладка без поля: 409 documents_not_accepted", oldTab.status === 409 && oldTabReply.error === "documents_not_accepted", oldTab.body.slice(0, 200));
    // Ошибка поля увела бы старую форму на шаг назад: зрячему гостю там видна только красная рамка, без текста (проверено в браузере на коде main)
    check("без ошибок полей: старая форма остаётся на шаге проверки со своей строкой", Object.keys(fieldErrors(oldTabReply)).length === 0, oldTab.body.slice(0, 200));
    const singleRoomBody = { checkIn: oldTabBody.checkIn, checkOut: oldTabBody.checkOut, roomId: rooms[0].id, guests: 1, upsellIds: [], guestName: "Прежнее тело", contact: oldTabBody.contact };
    const singleRoom = await post(singleRoomBody);
    check("прежнее тело (один номер) без поля: тот же отказ", singleRoom.status === 409 && JSON.parse(singleRoom.body).error === "documents_not_accepted", singleRoom.body.slice(0, 200));
    const brokenPhone = await post({ ...oldTabBody, contact: "1" });
    check("поля с ошибкой: прежний отказ у поля, разбор идёт первым", brokenPhone.status === 400 && Boolean(fieldErrors(JSON.parse(brokenPhone.body)).contact), brokenPhone.body.slice(0, 200));
    await sleep(500);
    check("отказ вкладке без поля: ничего не записано, ни заявки, ни гостя, ни письма", count("bookings") === noField.bookings && count("guests") === noField.guests && mailCount() === noField.mail);
    const afterRefresh = await post({ ...oldTabBody, acceptedEditions: initial });
    check("те же данные после обновления страницы: принята, запись есть", afterRefresh.status === 200 && acceptanceOf(JSON.parse(afterRefresh.body).id)?.length === 2, afterRefresh.body.slice(0, 200));
    // Заявка, созданная до обязательной записи: запрос старого кода
    const insertAsOldCode = (dayOffsetFromToday: number) => Number(db.prepare("INSERT INTO bookings (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact, total_price, status, source, created_at) VALUES (?, ?, ?, 1, '[]', 'Старый код', '+79000000042', 1000, 'pending', 'guest', datetime('now'))").run(rooms[0].id, shiftDays(hotelToday(), dayOffsetFromToday), shiftDays(hotelToday(), dayOffsetFromToday + 1)).lastInsertRowid);
    const oldTabId = insertAsOldCode(610);
    const before = count("bookings");
    for (const value of [5, null, { booking_terms: 1 }, { booking_terms: "1", consent: 1 }, { ...initial, extra: 1 }]) {
      const reply = await post({ ...stay("Мусор"), acceptedEditions: value });
      check(`мусор ${JSON.stringify(value)}: 400, ничего не записано`, reply.status === 400 && JSON.parse(reply.body).error === "invalid_input" && count("bookings") === before);
    }

    console.log("\nУстаревшая вкладка:");
    const firstTerms = initial.booking_terms;
    const newTerms = publishRole("booking_terms");
    const snapshot = { bookings: count("bookings"), guests: count("guests"), mail: mailCount() };
    await sleep(300);
    const staleReply = await post({ ...stay("Гость устаревшая вкладка"), acceptedEditions: initial });
    const stale = JSON.parse(staleReply.body);
    check("отказ 409 documents_changed", staleReply.status === 409 && stale.error === "documents_changed", staleReply.body.slice(0, 200));
    check("в отказе только изменившийся документ", JSON.stringify(stale.changed) === JSON.stringify(["booking_terms"]));
    check("в отказе новая редакция: номер, ссылка, название, дата", stale.documents?.booking_terms?.editionId === newTerms && stale.documents.booking_terms.href === "/documents/booking" && stale.documents.booking_terms.title === "Условия бронирования, оплаты и отмены" && /^Редакция от /.test(stale.documents.booking_terms.editionLine) && stale.documents.consent.editionId === initial.consent);
    await sleep(500);
    check("ничего не записано: ни заявки, ни гостя, ни письма", count("bookings") === snapshot.bookings && count("guests") === snapshot.guests && mailCount() === snapshot.mail);
    const again = await post({ ...stay("Гость устаревшая вкладка"), acceptedEditions: { booking_terms: stale.documents.booking_terms.editionId, consent: stale.documents.consent.editionId } });
    const againId = JSON.parse(again.body).id as number;
    check("повтор с новым номером: принята, записана новая редакция", again.status === 200 && acceptanceOf(againId)?.find((e) => e.role === "booking_terms")?.editionId === newTerms);
    check("старая заявка осталась на старой редакции", acceptanceOf(oneId)?.find((e) => e.role === "booking_terms")?.editionId === firstTerms);

    const bothA = current();
    publishRole("consent");
    publishRole("booking_terms");
    const both = JSON.parse((await post({ ...stay("Сменились оба"), acceptedEditions: bothA })).body);
    check("сменились оба документа: в отказе оба", both.error === "documents_changed" && both.changed.length === 2);
    const restoring = docOf("booking_terms");
    const restored = docs.restoreEdition(db, restoring.id, restoring.revision, firstTerms, { unsupportedChars: unsupportedPdfChars });
    check("контроль: возврат старой редакции выполнен", restored.ok);
    const beforeRestore = { booking_terms: firstTerms, consent: current().consent };
    const afterRestore = await post({ ...stay("После возврата"), acceptedEditions: beforeRestore });
    check("«Вернуть» — новая редакция: вкладка со старым номером получает отказ", afterRestore.status === 409 && JSON.parse(afterRestore.body).error === "documents_changed");

    console.log("\nГонка с публикацией:");
    // Публикация держит блокировку записи, заявка уже в пути: сверка обязана увидеть то, что зафиксируется, а не то, что было до блокировки
    {
      const held = current();
      db.exec("BEGIN IMMEDIATE");
      const heldEdition = publishRole("booking_terms");
      const pending = post({ ...stay("Заявка под чужой блокировкой"), acceptedEditions: held });
      await sleep(800);
      db.exec("COMMIT");
      const reply = await pending;
      check("заявка ждёт блокировку и видит зафиксированную редакцию: отказ", reply.status === 409 && JSON.parse(reply.body).documents?.booking_terms?.editionId === heldEdition, reply.body.slice(0, 200));
    }
    // Заявка записана раньше публикации: у неё прежняя редакция, она действовала
    {
      const held = current();
      const reply = await post({ ...stay("Раньше публикации"), acceptedEditions: held });
      publishRole("booking_terms");
      check("заявка раньше публикации: прежняя редакция", reply.status === 200 && acceptanceOf(JSON.parse(reply.body).id)?.find((e) => e.role === "booking_terms")?.editionId === held.booking_terms);
    }
    // Номер в теле, тело задержано: публикация успевает пройти до разбора
    {
      const held = current();
      const body = JSON.stringify({ ...stay("Задержанное тело"), acceptedEditions: held });
      const delayed = (afterPartial: () => void) =>
        new Promise<Reply>((resolve, reject) => {
          const data = Buffer.from(body);
          const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/api/bookings", agent: false, headers: { ...json, "Content-Length": data.length } }, (res) => {
            const parts: Buffer[] = [];
            res.on("data", (chunk) => parts.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString("utf8"), headers: res.headers }));
          });
          req.on("error", reject);
          req.write(data.subarray(0, 20));
          setTimeout(() => {
            afterPartial();
            req.end(data.subarray(20));
          }, 800);
        });
      const reply = await delayed(() => publishRole("booking_terms"));
      check("задержанное тело: публикация во время приёма — отказ", reply.status === 409 && JSON.parse(reply.body).error === "documents_changed", reply.body.slice(0, 200));
    }
    // Публикации из другого процесса против потока заявок
    {
      const publishing = spawn(TSX, [path.join("scripts", "document-acceptance-check.ts"), "--publisher=10"], { env: { ...env, NODE_OPTIONS: "" }, stdio: "ignore" });
      let done = false;
      publishing.on("exit", () => (done = true));
      let accepted = 0;
      let refused = 0;
      const sent = new Map<number, number>();
      const firstRow = (db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM bookings").get() as { n: number }).n;
      let known = current();
      for (let round = 0; (!done || round < 12) && round < 40; round += 1) {
        await sleep(150);
        const batch = await Promise.all(
          [0, 1, 2].map(async (index) => {
            const edition = known.booking_terms;
            const reply = await post({ ...stay(`Поток ${round}-${index}`), acceptedEditions: known });
            return { edition, reply };
          })
        );
        for (const { edition, reply } of batch) {
          const data = JSON.parse(reply.body);
          if (reply.status === 200) {
            accepted += 1;
            sent.set(data.id, edition);
          } else if (reply.status === 409 && data.error === "documents_changed") {
            refused += 1;
            known = { booking_terms: data.documents.booking_terms.editionId, consent: data.documents.consent.editionId };
          } else {
            check("поток: неожиданный ответ", false, reply.body.slice(0, 200));
          }
        }
      }
      if (!done) await new Promise((resolve) => publishing.once("exit", resolve));
      check("поток: есть и принятые, и отказы (проверка не пустая)", accepted > 0 && refused > 0, `принято ${accepted}, отказов ${refused}`);
      const rows = db.prepare("SELECT id, document_acceptance AS raw FROM bookings WHERE id > ? AND document_acceptance IS NOT NULL ORDER BY id").all(firstRow) as { id: number; raw: string }[];
      const recorded = rows.map((row) => ({ id: row.id, edition: (JSON.parse(row.raw) as { role: string; editionId: number }[]).find((e) => e.role === "booking_terms")!.editionId }));
      const nonDecreasing = (list: number[]) => list.every((value, index) => index === 0 || value >= list[index - 1]);
      check("поток: записана та редакция, что прислана", recorded.every((row) => sent.get(row.id) === row.edition));
      check("поток: по порядку заявок редакции не убывают", nonDecreasing(recorded.map((row) => row.edition)), recorded.map((row) => row.edition).join());
      check("контроль: убывание редакций распознаётся", !nonDecreasing([5, 7, 6]));
    }

    console.log("\nНеопубликованный документ:");
    {
      const consent = docOf("consent");
      const held = current();
      const closedSnapshot = count("bookings");
      db.prepare("UPDATE site_documents SET current_edition_id = NULL WHERE id = ?").run(consent.id);
      check("список для админки называет документ", unpublishedConsentDocuments().join() === "Согласие на обработку персональных данных");
      const withField = await post({ ...stay("Без документа"), acceptedEditions: held });
      const withoutField = await post(stay("Без документа"));
      check("заявка с полем: 409 documents_unavailable", withField.status === 409 && JSON.parse(withField.body).error === "documents_unavailable", withField.body.slice(0, 200));
      check("вкладка без поля: свой отказ documents_not_accepted, после обновления — страница без формы", withoutField.status === 409 && JSON.parse(withoutField.body).error === "documents_not_accepted");
      check("ничего не записано", count("bookings") === closedSnapshot);
      const manualClosed = await request(port, "POST", "/api/admin/bookings", { ...json, ...asAdmin }, JSON.stringify({ ...stay("Ручная при закрытой форме"), status: "confirmed" }));
      check("ручная бронь: проходит и при неопубликованном документе", manualClosed.status === 201, manualClosed.body.slice(0, 200));
      const closedPage = visible((await request(port, "GET", "/booking")).body);
      check("/booking: сообщение и контакты вместо формы", closedPage.includes("Заявки через сайт сейчас не принимаются") && closedPage.includes("Свяжитесь с отелем") && !closedPage.includes("Проверьте заявку") && !closedPage.includes("Номера и гости"), closedPage.slice(0, 300));
      const dashboard = visible((await request(port, "GET", "/admin", { Cookie: cookie })).body);
      const legalPage = visible((await request(port, "GET", "/admin/legal", { Cookie: cookie })).body);
      check("админка: предупреждение на дашборде и в документах", [dashboard, legalPage].every((page) => page.includes("Форма заявки на сайте выключена") && page.includes("Согласие на обработку персональных данных")));
      db.prepare("UPDATE site_documents SET current_edition_id = ? WHERE id = ?").run(held.consent, consent.id);
      const openPage = visible((await request(port, "GET", "/booking")).body);
      const openDashboard = visible((await request(port, "GET", "/admin", { Cookie: cookie })).body);
      check("документ снова на сайте: форма открыта, предупреждения нет", !openPage.includes("Заявки через сайт сейчас не принимаются") && !openDashboard.includes("Форма заявки на сайте выключена"));
    }

    console.log("\nТе значения полей, что видел гость:");
    const legalBefore = await (async () => {
      const { readLegalDetails, readLegalVersion } = await import("@/lib/db/legalDetails");
      return { legal: readLegalDetails(db)!, version: readLegalVersion(db) };
    })();
    const baseLegal = legalBefore.legal as Extract<typeof legalBefore.legal, { form: "company" }>;
    const legalBody = (name: string, version: number) => ({ version, form: "company", formShort: baseLegal.formShort, formLabel: baseLegal.formLabel, name, inn: baseLegal.inn, kpp: baseLegal.kpp, ogrn: baseLegal.ogrn, ogrnip: "", legalAddress: baseLegal.legalAddress ?? "", registryNumber: baseLegal.registry?.number ?? "", registryHref: "", category: baseLegal.category ?? "", account: "", bankName: "", bik: "", corrAccount: "" });
    // Наименование своё, а не демо: «Панорама» встречается в тексте как название отеля. Подвал показывает реквизиты по текущим значениям, поэтому сравнивается основная часть
    const OLD_NAME = "Первоназванная Проверка";
    const NEW_NAME = "Новоназванная Проверка";
    const main_ = (html: string) => visible(html.replace(/<footer[\s\S]*?<\/footer>/g, ""));
    const named = await request(port, "PUT", "/api/admin/legal-details", { ...json, ...asAdmin }, JSON.stringify(legalBody(OLD_NAME, legalBefore.version)));
    check("контроль: исходное наименование записано", named.status === 200, named.body.slice(0, 200));
    const accepted = await post({ ...stay("Гость до смены реквизитов"), acceptedEditions: current() });
    const acceptedId = JSON.parse(accepted.body).id as number;
    const renamed = await request(port, "PUT", "/api/admin/legal-details", { ...json, ...asAdmin }, JSON.stringify(legalBody(NEW_NAME, JSON.parse(named.body).version)));
    check("контроль: реквизиты изменены через ручку", renamed.status === 200, renamed.body.slice(0, 200));
    const consentDoc = docOf("consent");
    const previewPath = documentAcceptanceHref(consentDoc.id, acceptedId);
    const publicConsent = main_((await request(port, "GET", `/documents/${consentDoc.slug}`)).body);
    check("сайт: новое наименование", publicConsent.includes(NEW_NAME) && !publicConsent.includes(OLD_NAME));
    const preview = await request(port, "GET", previewPath, { Cookie: cookie });
    const previewText = main_(preview.body);
    check("редакция гостя: прежнее наименование, подпись про заявку", preview.status === 200 && previewText.includes(OLD_NAME) && !previewText.includes(NEW_NAME) && previewText.includes(`по заявке №${acceptedId}`), `статус ${preview.status}`);
    check("редакция гостя: текст равен тексту на момент отправки", (() => { const entry = acceptanceOf(acceptedId)!.find((e) => e.role === "consent")!; return recordedText(entry).includes(OLD_NAME) && !recordedText(entry).includes(NEW_NAME); })());
    const pdf = await new Promise<Buffer>((resolve, reject) => {
      http.get({ host: "127.0.0.1", port, path: `/api/admin/legal-documents/${consentDoc.id}/pdf?acceptance=${acceptedId}`, agent: false, headers: { Cookie: cookie } }, (res) => {
        const parts: Buffer[] = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => resolve(Buffer.concat(parts)));
      }).on("error", reject);
    });
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdfText = String((await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true })).text).replace(/\s+/g, " ");
    check("PDF редакции гостя: прежнее наименование", pdfText.includes(OLD_NAME.replace(/\s+/g, " ")) && !pdfText.includes(NEW_NAME), pdfText.slice(0, 200));
    const anonymous = await request(port, "GET", previewPath);
    check("без входа: на страницу входа", anonymous.status >= 300 && anonymous.status < 400 && String(anonymous.headers.location).includes("/admin/login"), `статус ${anonymous.status}`);
    const anonymousPdf = await request(port, "GET", `/api/admin/legal-documents/${consentDoc.id}/pdf?acceptance=${acceptedId}`);
    check("без входа: PDF — 401", anonymousPdf.status === 401);
    check("заявка без записи: 404", (await request(port, "GET", documentAcceptanceHref(consentDoc.id, oldTabId), { Cookie: cookie })).status === 404);
    check("чужой документ заявки: 404", (await request(port, "GET", documentAcceptanceHref(docs.getSiteDocumentByRole(db, "privacy")!.id, acceptedId), { Cookie: cookie })).status === 404);
    check("мусор в адресе: 404", (await request(port, "GET", `/documents/preview/${consentDoc.id}?acceptance=abc`, { Cookie: cookie })).status === 404);
    const afterRename = await post({ ...stay("Гость после смены реквизитов"), acceptedEditions: current() });
    const afterRenameEntry = acceptanceOf(JSON.parse(afterRename.body).id)!.find((e) => e.role === "consent")!;
    check("новая заявка той же редакции: новые значения, текст как на сайте", recordedText(afterRenameEntry).includes(NEW_NAME) && recordedText(afterRenameEntry) === pageText("consent"));

    const { clearLegalDetails, readLegalVersion } = await import("@/lib/db/legalDetails");
    const cleared = clearLegalDetails(db, readLegalVersion(db));
    check("контроль: реквизиты очищены", cleared.ok);
    const afterClear = await post({ ...stay("Гость без реквизитов"), acceptedEditions: current() });
    const clearEntry = acceptanceOf(JSON.parse(afterClear.body).id)?.find((e) => e.role === "consent");
    check("реквизиты очищены: заявка принята, значения снимка редакции, текст как на сайте", afterClear.status === 200 && clearEntry !== undefined && recordedText(clearEntry) === pageText("consent") && !recordedText(clearEntry).includes(NEW_NAME));
    const restoreLegal = await request(port, "PUT", "/api/admin/legal-details", { ...json, ...asAdmin }, JSON.stringify(legalBody(OLD_NAME, readLegalVersion(db))));
    check("контроль: реквизиты возвращены", restoreLegal.status === 200, restoreLegal.body.slice(0, 200));

    console.log("\nКарточка заявки:");
    const card = visible((await request(port, "GET", `/admin/bookings/${acceptedId}`, { Cookie: cookie })).body);
    const cardRaw = (await request(port, "GET", `/admin/bookings/${acceptedId}`, { Cookie: cookie })).body;
    check("с записью: оба документа, дата, ссылка на редакцию гостя", card.includes("Условия бронирования, оплаты и отмены") && card.includes("Согласие на обработку персональных данных") && card.includes("Редакция от ") && cardRaw.includes(`acceptance=${acceptedId}`) && !card.includes("Согласие дано до учёта редакций"));
    const legacyCard = visible((await request(port, "GET", `/admin/bookings/${oldTabId}`, { Cookie: cookie })).body);
    check("заявка старого кода: «Согласие дано до учёта редакций», как раньше", legacyCard.includes("Согласие дано до учёта редакций") && !legacyCard.includes("Согласие отмечено"));
    {
      const damaged = await post({ ...stay("Гость с повреждённой записью"), acceptedEditions: current() });
      const damagedId = JSON.parse(damaged.body).id as number;
      db.prepare("UPDATE bookings SET document_acceptance = '{сбой' WHERE id = ?").run(damagedId);
      const damagedCard = visible((await request(port, "GET", `/admin/bookings/${damagedId}`, { Cookie: cookie })).body);
      check("запись не прочитать: об этом и сказано, согласие не утверждается", damagedCard.includes("Запись о согласии не удалось прочитать") && !damagedCard.includes("Согласие дано до учёта редакций") && !damagedCard.includes("Согласие отмечено"));
    }
    const threeCard = (await request(port, "GET", `/admin/bookings/${threeRows[1].id}`, { Cookie: cookie }));
    check("заявка из нескольких номеров: карточка одна, по первой строке", threeCard.status >= 300 && String(threeCard.headers.location).endsWith(`/admin/bookings/${threeId}`));
    const threeView = visible((await request(port, "GET", `/admin/bookings/${threeId}`, { Cookie: cookie })).body);
    check("заявка из нескольких номеров: документы один раз", threeView.split("Согласие отмечено при отправке заявки").length === 2);
    const adminCreated = await request(port, "POST", "/api/admin/bookings", { ...json, ...asAdmin }, JSON.stringify({ ...stay("Ручная бронь"), status: "confirmed" }));
    const adminId = (JSON.parse(adminCreated.body).booking?.id ?? JSON.parse(adminCreated.body).id) as number;
    const adminCard = visible((await request(port, "GET", `/admin/bookings/${adminId}`, { Cookie: cookie })).body);
    check("ручная бронь: без поля проходит, блока нет и согласие не приписано", adminCreated.status === 201 && acceptanceOf(adminId) === null && !adminCard.includes("Согласие дано до учёта редакций") && !adminCard.includes("Согласие отмечено"), adminCreated.body.slice(0, 200));

    console.log("\nПравка заявки:");
    {
      const rows = getRequestRows(threeId);
      const anchor = rows[0];
      const recordBefore = db.prepare("SELECT document_acceptance FROM bookings WHERE id = ?").pluck().get(threeId);
      const asEdit = (list: typeof rows) => ({ checkIn: anchor.checkIn, checkOut: anchor.checkOut, guestName: anchor.guestName, contact: anchor.contact, contactEmail: anchor.contactEmail, rooms: list.map((row) => ({ rowId: row.id, roomId: row.roomId, guests: row.guests, children: row.children, upsellIds: row.upsellIds })) });
      const fewer = updateRequest(threeId, asEdit(rows.slice(0, 2)), { today: hotelToday(), expectedVersion: requestEditVersion(anchor, rows) });
      check("контроль: номер убран", fewer.ok, JSON.stringify(fewer).slice(0, 200));
      const afterFewer = getRequestRows(threeId);
      const more = updateRequest(threeId, { ...asEdit(afterFewer), rooms: [...asEdit(afterFewer).rooms, { roomId: rooms[0].id, guests: 1, children: 0, upsellIds: [] } as never] }, { today: hotelToday(), expectedVersion: requestEditVersion(afterFewer[0], afterFewer) });
      check("контроль: номер добавлен", more.ok, JSON.stringify(more).slice(0, 200));
      const finalRows = db.prepare("SELECT document_acceptance FROM bookings WHERE request_id = ? ORDER BY id").pluck().all(threeId) as (string | null)[];
      check("запись на месте и одна", finalRows[0] === recordBefore && finalRows.slice(1).every((value) => value === null) && finalRows.length === 3, String(finalRows.length));
    }

    console.log("\nСхема, старый код и очистка:");
    const columns = (db.prepare("PRAGMA table_info(bookings)").all() as { name: string; notnull: number; dflt_value: unknown }[]);
    const column = columns.at(-1);
    check("колонка последняя, необязательная, без значения по умолчанию", column?.name === "document_acceptance" && column.notnull === 0 && column.dflt_value === null);
    const oldInsert = insertAsOldCode(600);
    check("запрос старого кода: вставка работает, записи нет, карточка как у старой заявки", acceptanceOf(oldInsert) === null && visible((await request(port, "GET", `/admin/bookings/${oldInsert}`, { Cookie: cookie })).body).includes("Согласие дано до учёта редакций"));
    const sources = spawnSync("grep", ["-rln", "document_acceptance", "lib", "app", "components"], { encoding: "utf8" }).stdout.trim().split("\n").sort();
    check("колонку знают только схема, миграция и слой заявок", sources.join() === ["lib/db/bookings.ts", "lib/db/migrate.ts", "lib/db/schema.sql", "lib/documentAcceptance.ts"].sort().join(), sources.join());
    const bookingsSource = fs.readFileSync("lib/db/bookings.ts", "utf8");
    check("запись колонки только при вставке заявки", !/UPDATE[^`"]*document_acceptance/.test(bookingsSource));

    const cleared2 = spawnSync(TSX, ["scripts/clear-bookings.ts"], { encoding: "utf-8", env });
    check("контроль: очистка отработала", cleared2.status === 0, cleared2.stderr.slice(0, 200));
    check("после очистки: записей о согласии не осталось", (db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE document_acceptance IS NOT NULL").get() as { n: number }).n === 0);
    const reused = await post({ ...stay("После очистки"), acceptedEditions: current() });
    const reusedId = JSON.parse(reused.body).id as number;
    check("после очистки: номера заново, запись только своя", reused.status === 200 && reusedId === 1 && acceptanceOf(reusedId)?.find((e) => e.role === "consent")?.editionId === current().consent, reused.body.slice(0, 200));

    console.log("\nРеквизиты: ручка:");
    const version = (await import("@/lib/db/legalDetails")).readLegalVersion(db);
    const stored = (await import("@/lib/db/legalDetails")).readLegalDetails(db);
    for (const [field, value] of [["name", "[Название]"], ["inn", "[ИНН]"], ["legalAddress", "Город, ул. [улица]"], ["category", "]"]] as const) {
      const reply = await request(port, "PUT", "/api/admin/legal-details", { ...json, ...asAdmin }, JSON.stringify({ ...legalBody(OLD_NAME, version), [field]: value }));
      const data = JSON.parse(reply.body);
      check(`${field} = ${value}: 400, ошибка у поля`, reply.status === 400 && data.error === "invalid_fields" && String(data.fields?.[field]).includes("квадратные скобки"), reply.body.slice(0, 200));
    }
    check("реквизиты не изменились", JSON.stringify((await import("@/lib/db/legalDetails")).readLegalDetails(db)) === JSON.stringify(stored));
    const fine = await request(port, "PUT", "/api/admin/legal-details", { ...json, ...asAdmin }, JSON.stringify(legalBody("Обычное название", version)));
    check("контроль: без скобок сохраняется", fine.status === 200, fine.body.slice(0, 200));

    check("сервер без необработанных ошибок", !/⨯|Unhandled|TypeError|SqliteError/.test(serverLog), serverLog.split("\n").filter((line) => /⨯|Unhandled|TypeError|SqliteError/.test(line)).slice(0, 3).join(" | "));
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

const publisherArg = process.argv.find((arg) => arg.startsWith("--publisher="));
(publisherArg ? publisher(Number(publisherArg.split("=")[1])).then(() => process.exit(0)) : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
