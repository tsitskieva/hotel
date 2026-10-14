import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";

/**
 * Фото услуги в редакторе и атомарный PATCH (C7, M4):
 *
 *   npm run check:service-media            # сервер next dev
 *   npm run check:service-media -- --prod  # next build + next start
 *   npm run check:service-media -- --skip-http   # без сервера
 *
 * 1. логика формы: фото уходят в PATCH только если их меняли; expected — как отдал сервер;
 * 2. сервер: успешная правка (состав, порядок, подписи), неизменённые фото не трогаются, замена и
 *    удаление касаются только этой услуги (другое использование того же файла и файл целы), подпись
 *    принадлежит связи; недопустимая привязка и key_image_required — по итоговому состоянию, без
 *    записи вместе с текстами; первое фото = обложка карточки и окна подробностей (C6);
 * 3. две вкладки: конфликт состава, порядка и подписи при прежнем списке → media_conflict без
 *    записи (тексты тоже), успешный повтор после обновления, независимость текстовых и фото-правок;
 * 4. гонка двух процессов на одном expected: потерянных обновлений нет;
 * 5. браузерная загрузка: тексты ошибок (413/503/403/сеть/отмена), проверка до отправки;
 * 6. настоящий HTTP: вход, загрузка → привязка → выдача, 409 с актуальным списком, отказы, страница.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы (scripts/requireScratchDb.ts). Падение — код 1.
 *
 * Обязательна при правке updateService (media), servicePatchSchema, lib/serviceMedia.ts,
 * lib/media/uploadClient.ts, MediaListField и ServiceEditor.
 */

const PROD = process.argv.includes("--prod");
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

// ── Рабочий процесс гонки: общий счётчик «поколений» в подписи первого фото ────────────────

async function worker(): Promise<void> {
  await import("./requireScratchDb");
  const { updateService } = await import("@/lib/db/services");
  const argv = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
  const serviceId = argv("service");
  const rounds = Number(argv("rounds") || "1");
  const db = new Database(process.env.DATABASE_PATH!);
  const gens: number[] = [];
  let conflicts = 0;
  for (let i = 0; i < rounds; i++) {
    const rows = db.prepare("SELECT media_id AS mediaId, alt FROM service_media WHERE service_id = ? ORDER BY sort_order, media_id").all(serviceId) as { mediaId: number; alt: string | null }[];
    const gen = Number(/^gen-(\d+)$/.exec(rows[0]?.alt ?? "")?.[1] ?? 0);
    const items = rows.map((r, index) => ({ mediaId: r.mediaId, alt: index === 0 ? `gen-${gen + 1}` : r.alt }));
    await sleep(Math.random() * 3); // окно между чтением и записью
    const result = updateService(serviceId, { media: { items, expected: rows } });
    if (result.ok) gens.push(gen + 1);
    else if (result.error === "media_conflict") conflicts++;
    else throw new Error(`неожиданный отказ: ${result.error}`);
  }
  db.close();
  process.stdout.write(JSON.stringify({ gens, conflicts }));
}

function runWorker(env: NodeJS.ProcessEnv, args: string[]): Promise<{ gens: number[]; conflicts: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [path.join("scripts", "service-media-check.ts"), "--worker", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out || "{}")) : reject(new Error(`код ${code}\n${err}`))));
  });
}

// ── HTTP ──────────────────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function request(port: number, method: string, urlPath: string, options: { headers?: http.OutgoingHttpHeaders; body?: Buffer | string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers: options.headers, agent: false }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const json = (reply: Reply): Record<string, unknown> => {
  try {
    return JSON.parse(reply.body.toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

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

// ── Основная проверка ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-service-media-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}\nБаза: ${DB_FILE}\nФото: ${MEDIA}`);
  const workingMedia = path.resolve("data", "media");
  const workingMediaBefore = fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет";
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const admin = { email: "svc-media@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: admin.email,
    ADMIN_PASSWORD: admin.password,
    ADMIN_EMAIL_TO: "svc-media@example.com",
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.svc-media.invalid",
    SMTP_USER: "svc-media",
    SMTP_PASS: "svc-media",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const svc = await import("@/lib/db/services");
    const { getKeyServiceCards } = await import("@/lib/showcase");
    const life = await import("@/lib/db/mediaLifecycle");
    const { runMediaCleanup } = await import("@/lib/media/cleanup");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    const { buildMediaPatch, toPhotoForms, SERVICE_MEDIA_MAX } = await import("@/lib/serviceMedia");
    const { servicePatchSchema } = await import("@/lib/validation");
    const { preflightProblem, uploadImage } = await import("@/lib/media/uploadClient");

    const upload = async (): Promise<{ id: number; path: string }> => {
      const data = await sharp(randomBytes(160 * 120 * 3), { raw: { width: 160, height: 120, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal: new AbortController().signal, db, mediaDir: MEDIA },
        { gates: createGates(4, 1) }
      );
      if (!result.ok) throw new Error(`загрузка не прошла: ${result.error}`);
      return result.media;
    };
    const dump = (id: string) =>
      JSON.stringify([
        db.prepare("SELECT * FROM services WHERE id = ?").get(id),
        db.prepare("SELECT * FROM service_media WHERE service_id = ? ORDER BY sort_order, media_id").all(id),
        db.prepare("SELECT * FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id),
      ]);
    const images = (id: string) => svc.getServiceForAdmin(id)!.images;
    const expectedOf = (id: string) => images(id).map(({ mediaId, alt }) => ({ mediaId, alt }));
    const order = (id: string) => images(id).map((i) => i.mediaId).join();
    const newService = (name: string) => svc.createService({ name, description: "", price: 0, unit: "once" }).id;
    const mediaRow = (id: number) => db.prepare("SELECT * FROM media WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    fs.mkdirSync(MEDIA, { recursive: true });

    // ── 1. Логика формы ──
    console.log("\n1. Логика формы (lib/serviceMedia.ts):");
    const base = [
      { mediaId: 1, path: "/media/a.jpg", alt: null },
      { mediaId: 2, path: "/media/b.jpg", alt: "  Холл " },
      { mediaId: 3, path: "/media/c.jpg", alt: "" },
    ];
    check("фото не менялись — в PATCH их нет", buildMediaPatch(base, toPhotoForms(base)) === undefined);
    const forms = toPhotoForms(base);
    check("пробелы и «пустая подпись» вместо null не считаются правкой", buildMediaPatch(base, forms.map((f) => ({ ...f, alt: f.alt.trim() === "" ? "   " : f.alt.trim() }))) === undefined);
    const reordered = buildMediaPatch(base, [forms[1]!, forms[0]!, forms[2]!]);
    check("порядок — правка; items в новом порядке, подписи нормализованы", reordered?.items.map((i) => i.mediaId).join() === "2,1,3" && reordered.items[0]!.alt === "Холл");
    check("expected — ровно как отдал сервер (порядок, подписи как есть, включая пробелы)", JSON.stringify(reordered?.expected) === JSON.stringify([{ mediaId: 1, alt: null }, { mediaId: 2, alt: "  Холл " }, { mediaId: 3, alt: "" }]));
    check("правка только подписи", buildMediaPatch(base, [{ ...forms[0]!, alt: "Фасад" }, forms[1]!, forms[2]!])?.items[0]?.alt === "Фасад");
    check("удаление и добавление — правки", buildMediaPatch(base, forms.slice(1))?.items.length === 2 && buildMediaPatch(base, [...forms, { mediaId: 9, path: "/media/z.jpg", alt: "" }])?.items.length === 4);
    check("схема PATCH принимает media и отвергает лишние поля и неверные id", servicePatchSchema.safeParse({ media: { items: [{ mediaId: 1, alt: null }], expected: [] } }).success &&
      !servicePatchSchema.safeParse({ media: { items: [{ mediaId: 0, alt: null }], expected: [] } }).success &&
      !servicePatchSchema.safeParse({ media: { items: [{ mediaId: 1, alt: null, x: 1 }], expected: [] } }).success &&
      !servicePatchSchema.safeParse({ media: { items: [] } }).success &&
      !servicePatchSchema.safeParse({ media: { items: Array.from({ length: SERVICE_MEDIA_MAX + 1 }, (_, i) => ({ mediaId: i + 1, alt: null })), expected: [] } }).success);

    // ── 2. Сервер ──
    console.log("\n2. Сервер: успешная правка, порядок, подписи, замена, удаление:");
    const s1 = newService("Услуга A");
    const s2 = newService("Услуга B");
    const [pa, pb, pc, pd] = [await upload(), await upload(), await upload(), await upload()];

    const r1 = svc.updateService(s1, { name: "Услуга A (новая)", media: { items: [{ mediaId: pa.id, alt: "Фасад" }, { mediaId: pb.id, alt: null }, { mediaId: pc.id, alt: null }], expected: [] } });
    const after1 = svc.getServiceForAdmin(s1)!;
    check("успех: три фото, порядок и подпись записаны, текст тоже", r1.ok && order(s1) === `${pa.id},${pb.id},${pc.id}` && after1.images[0]!.alt === "Фасад" && after1.name === "Услуга A (новая)");
    check("в ответе админки у каждого фото mediaId, адрес и подпись", after1.images.every((i) => typeof i.mediaId === "number" && i.path.startsWith("/media/")));
    check("привязка сняла пометку «не используется»", mediaRow(pa.id)!.orphaned_at === null && mediaRow(pb.id)!.orphaned_at === null);
    check("подпись принадлежит связи: у файла media.alt не появилась", mediaRow(pa.id)!.alt === null);
    check("время правки услуги обновилось", after1.updatedAt !== null);

    // Тот же файл в другой услуге с другой подписью
    svc.updateService(s2, { media: { items: [{ mediaId: pa.id, alt: "Другая подпись" }, { mediaId: pb.id, alt: null }], expected: [] } });
    const s2Before = JSON.stringify(images(s2));

    const r2 = svc.updateService(s1, { media: { items: [{ mediaId: pc.id, alt: null }, { mediaId: pa.id, alt: "Фасад, вид с улицы" }, { mediaId: pb.id, alt: null }], expected: expectedOf(s1) } });
    check("порядок и подпись: записаны, первое фото сменилось", r2.ok && order(s1) === `${pc.id},${pa.id},${pb.id}` && images(s1)[1]!.alt === "Фасад, вид с улицы");
    check("подпись и порядок в этой услуге не меняют другую услугу с тем же файлом", JSON.stringify(images(s2)) === s2Before && images(s2)[0]!.alt === "Другая подпись");

    const dumpBeforeNoMedia = JSON.stringify(db.prepare("SELECT * FROM service_media WHERE service_id = ?").all(s1));
    const r3 = svc.updateService(s1, { description: "Только текст" });
    check("правка без media: фото не тронуты (строки service_media те же)", r3.ok && JSON.stringify(db.prepare("SELECT * FROM service_media WHERE service_id = ?").all(s1)) === dumpBeforeNoMedia);
    const dumpBeforeNoop = dump(s1);
    const r4 = svc.updateService(s1, { media: { items: expectedOf(s1), expected: expectedOf(s1) } });
    check("media без изменений: успех, ничего не записано", r4.ok && dump(s1) === dumpBeforeNoop);

    // Замена: на месте старого — новый, другое использование старого цело
    const r5 = svc.updateService(s1, { media: { items: [{ mediaId: pc.id, alt: null }, { mediaId: pd.id, alt: "Фасад, вид с улицы" }, { mediaId: pb.id, alt: null }], expected: expectedOf(s1) } });
    check("замена фото на месте: новый файл на той же позиции с той же подписью", r5.ok && order(s1) === `${pc.id},${pd.id},${pb.id}`);
    check("замена в одной услуге не меняет другую (там файл pa остался)", JSON.stringify(images(s2)) === s2Before && mediaRow(pa.id) !== undefined && fs.existsSync(path.join(MEDIA, path.basename(pa.path))));

    // Удаление: связь снимается, файл остаётся для уборки
    const r6 = svc.updateService(s1, { media: { items: [{ mediaId: pc.id, alt: null }], expected: expectedOf(s1) } });
    check("удаление из услуги: остались только нужные связи", r6.ok && order(s1) === String(pc.id));
    check("файл и строка убранного фото целы: редактор ничего физически не удаляет", [pd, pb].every((m) => mediaRow(m.id) !== undefined && fs.existsSync(path.join(MEDIA, path.basename(m.path)))));
    check("pd теперь нигде не используется, pb — используется второй услугой", !life.isMediaReferenced(db, pd.id) && life.isMediaReferenced(db, pb.id));
    const dry = runMediaCleanup(db, MEDIA, { apply: false });
    check("уборка (dry-run) видит pd кандидатом на пометку, pb — нет; ничего не удалено", dry.toMark.some((m) => m.id === pd.id) && !dry.toMark.some((m) => m.id === pb.id) && fs.existsSync(path.join(MEDIA, path.basename(pd.path))));

    // Независимые контексты: номера
    const category = (db.prepare("SELECT id FROM room_categories LIMIT 1").get() as { id: string }).id;
    db.prepare("INSERT INTO room_category_media (category_id, media_id, sort_order) VALUES (?, ?, 77)").run(category, pc.id);
    svc.updateService(s1, { media: { items: [], expected: expectedOf(s1) } });
    check("фото номера и услуги независимы: убрали из услуги — в галерее номера осталось", db.prepare("SELECT 1 FROM room_category_media WHERE category_id = ? AND media_id = ?").get(category, pc.id) !== undefined && life.isMediaReferenced(db, pc.id));
    db.prepare("DELETE FROM room_category_media WHERE category_id = ? AND media_id = ?").run(category, pc.id);

    console.log("\n   Недопустимая привязка и итоговое состояние (всё или ничего):");
    const s3 = newService("Услуга C");
    svc.updateService(s3, { media: { items: [{ mediaId: pa.id, alt: null }, { mediaId: pb.id, alt: null }], expected: [] } });
    const atomicBefore = dump(s3);
    const missing = svc.updateService(s3, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: [{ mediaId: pa.id, alt: null }, { mediaId: 99_999_999, alt: null }], expected: expectedOf(s3) } });
    check("несуществующий mediaId: media_missing, ничего не записано (включая имя)", !missing.ok && missing.error === "media_missing" && dump(s3) === atomicBefore);
    const trashedAsset = await upload();
    db.prepare("UPDATE media SET orphaned_at = datetime('now','-3 days'), trashed_at = datetime('now','-1 days') WHERE id = ?").run(trashedAsset.id);
    const trashed = svc.updateService(s3, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: [{ mediaId: pa.id, alt: null }, { mediaId: trashedAsset.id, alt: null }], expected: expectedOf(s3) } });
    check("фото из корзины: media_trashed, ничего не записано", !trashed.ok && trashed.error === "media_trashed" && dump(s3) === atomicBefore);
    const dup = svc.updateService(s3, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: [{ mediaId: pa.id, alt: null }, { mediaId: pa.id, alt: "x" }], expected: expectedOf(s3) } });
    check("один файл дважды: media_duplicate, ничего не записано", !dup.ok && dup.error === "media_duplicate" && dump(s3) === atomicBefore);
    const many = svc.updateService(s3, { media: { items: Array.from({ length: SERVICE_MEDIA_MAX + 1 }, (_, i) => ({ mediaId: i + 1, alt: null })), expected: expectedOf(s3) } });
    check(`больше ${SERVICE_MEDIA_MAX} фото: media_too_many`, !many.ok && many.error === "media_too_many" && dump(s3) === atomicBefore);
    const otherFail = svc.updateService(s3, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", public: { visible: true, representation: "key" }, media: { items: [{ mediaId: pb.id, alt: "новая" }], expected: expectedOf(s3) } });
    check("фото корректны, но другое правило отказало (ключевой без текста): фото тоже не записаны", !otherFail.ok && dump(s3) === atomicBefore);
    check("прямая привязка из корзины в обход редактора отвергается триггером базы", (() => { try { db.prepare("INSERT INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 50)").run(s3, trashedAsset.id); return false; } catch (e) { return /media_trashed/.test((e as Error).message); } })());

    console.log("\n   key_image_required — по итоговому состоянию той же транзакции:");
    const keyCards = getKeyServiceCards();
    check("в базе есть ключевые услуги для проверки", keyCards.length >= 2);
    const kid = keyCards[0]!.id;
    const kBefore = dump(kid);
    const noPhotos = svc.updateService(kid, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: [], expected: expectedOf(kid) } });
    check("убрать все фото у показанной ключевой: key_image_required, ничего не записано", !noPhotos.ok && noPhotos.error === "key_image_required" && dump(kid) === kBefore);
    const hideAndClear = svc.updateService(kid, { public: { visible: false }, media: { items: [], expected: expectedOf(kid) } });
    check("скрыть и убрать фото в одной правке — можно (итоговое состояние допустимо)", hideAndClear.ok && images(kid).length === 0);
    const showNoPhoto = svc.updateService(kid, { public: { visible: true } });
    check("показать ключевую без фото: key_image_required", !showNoPhoto.ok && showNoPhoto.error === "key_image_required");
    const kPhoto = await upload();
    const showWithPhoto = svc.updateService(kid, { public: { visible: true }, media: { items: [{ mediaId: kPhoto.id, alt: "Карточка ключевой" }], expected: [] } });
    check("показать ключевую и добавить фото в той же правке — можно", showWithPhoto.ok && images(kid).length === 1);
    const card = getKeyServiceCards().find((c) => c.id === kid);
    check("первое фото = обложка карточки ключевой услуги, подпись берётся с неё", card?.image?.src === kPhoto.path && card.image.alt === "Карточка ключевой");
    const k2 = await upload();
    svc.updateService(kid, { public: { popupEnabled: true, popupDescription: "Подробности для проверки" }, media: { items: [{ mediaId: k2.id, alt: "Новая главная" }, { mediaId: kPhoto.id, alt: "Карточка ключевой" }], expected: expectedOf(kid) } });
    const card2 = getKeyServiceCards().find((c) => c.id === kid);
    check("порядок: главным стало новое первое — на карточке и в окне подробностей (C6)", card2?.image?.src === k2.path && card2.popup?.image?.src === k2.path && card2.popup.image.alt === "Новая главная");

    // ── 3. Две вкладки ──
    console.log("\n3. Две вкладки: конфликты и независимые правки:");
    const s4 = newService("Две вкладки");
    const [q1, q2, q3, q4] = [await upload(), await upload(), await upload(), await upload()];
    svc.updateService(s4, { media: { items: [{ mediaId: q1.id, alt: null }, { mediaId: q2.id, alt: null }, { mediaId: q3.id, alt: null }], expected: [] } });
    const open = (): { expected: ReturnType<typeof expectedOf>; name: string } => ({ expected: expectedOf(s4), name: svc.getServiceForAdmin(s4)!.name });
    const tabA = open();
    const tabB = open();
    // B меняет порядок
    check("вкладка B: порядок изменён", svc.updateService(s4, { media: { items: [{ mediaId: q3.id, alt: null }, { mediaId: q1.id, alt: null }, { mediaId: q2.id, alt: null }], expected: tabB.expected } }).ok);
    const afterB = dump(s4);
    const conflictOrder = svc.updateService(s4, { name: "Текст вкладки A", description: "Описание A", media: { items: [{ mediaId: q2.id, alt: null }, { mediaId: q1.id, alt: null }, { mediaId: q3.id, alt: null }], expected: tabA.expected } });
    check("вкладка A со старым expected: media_conflict (порядок)", !conflictOrder.ok && conflictOrder.error === "media_conflict");
    check("конфликт: ни фото, ни тексты этой правки не записаны", dump(s4) === afterB && svc.getServiceForAdmin(s4)!.name === tabA.name);
    check("в ответе об отказе — актуальные фото (с mediaId, адресом, подписью)", !conflictOrder.ok && conflictOrder.error === "media_conflict" && conflictOrder.current.map((i) => i.mediaId).join() === `${q3.id},${q1.id},${q2.id}` && conflictOrder.current.every((i) => i.path.startsWith("/media/")));

    // Конфликт подписи при прежнем списке и порядке
    const tabC = open();
    const tabD = open();
    svc.updateService(s4, { media: { items: [{ mediaId: q3.id, alt: "Подпись из вкладки D" }, { mediaId: q1.id, alt: null }, { mediaId: q2.id, alt: null }], expected: tabD.expected } });
    const sameList = svc.updateService(s4, { name: "Не запишется", media: { items: [{ mediaId: q3.id, alt: null }, { mediaId: q1.id, alt: "Моя подпись" }, { mediaId: q2.id, alt: null }], expected: tabC.expected } });
    check("состав и порядок те же, изменилась только подпись: media_conflict", !sameList.ok && sameList.error === "media_conflict" && order(s4) === `${q3.id},${q1.id},${q2.id}` && svc.getServiceForAdmin(s4)!.name === tabA.name);
    // Конфликт состава
    const tabE = open();
    svc.updateService(s4, { media: { items: [...expectedOf(s4), { mediaId: q4.id, alt: null }], expected: tabE.expected } });
    const comp = svc.updateService(s4, { media: { items: expectedOf(s4).slice(0, 2), expected: tabE.expected } });
    check("в другой вкладке добавили фото: удаление по старому expected — media_conflict", !comp.ok && comp.error === "media_conflict" && images(s4).length === 4);

    // Успешный повтор после обновления: берём current из ответа, повторяем свои правки + текст
    const tabF = { expected: !comp.ok && comp.error === "media_conflict" ? comp.current.map(({ mediaId, alt }) => ({ mediaId, alt })) : [] };
    const retry = svc.updateService(s4, { name: "Текст после обновления", media: { items: tabF.expected.slice(0, 3), expected: tabF.expected } });
    check("повтор с актуальным expected: фото и текст записаны вместе", retry.ok && images(s4).length === 3 && svc.getServiceForAdmin(s4)!.name === "Текст после обновления");

    // Независимость текстовых и фото-правок
    const tabG = open();
    const tabH = open();
    check("вкладка G правит только текст — без media конфликта нет", svc.updateService(s4, { description: "Описание из G" }).ok);
    const mediaOnly = svc.updateService(s4, { media: { items: [...tabH.expected].reverse(), expected: tabH.expected } });
    check("вкладка H правит фото по expected, текст G не затёрт", mediaOnly.ok && svc.getServiceForAdmin(s4)!.description === "Описание из G" && order(s4) === [...tabH.expected].reverse().map((i) => i.mediaId).join());
    void tabG;
    const textOnly = svc.updateService(s4, { name: "Текст из вкладки со старой базой" });
    check("текст из вкладки, где фото устарели, пишется (last-write-wins полей не менялся), фото не тронуты", textOnly.ok && order(s4) === [...tabH.expected].reverse().map((i) => i.mediaId).join());

    // ── 4. Гонка процессов ──
    console.log("\n4. Два процесса на одном expected: потерянных обновлений нет:");
    const s5 = newService("Гонка");
    const [g1, g2] = [await upload(), await upload()];
    svc.updateService(s5, { media: { items: [{ mediaId: g1.id, alt: "gen-0" }, { mediaId: g2.id, alt: null }], expected: [] } });
    const [w1, w2] = await Promise.all([runWorker(env, [`--service=${s5}`, "--rounds=40"]), runWorker(env, [`--service=${s5}`, "--rounds=40"])]);
    const all = [...w1.gens, ...w2.gens].sort((a, b) => a - b);
    const contiguous = all.every((g, i) => g === i + 1);
    const finalGen = Number(/^gen-(\d+)$/.exec(images(s5)[0]?.alt ?? "")?.[1] ?? -1);
    check(
      `успешных записей ${all.length} (процесс 1: ${w1.gens.length}, процесс 2: ${w2.gens.length}), конфликтов ${w1.conflicts + w2.conflicts}`,
      w1.gens.length > 0 && w2.gens.length > 0 && w1.conflicts + w2.conflicts > 0,
      JSON.stringify({ w1: w1.gens.length, w2: w2.gens.length, conflicts: w1.conflicts + w2.conflicts })
    );
    check("каждое «поколение» записано ровно один раз: ни одна запись по одному expected не прошла дважды", contiguous && finalGen === all.length, `итог gen-${finalGen}, записей ${all.length}`);
    check("состав фото после гонки целый (2 фото, порядок прежний)", order(s5) === `${g1.id},${g2.id}`);

    // ── 5. Браузерная загрузка: тексты ошибок ──
    console.log("\n5. Загрузка в браузере (lib/media/uploadClient.ts), ответы сервера подменены:");
    const realFetch = globalThis.fetch;
    const g = globalThis as unknown as { window?: { location: { assign: (url: string) => void } } };
    let redirected = "";
    g.window = { location: { assign: (url) => (redirected = url) } };
    const file = new File([new Uint8Array(10)], "фото.jpg", { type: "image/jpeg" });
    const asFetch = (impl: () => Promise<Response>) => (globalThis.fetch = (async () => impl()) as typeof fetch);
    try {
      asFetch(async () => new Response(JSON.stringify({ message: "Фото в формате HEIC/HEIF пока не поддерживаются. Сохраните его как JPEG." }), { status: 415 }));
      let r = await uploadImage(file);
      check("отказ сервера: показывается его текст (HEIC → подсказка про JPEG) с именем файла", !r.ok && /фото\.jpg/.test(r.message) && /JPEG/.test(r.message));
      asFetch(async () => new Response("<html>413 Request Entity Too Large</html>", { status: 413 }));
      r = await uploadImage(file);
      check("413 от прокси (не JSON): понятный текст, а не «ошибка»", !r.ok && /слишком большой/.test(r.message) && !/html/i.test(r.message));
      asFetch(async () => new Response("", { status: 503 }));
      r = await uploadImage(file);
      check("503: «сервер занят, подождите»", !r.ok && /занят/.test(r.message));
      asFetch(async () => new Response(JSON.stringify({ error: "bad_origin" }), { status: 403 }));
      r = await uploadImage(file);
      check("403 (Origin): предлагает обновить страницу", !r.ok && /Обновите страницу/.test(r.message));
      asFetch(async () => Promise.reject(new TypeError("fetch failed")));
      r = await uploadImage(file);
      check("нет сети: «нет связи», не успех", !r.ok && /нет связи/.test(r.message));
      asFetch(async () => Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      r = await uploadImage(file);
      check("отмена пользователем: aborted, без сообщения об ошибке", !r.ok && r.aborted === true);
      asFetch(async () => new Response("", { status: 401 }));
      r = await uploadImage(file);
      check("сессия истекла (401): переход на вход, не успех", !r.ok && redirected === "/admin/login");
      asFetch(async () => new Response(JSON.stringify({ media: { id: 7, path: "/media/x.jpg", width: 1, height: 1, bytes: 1, mime: "image/jpeg" }, outcome: "existing" }), { status: 200 }));
      r = await uploadImage(file);
      check("успех: описание мастера; existing помечается как повтор", r.ok && r.media.id === 7 && r.reused);
    } finally {
      globalThis.fetch = realFetch;
      delete g.window;
    }
    check("до отправки отклоняются пустой файл и файл больше 25 МБ", preflightProblem({ name: "a.jpg", size: 0 }) !== null && preflightProblem({ name: "b.jpg", size: 26 * 1024 * 1024 }) !== null && preflightProblem({ name: "c.jpg", size: 1024 }) === null);

    // ── 6. HTTP ──
    http: {
      if (SKIP_HTTP) break http;
      console.log(`\n6. Настоящий HTTP (${PROD ? "next build + next start" : "next dev"}):`);
      const port = await freePort();
      const distDir = path.join("tmp", PROD ? "first-run-check" : "race-check", "next");
      const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir, ...(PROD ? { NODE_ENV: "production" } : {}) };
      delete serverEnv.NODE_OPTIONS;
      const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
      if (PROD) {
        const build = spawnSync(bin, ["build"], { env: serverEnv, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
        check("next build без ошибок", build.status === 0, `${build.stdout?.slice(-1500)}\n${build.stderr?.slice(-1500)}`);
        if (build.status !== 0) throw new Error("сборка не прошла");
      }
      let serverLog = "";
      server = spawn(bin, [PROD ? "start" : "dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true });
      server.stdout?.on("data", (d) => (serverLog += d));
      server.stderr?.on("data", (d) => (serverLog += d));
      const deadline = Date.now() + 120_000;
      let up = false;
      while (Date.now() < deadline && server.exitCode === null && !up) {
        up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((r) => r.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      const origin = `http://127.0.0.1:${port}`;
      const login = await request(port, "POST", "/api/admin/auth/login", { headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(admin) });
      const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0] ?? "";
      check("вход в админку выполнен", login.status === 200 && cookie.startsWith("admin_session="));
      const authed = { Cookie: cookie, Origin: origin };
      const patch = (id: string, body: unknown, headers: http.OutgoingHttpHeaders = authed) =>
        request(port, "PATCH", `/api/admin/services/${id}`, { headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
      const postFile = (data: Buffer) => request(port, "POST", "/api/admin/media", { headers: { ...authed, "Content-Type": "image/jpeg", "Content-Length": data.length }, body: data });

      const hs = newService("HTTP-услуга");
      check("PATCH без входа: 401", (await patch(hs, { name: "x" }, {})).status === 401);

      const jpeg = async () => sharp(randomBytes(200 * 150 * 3), { raw: { width: 200, height: 150, channels: 3 } }).jpeg().toBuffer();
      const up1 = json(await postFile(await jpeg())) as { media?: { id: number; path: string } };
      const up2 = json(await postFile(await jpeg())) as { media?: { id: number; path: string } };
      check("загрузка через настоящую ручку M2 даёт id и адрес", Boolean(up1.media?.id) && Boolean(up2.media?.id));
      const attach = await patch(hs, { name: "HTTP-услуга (с фото)", media: { items: [{ mediaId: up1.media!.id, alt: "Первое" }, { mediaId: up2.media!.id, alt: null }], expected: [] } });
      const attached = json(attach) as { service?: { name: string; images: { mediaId: number; path: string; alt: string | null }[] } };
      check("PATCH с media: 200, в ответе service.images (новая база для expected)", attach.status === 200 && attached.service?.images.length === 2 && attached.service.images[0]!.mediaId === up1.media!.id && attached.service.images[0]!.alt === "Первое");
      const served = await request(port, "GET", up1.media!.path);
      check("прикреплённое фото отдаётся с адреса /media/…", served.status === 200 && sha(served.body) === up1.media!.path.slice(7, 71));

      const staleExpected = [{ mediaId: up1.media!.id, alt: "Первое" }, { mediaId: up2.media!.id, alt: null }];
      check("вкладка B переставила фото: 200", (await patch(hs, { media: { items: [staleExpected[1], staleExpected[0]], expected: staleExpected } })).status === 200);
      const dumpAfterB = dump(hs);
      const stale = await patch(hs, { name: "ТЕКСТ ВКЛАДКИ A", media: { items: [{ mediaId: up1.media!.id, alt: "Моя" }, { mediaId: up2.media!.id, alt: null }], expected: staleExpected } });
      const staleBody = json(stale) as { error?: string; current?: { mediaId: number; path: string; alt: string | null }[] };
      check("устаревшая вкладка: 409 media_conflict, в теле — актуальные фото", stale.status === 409 && staleBody.error === "media_conflict" && staleBody.current?.map((i) => i.mediaId).join() === `${up2.media!.id},${up1.media!.id}`);
      check("при 409 в базе ничего не изменилось (имя вкладки A не записано)", dump(hs) === dumpAfterB);
      const fresh = (staleBody.current ?? []).map(({ mediaId, alt }) => ({ mediaId, alt }));
      const again = await patch(hs, { name: "ТЕКСТ ВКЛАДКИ A", media: { items: [{ ...fresh[0]!, alt: "Моя" }, fresh[1]!], expected: fresh } });
      check("повтор с актуальным expected: 200, текст и фото записаны", again.status === 200 && (json(again) as { service?: { name: string } }).service?.name === "ТЕКСТ ВКЛАДКИ A");

      const bad = await Promise.all([
        patch(hs, { media: { items: Array.from({ length: SERVICE_MEDIA_MAX + 1 }, (_, i) => ({ mediaId: i + 1, alt: null })), expected: [] } }),
        patch(hs, { media: { items: [] } }),
        patch(hs, { media: { items: [{ mediaId: 1, alt: null, лишнее: 1 }], expected: [] } }),
        patch(hs, { media: { items: [{ mediaId: -3, alt: null }], expected: [] } }),
      ]);
      check("неверное тело media: 400 invalid_input", bad.every((r) => r.status === 400 && json(r).error === "invalid_input"), bad.map((r) => r.status).join());
      const current = ((json(await patch(hs, { description: "проверка" })) as { service: { images: { mediaId: number; alt: string | null }[] } }).service.images).map(({ mediaId, alt }) => ({ mediaId, alt }));
      const dupHttp = await patch(hs, { media: { items: [current[0]!, current[0]!], expected: current } });
      check("один файл дважды: 400 media_duplicate", dupHttp.status === 400 && json(dupHttp).error === "media_duplicate");
      const missHttp = await patch(hs, { media: { items: [current[0]!, { mediaId: 99_999_999, alt: null }], expected: current } });
      check("несуществующий mediaId: 400 media_missing", missHttp.status === 400 && json(missHttp).error === "media_missing");

      const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.from([0, 0, 0, 0]), Buffer.from("mif1heic"), randomBytes(2000)]);
      const heicReply = await postFile(heic);
      check("загрузка HEIC: понятный отказ с подсказкой про JPEG (текст увидит редактор)", heicReply.status === 415 && /JPEG/.test(String(json(heicReply).message)));

      // Редактор показывает фото услуги только там, где их читает сайт: у ключевой и в подробностях обычной.
      // Для разметки переводим услугу в обычную с подробностями (черновик, на сайте её нет)
      const shaped = await patch(hs, { public: { representation: "ordinary", category: "hotel", popupEnabled: true, popupDescription: "Проверка разметки" } });
      check("для проверки разметки услуга — обычная с подробностями", shaped.status === 200, String(shaped.status));
      const page = await request(port, "GET", `/admin/services/${hs}`, { headers: { Cookie: cookie } });
      const html = page.body.toString("utf8");
      check("страница редактора открывается и содержит блок фото, адрес первого фото и кнопки", page.status === 200 && html.includes("Добавить фото") && html.includes(encodeURIComponent(fresh[0]!.mediaId === up2.media!.id ? up2.media!.path : up1.media!.path)));
      check("в разметке плитки: описание для незрячих, ручка перетаскивания, номер, меню «Действия», отметка «Главное» (пункты меню открываются нажатием)", ["Описание фото для незрячих", "Перетащить: фото 1", "Действия: фото 1", "Главное"].every((t) => html.includes(t)) && !html.includes('role="menuitem"'));
      check("в журнале сервера нет необработанных ошибок", !/unhandled|TypeError|ReferenceError|UnhandledPromiseRejection/i.test(serverLog), serverLog.split("\n").filter((l) => /unhandled|Error/i.test(l)).slice(0, 3).join(" | "));
    }
  } finally {
    if (server?.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // уже завершился
      }
    }
    await sleep(500);
    check("рабочая папка data/media не создана и не изменена", (fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет") === workingMediaBefore);
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) {
      fs.writeFileSync("tsconfig.json", tsconfigBefore);
      console.log("  (tsconfig.json был дописан Next и возвращён)");
    }
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}`);
  if (failures.length > 0) process.exit(1);
}

(process.argv.includes("--worker") ? worker() : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
