import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { unreferencedMediaSql } from "@/lib/db/mediaReferences";

/**
 * Фото категорий номеров (C7, «Фото категорий номеров»):
 *
 *   npm run check:room-media            # сервер next dev
 *   npm run check:room-media -- --prod  # next build + next start
 *   npm run check:room-media -- --skip-http   # без сервера
 *
 * 1. переход при открытии базы (lib/db/roomPhotosHandoff.ts): фото конфига — в связи категорий,
 *    по порядку и без подписей; общая с «Главным» строка media; повторное открытие ничего не
 *    пишет; убранное владельцем не возвращается; категория со связями, не из конфига и удалённая
 *    не трогаются; восемь открытий разом дают один переход; отказ — без записи;
 * 2. запись (updateRoomCategory, `media`): состав, порядок, подписи на связях, обложка = первое,
 *    удаление первого, замена на месте, одна и та же строка media в двух категориях с разными
 *    подписями, ничего не изменилось — ничего не записано, предел, повтор, отсутствующая и
 *    выведенная из оборота строка, конфликт устаревшей вкладки, атомарность вместе с текстами,
 *    независимость текстовых и фото-правок, черновик, удаление категории, «Главное в номере»
 *    не затронуто, публикация без фото не заблокирована;
 * 3. схема PATCH и логика формы (lib/serviceMedia.ts, общая с услугами);
 * 4. гонка двух процессов на одном expected: потерянных обновлений нет;
 * 5. отдача: потребители фото не отключают оптимизатор для настоящих фото;
 * 6. настоящий HTTP: вход, загрузка → привязка → страницы сайта и оптимизатор, 409 с актуальным
 *    списком, отказы, 401, страница редактора.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы (scripts/requireScratchDb.ts). Падение — код 1.
 *
 * Обязательна при правке updateRoomCategory (media), roomCategoryPatchSchema, lib/db/roomPhotosHandoff.ts,
 * getRooms (фото), MediaListField, RoomCategoryEditor и потребителей фото номера (components/rooms/**,
 * components/room-card/**, RoomCollectionCard, booking).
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
  const { updateRoomCategory } = await import("@/lib/db/rooms");
  const argv = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
  const categoryId = argv("category");
  const rounds = Number(argv("rounds") || "1");
  const db = new Database(process.env.DATABASE_PATH!);
  const gens: number[] = [];
  let conflicts = 0;
  for (let i = 0; i < rounds; i++) {
    const rows = db
      .prepare("SELECT media_id AS mediaId, alt FROM room_category_media WHERE category_id = ? ORDER BY sort_order, media_id")
      .all(categoryId) as { mediaId: number; alt: string | null }[];
    const gen = Number(/^gen-(\d+)$/.exec(rows[0]?.alt ?? "")?.[1] ?? 0);
    const items = rows.map((r, index) => ({ mediaId: r.mediaId, alt: index === 0 ? `gen-${gen + 1}` : r.alt }));
    await sleep(Math.random() * 3); // окно между чтением и записью
    const result = updateRoomCategory(categoryId, { media: { items, expected: rows } });
    if (result.ok) gens.push(gen + 1);
    else if (result.error === "media_conflict") conflicts++;
    else throw new Error(`неожиданный отказ: ${result.error}`);
  }
  db.close();
  process.stdout.write(JSON.stringify({ gens, conflicts }));
}

function runWorker(env: NodeJS.ProcessEnv, args: string[]): Promise<{ gens: number[]; conflicts: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [path.join("scripts", "room-media-check.ts"), "--worker", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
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

/** Вся база отпечатком: каждая строка каждой таблицы (отдельное соединение, только чтение) */
function fingerprint(dbPath: string): string {
  const x = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const tables = (x.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    return createHash("sha1")
      .update(JSON.stringify(tables.map((t) => [t, x.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw().all()])))
      .digest("hex");
  } finally {
    x.close();
  }
}

// ── Основная проверка ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-room-media-"));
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

  const admin = { email: "room-media@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: admin.email,
    ADMIN_PASSWORD: admin.password,
    ADMIN_EMAIL_TO: "room-media@example.com",
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.room-media.invalid",
    SMTP_USER: "room-media",
    SMTP_PASS: "room-media",
    BOOKING_MODE: "pending",
  };
  const openBase = () => spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  const init = openBase();
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const rooms = await import("@/lib/db/rooms");
    const site = await import("@/lib/rooms");
    const { siteConfig } = await import("@/config/site.config");
    const { configSources } = await import("@/lib/contentBootstrap/sources");
    const { handoffRoomPhotos, RoomPhotosHandoffRefusal } = await import("@/lib/db/roomPhotosHandoff");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    const { buildMediaPatch, toPhotoForms } = await import("@/lib/serviceMedia");
    const { roomCategoryPatchSchema } = await import("@/lib/validation");
    const { ROOM_MEDIA_MAX, ROOM_MEDIA_ALT_MAX } = await import("@/lib/roomCategoryFields");
    const life = await import("@/lib/db/mediaLifecycle");

    const upload = async (): Promise<{ id: number; path: string }> => {
      const data = await sharp(randomBytes(160 * 120 * 3), { raw: { width: 160, height: 120, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal: new AbortController().signal, db, mediaDir: MEDIA },
        { gates: createGates(4, 1) }
      );
      if (!result.ok) throw new Error(`загрузка не прошла: ${result.error}`);
      return result.media;
    };
    fs.mkdirSync(MEDIA, { recursive: true });

    const cfg = siteConfig.rooms;
    const cfgPaths = (r: (typeof cfg)[number]) => [r.photo, ...r.gallery].filter(Boolean);
    const links = (id: string) =>
      db
        .prepare("SELECT m.path, l.alt, l.sort_order AS sortOrder, l.media_id AS mediaId FROM room_category_media l JOIN media m ON m.id = l.media_id WHERE l.category_id = ? ORDER BY l.sort_order, l.media_id")
        .all(id) as { path: string; alt: string | null; sortOrder: number; mediaId: number }[];
    const markerOf = () => db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'room_photos'").get() !== undefined;
    const adminImages = (id: string) => rooms.getRoomCategoryForAdmin(id)!.images;
    const expectedOf = (id: string) => adminImages(id).map(({ mediaId, alt }) => ({ mediaId, alt }));
    const order = (id: string) => adminImages(id).map((i) => i.mediaId).join();
    const dumpRoom = (id: string) =>
      JSON.stringify([
        db.prepare("SELECT * FROM room_categories WHERE id = ?").get(id),
        db.prepare("SELECT * FROM room_category_media WHERE category_id = ? ORDER BY sort_order, media_id").all(id),
        db.prepare("SELECT * FROM room_category_amenities WHERE category_id = ? ORDER BY amenity_id").all(id),
        db.prepare("SELECT * FROM room_category_specs WHERE category_id = ? ORDER BY sort_order").all(id),
      ]);
    const mediaRow = (id: number) => db.prepare("SELECT * FROM media WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    const newPublished = (name: string): string => {
      const { id } = rooms.createRoomCategoryDraft(name);
      const filled = rooms.updateRoomCategory(id, { pricePerNight: 5000, capacity: 2, unitsCount: 1 });
      const published = rooms.publishRoomCategory(id);
      if (!filled.ok || !published.ok) throw new Error(`категория ${name} не создана`);
      return id;
    };

    // ── 1. Переход при открытии базы ──
    console.log("\n1. Переход фото категорий из конфига (при открытии базы):");
    check("метка перехода записана", markerOf());
    for (const r of cfg) {
      const l = links(r.id);
      const want = cfgPaths(r);
      check(`${r.id}: связи = [photo, ...gallery] по порядку, подписи пусты`, JSON.stringify(l.map((x) => x.path)) === JSON.stringify(want) && l.every((x) => x.alt === null) && l.every((x, i) => x.sortOrder === i), JSON.stringify(l));
      const view = site.getRoomById(r.id)!;
      check(
        `${r.id}: сайт (getRooms) — photo, gallery, photos и hasPhotos те же, что в конфиге`,
        view.photo === want[0] && JSON.stringify(view.gallery) === JSON.stringify(want.slice(1)) && JSON.stringify(view.photos.map((p) => p.src)) === JSON.stringify(want) && view.photos.every((p) => p.alt === null) && view.hasPhotos
      );
    }
    check("одна строка media на путь (блок и галерея делят строку)", db.prepare("SELECT path FROM media GROUP BY path HAVING COUNT(*) > 1").all().length === 0);
    const sharedOk = cfg.filter((r) => r.feature?.image && cfgPaths(r).includes(r.feature.image)).every((r) => {
      const feature = db.prepare("SELECT feature_media_id AS id FROM room_categories WHERE id = ?").get(r.id) as { id: number };
      return links(r.id).some((l) => l.mediaId === feature.id);
    });
    check("фото «Главного в номере», которое стоит и в галерее, — та же строка media", sharedOk);
    check("у строк media галерей подписи и кадрирования нет (подпись — на связи)", (db.prepare("SELECT COUNT(*) AS n FROM media WHERE id IN (SELECT media_id FROM room_category_media) AND (alt IS NOT NULL OR focal IS NOT NULL)").get() as { n: number }).n === 0);

    const settled = fingerprint(DB_FILE);
    check("повторное открытие базы ничего не пишет", openBase().status === 0 && fingerprint(DB_FILE) === settled);

    // Владелец убрал все фото первой категории: после перезапуска они не возвращаются
    const emptied = cfg[0]!.id;
    const rEmpty = rooms.updateRoomCategory(emptied, { media: { items: [], expected: expectedOf(emptied) } });
    check("владелец убрал все фото категории", rEmpty.ok && links(emptied).length === 0);
    check("после перезапуска убранное из конфига фото не возвращается (метка)", openBase().status === 0 && links(emptied).length === 0);
    const noPhotos = site.getRoomById(emptied)!;
    check(
      "категория без фото: заглушка, hasPhotos = false, список пуст",
      noPhotos.photo === site.ROOM_PHOTO_PLACEHOLDER && noPhotos.gallery.length === 0 && noPhotos.photos.length === 0 && !noPhotos.hasPhotos
    );
    check("публикация и продажа без фото не заблокированы (правило не менялось)", site.getActiveRooms().some((r) => r.id === emptied));

    // Без метки: категория со связями не переписывается, пустая — заполняется из конфига
    const custom = cfg[1]!.id;
    const customBefore = links(custom);
    if (customBefore.length >= 2) {
      db.prepare("UPDATE room_category_media SET sort_order = 100 - sort_order WHERE category_id = ?").run(custom);
    }
    const customAfterEdit = JSON.stringify(links(custom));
    const draft = rooms.createRoomCategoryDraft("Черновик вне конфига").id;
    const gone = cfg[2]!.id;
    check("категория конфига без истории удалена владельцем", rooms.deleteRoomCategory(gone) === "ok");
    db.prepare("DELETE FROM legacy_handoff WHERE key = 'room_photos'").run();
    handoffRoomPhotos(db);
    check("без метки: у пустой категории конфига фото снова из конфига", JSON.stringify(links(emptied).map((x) => x.path)) === JSON.stringify(cfgPaths(cfg[0]!)));
    check("без метки: категория со связями не переписана", JSON.stringify(links(custom)) === customAfterEdit);
    check("категория не из конфига (черновик) не наполнена", links(draft).length === 0);
    check("удалённая категория конфига не воссоздана и без связей", db.prepare("SELECT 1 FROM room_categories WHERE id = ?").get(gone) === undefined && links(gone).length === 0);
    check("метка снова записана", markerOf());
    const withMarker = fingerprint(DB_FILE);
    handoffRoomPhotos(db);
    check("повторный вызов с меткой — ничего не пишет", fingerprint(DB_FILE) === withMarker);

    // Восемь открытий разом на базе без галерей и метки: один переход
    db.pragma("wal_checkpoint(TRUNCATE)");
    const parallelDir = path.join(workDir, "parallel");
    fs.mkdirSync(parallelDir, { recursive: true });
    const PARALLEL = path.join(parallelDir, "hotel.db");
    fs.copyFileSync(DB_FILE, PARALLEL);
    {
      const x = new Database(PARALLEL);
      // Строки media, на которые больше никто не ссылается (после очистки галерей), — по реестру мест показа (lib/db/mediaReferences.ts):
      // новое место показа (каталог «Чем заняться», фото пунктов услуг и т. д.) не нужно дописывать сюда руками, иначе удаление
      // строки, на которую оно ссылается, нарушает внешний ключ
      x.exec(`DELETE FROM room_category_media; DELETE FROM legacy_handoff WHERE key = 'room_photos'; DELETE FROM media WHERE ${unreferencedMediaSql("media.id")}`);
      x.close();
    }
    const together = spawnSync("bash", ["-c", `for i in 1 2 3 4 5 6 7 8; do "${TSX}" scripts/ensure-admin.ts & done; wait`], {
      encoding: "utf-8",
      env: { ...env, DATABASE_PATH: PARALLEL, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" },
    });
    const switches = (together.stdout.match(/переключение фото категорий на базу/g) ?? []).length;
    {
      const x = new Database(PARALLEL, { readonly: true });
      const present = new Set((x.prepare("SELECT id FROM room_categories").all() as { id: string }[]).map((r) => r.id));
      const want = cfg.filter((r) => present.has(r.id)).reduce((n, r) => n + cfgPaths(r).length, 0);
      const have = (x.prepare("SELECT COUNT(*) AS n FROM room_category_media").get() as { n: number }).n;
      check("восемь открытий разом: ровно один переход, связи без дублей", switches === 1 && have === want && (x.pragma("foreign_key_check") as unknown[]).length === 0, `переходов ${switches}, связей ${have} из ${want}\n${together.stderr.slice(-300)}`);
      x.close();
    }

    // Отказ: противоречие в конфиге — ни связей, ни метки
    const refusalDir = path.join(workDir, "refusal");
    fs.mkdirSync(refusalDir, { recursive: true });
    const REFUSAL = path.join(refusalDir, "hotel.db");
    fs.copyFileSync(PARALLEL, REFUSAL);
    {
      const x = new Database(REFUSAL);
      x.exec("DELETE FROM room_category_media; DELETE FROM legacy_handoff WHERE key = 'room_photos'");
      const was = x.prepare("SELECT (SELECT COUNT(*) FROM room_category_media) AS l, (SELECT COUNT(*) FROM media) AS m, (SELECT COUNT(*) FROM legacy_handoff) AS h").get();
      const broken = structuredClone(configSources);
      broken.rooms[0]!.gallery.push(broken.rooms[0]!.photo);
      let refused: unknown;
      try {
        handoffRoomPhotos(x, broken);
      } catch (e) {
        refused = e;
      }
      const after = x.prepare("SELECT (SELECT COUNT(*) FROM room_category_media) AS l, (SELECT COUNT(*) FROM media) AS m, (SELECT COUNT(*) FROM legacy_handoff) AS h").get();
      check("фото дважды в галерее: переход отказывает, ни связей, ни строк media, ни метки", refused instanceof RoomPhotosHandoffRefusal && JSON.stringify(was) === JSON.stringify(after), String(refused).split("\n")[1] ?? "");
      x.close();
    }

    // ── 2. Запись ──
    console.log("\n2. Запись: состав, порядок, подписи, обложка, замена, удаление:");
    const a = newPublished("Проверка A");
    const b = newPublished("Проверка B");
    const [pa, pb, pc, pd] = [await upload(), await upload(), await upload(), await upload()];
    check("публикация без фото разрешена (правило публикации не менялось)", site.getRoomById(a) !== undefined && site.getRoomById(a)!.hasPhotos === false);
    check("у опубликованной категории без фото — заглушка на месте cover", site.getRoomById(a)!.photo === site.ROOM_PHOTO_PLACEHOLDER);

    const r1 = rooms.updateRoomCategory(a, { tagline: "Новый подзаголовок", media: { items: [{ mediaId: pa.id, alt: "Фасад" }, { mediaId: pb.id, alt: null }, { mediaId: pc.id, alt: null }], expected: [] } });
    const view1 = site.getRoomById(a)!;
    check("успех: три фото, порядок и подпись записаны, текст тоже", r1.ok && order(a) === `${pa.id},${pb.id},${pc.id}` && adminImages(a)[0]!.alt === "Фасад" && rooms.getRoomCategoryForAdmin(a)!.fields.tagline === "Новый подзаголовок");
    check("первое фото = cover сайта; остальные — gallery; photos несёт подписи связей", view1.photo === pa.path && JSON.stringify(view1.gallery) === JSON.stringify([pb.path, pc.path]) && view1.photos[0]!.alt === "Фасад" && view1.photos[1]!.alt === null && view1.hasPhotos);
    check("привязка сняла пометку «не используется»", mediaRow(pa.id)!.orphaned_at === null && mediaRow(pb.id)!.orphaned_at === null);
    check("подпись принадлежит связи: у файла media.alt не появилась", mediaRow(pa.id)!.alt === null);
    check("время правки категории обновилось", rooms.getRoomCategoryForAdmin(a) !== undefined && (db.prepare("SELECT updated_at FROM room_categories WHERE id = ?").get(a) as { updated_at: string | null }).updated_at !== null);

    // Тот же файл в другой категории с другой подписью
    rooms.updateRoomCategory(b, { media: { items: [{ mediaId: pa.id, alt: "Другая подпись" }, { mediaId: pb.id, alt: null }], expected: [] } });
    const bBefore = JSON.stringify(adminImages(b));

    const r2 = rooms.updateRoomCategory(a, { media: { items: [{ mediaId: pc.id, alt: null }, { mediaId: pa.id, alt: "Фасад, вид с улицы" }, { mediaId: pb.id, alt: null }], expected: expectedOf(a) } });
    check("порядок и подпись: записаны, cover сменился на третье фото", r2.ok && order(a) === `${pc.id},${pa.id},${pb.id}` && site.getRoomById(a)!.photo === pc.path && adminImages(a)[1]!.alt === "Фасад, вид с улицы");
    check("подпись и порядок в этой категории не меняют другую с тем же файлом", JSON.stringify(adminImages(b)) === bBefore && adminImages(b)[0]!.alt === "Другая подпись");
    check("на сайте у другой категории — её подпись", site.getRoomById(b)!.photos[0]!.alt === "Другая подпись");

    const noMediaDump = JSON.stringify(db.prepare("SELECT * FROM room_category_media WHERE category_id = ?").all(a));
    const r3 = rooms.updateRoomCategory(a, { description: "Только текст" });
    check("правка без media: фото не тронуты (строки room_category_media те же)", r3.ok && JSON.stringify(db.prepare("SELECT * FROM room_category_media WHERE category_id = ?").all(a)) === noMediaDump);
    const noopDump = dumpRoom(a);
    const r4 = rooms.updateRoomCategory(a, { media: { items: expectedOf(a), expected: expectedOf(a) } });
    check("media без изменений: успех, ничего не записано (в том числе updated_at)", r4.ok && dumpRoom(a) === noopDump);

    // Замена: на месте старого — новый, другое использование старого цело
    const r5 = rooms.updateRoomCategory(a, { media: { items: [{ mediaId: pc.id, alt: null }, { mediaId: pd.id, alt: "Фасад, вид с улицы" }, { mediaId: pb.id, alt: null }], expected: expectedOf(a) } });
    check("замена фото на месте: новый файл на той же позиции с той же подписью", r5.ok && order(a) === `${pc.id},${pd.id},${pb.id}` && adminImages(a)[1]!.alt === "Фасад, вид с улицы");
    check("замена в одной категории не меняет другую (там файл pa остался)", JSON.stringify(adminImages(b)) === bBefore && mediaRow(pa.id) !== undefined && fs.existsSync(path.join(MEDIA, path.basename(pa.path))));

    // Удаление первого: cover — следующее; файл остаётся для уборки
    const r6 = rooms.updateRoomCategory(a, { media: { items: [{ mediaId: pd.id, alt: "Фасад, вид с улицы" }, { mediaId: pb.id, alt: null }], expected: expectedOf(a) } });
    check("удаление первого фото: cover стал вторым", r6.ok && order(a) === `${pd.id},${pb.id}` && site.getRoomById(a)!.photo === pd.path && site.getRoomById(a)!.gallery.join() === pb.path);
    check("файл и строка убранного фото целы: редактор ничего физически не удаляет", mediaRow(pc.id) !== undefined && fs.existsSync(path.join(MEDIA, path.basename(pc.path))));
    check("убранное нигде не используется — кандидат уборки; используемое второй категорией — нет", !life.isMediaReferenced(db, pc.id) && life.isMediaReferenced(db, pb.id));

    // «Главное в номере» и фото главной не затронуты
    const featureBefore = JSON.stringify(db.prepare("SELECT id, feature_enabled, feature_eyebrow, feature_heading, feature_text, feature_media_id FROM room_categories ORDER BY id").all());
    rooms.updateRoomCategory(a, { media: { items: [{ mediaId: pb.id, alt: null }], expected: expectedOf(a) } });
    check("«Главное в номере» всех категорий не изменилось от правки фото", JSON.stringify(db.prepare("SELECT id, feature_enabled, feature_eyebrow, feature_heading, feature_text, feature_media_id FROM room_categories ORDER BY id").all()) === featureBefore);

    // Проверки по итоговому состоянию — до любой записи (вместе с текстами)
    console.log("\n   Отказы: ничего не записано, тексты тоже:");
    const atomicBefore = dumpRoom(a);
    const dupRes = rooms.updateRoomCategory(a, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: [{ mediaId: pb.id, alt: null }, { mediaId: pb.id, alt: "дубль" }], expected: expectedOf(a) } });
    check("один файл дважды: media_duplicate, ничего не записано", !dupRes.ok && dupRes.error === "media_duplicate" && dumpRoom(a) === atomicBefore);
    const missRes = rooms.updateRoomCategory(a, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: [{ mediaId: pb.id, alt: null }, { mediaId: 99_999_999, alt: null }], expected: expectedOf(a) } });
    check("несуществующий mediaId: media_missing, ничего не записано", !missRes.ok && missRes.error === "media_missing" && dumpRoom(a) === atomicBefore);
    const trashedAsset = await upload();
    db.prepare("UPDATE media SET orphaned_at = datetime('now','-3 days'), trashed_at = datetime('now','-1 days') WHERE id = ?").run(trashedAsset.id);
    const trashedRes = rooms.updateRoomCategory(a, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: [{ mediaId: pb.id, alt: null }, { mediaId: trashedAsset.id, alt: null }], expected: expectedOf(a) } });
    check("фото из корзины: media_trashed, ничего не записано", !trashedRes.ok && trashedRes.error === "media_trashed" && dumpRoom(a) === atomicBefore);
    check("прямая привязка из корзины в обход редактора отвергается триггером базы", (() => { try { db.prepare("INSERT INTO room_category_media (category_id, media_id, sort_order) VALUES (?, ?, 50)").run(a, trashedAsset.id); return false; } catch (e) { return /media_trashed/.test((e as Error).message); } })());
    const tooMany = Array.from({ length: ROOM_MEDIA_MAX + 1 }, (_, i) => ({ mediaId: Number(db.prepare("INSERT INTO media (source, path) VALUES ('static_demo', ?)").run(`/synthetic/limit-${i}.png`).lastInsertRowid), alt: null }));
    const manyRes = rooms.updateRoomCategory(a, { name: "НЕ ДОЛЖНО ЗАПИСАТЬСЯ", media: { items: tooMany, expected: expectedOf(a) } });
    check(`больше ${ROOM_MEDIA_MAX} фото: media_too_many, ничего не записано`, !manyRes.ok && manyRes.error === "media_too_many" && dumpRoom(a) === atomicBefore);
    const maxRes = rooms.updateRoomCategory(a, { media: { items: tooMany.slice(0, ROOM_MEDIA_MAX), expected: expectedOf(a) } });
    check(`ровно ${ROOM_MEDIA_MAX} фото принимается`, maxRes.ok && adminImages(a).length === ROOM_MEDIA_MAX);
    rooms.updateRoomCategory(a, { media: { items: [{ mediaId: pb.id, alt: null }], expected: expectedOf(a) } });

    // Устаревшая вкладка: порядок, подпись, состав
    console.log("\n   Две вкладки: конфликт без записи:");
    const tabA = expectedOf(a);
    rooms.updateRoomCategory(a, { media: { items: [{ mediaId: pb.id, alt: null }, { mediaId: pd.id, alt: "Вторая" }], expected: tabA } });
    const afterB = dumpRoom(a);
    const stale = rooms.updateRoomCategory(a, { name: "ТЕКСТ ВКЛАДКИ A", media: { items: [{ mediaId: pb.id, alt: "Моя" }], expected: tabA } });
    check("устаревший список: media_conflict с актуальным списком, ничего не записано (имя вкладки A тоже)", !stale.ok && stale.error === "media_conflict" && stale.current.map((i) => i.mediaId).join() === `${pb.id},${pd.id}` && dumpRoom(a) === afterB);
    const sameOrderOtherAlt = rooms.updateRoomCategory(a, { media: { items: [{ mediaId: pb.id, alt: null }, { mediaId: pd.id, alt: "Третья" }], expected: [{ mediaId: pb.id, alt: null }, { mediaId: pd.id, alt: "Старая" }] } });
    check("тот же порядок, другая подпись в expected: тоже конфликт", !sameOrderOtherAlt.ok && sameOrderOtherAlt.error === "media_conflict");
    const fresh = expectedOf(a);
    const again = rooms.updateRoomCategory(a, { name: "ТЕКСТ ВКЛАДКИ A", media: { items: [{ ...fresh[0]!, alt: "Моя" }, fresh[1]!], expected: fresh } });
    check("повтор с актуальным expected: текст и фото записаны", again.ok && rooms.getRoomCategoryForAdmin(a)!.fields.name === "ТЕКСТ ВКЛАДКИ A" && adminImages(a)[0]!.alt === "Моя");
    // Текстовая правка из другой вкладки фото не затирает, фото-правка не затирает чужой текст
    const textOnly = rooms.updateRoomCategory(a, { tagline: "Правка текста в другой вкладке" });
    check("текстовая правка без media: фото не конфликтуют и не меняются", textOnly.ok && adminImages(a)[0]!.alt === "Моя");

    // Атомарность: отказ по другим полям не оставляет фото
    const atomic2 = dumpRoom(a);
    const reqMissing = rooms.updateRoomCategory(a, { name: null, media: { items: [{ mediaId: pa.id, alt: null }], expected: expectedOf(a) } });
    check("опубликованной нельзя очистить название: required_missing, фото тоже не записаны", !reqMissing.ok && reqMissing.error === "required_missing" && dumpRoom(a) === atomic2);
    const featureBad = rooms.updateRoomCategory(a, { feature: { enabled: true }, media: { items: [{ mediaId: pa.id, alt: null }], expected: expectedOf(a) } });
    check("«Главное» включено без текста: feature_incomplete, фото тоже не записаны", !featureBad.ok && featureBad.error === "feature_incomplete" && dumpRoom(a) === atomic2);

    // Черновик
    console.log("\n   Черновик, публикация, удаление:");
    const draftId = rooms.createRoomCategoryDraft("Черновик с фото").id;
    const rDraft = rooms.updateRoomCategory(draftId, { media: { items: [{ mediaId: pa.id, alt: "Черновик" }, { mediaId: pb.id, alt: null }], expected: [] } });
    check("у черновика фото сохраняются", rDraft.ok && order(draftId) === `${pa.id},${pb.id}`);
    check("черновик с фото на сайт не попадает", site.getRoomById(draftId) === undefined && !site.getRooms().some((r) => r.id === draftId));
    rooms.updateRoomCategory(draftId, { name: "Черновик с фото", pricePerNight: 100, capacity: 1, unitsCount: 1 });
    check("публикация черновика с фото: на сайте cover = первое фото", rooms.publishRoomCategory(draftId).ok && site.getRoomById(draftId)!.photo === pa.path);
    const mediaCountBefore = (db.prepare("SELECT COUNT(*) AS n FROM media").get() as { n: number }).n;
    check("удаление категории без истории", rooms.deleteRoomCategory(draftId) === "ok");
    check("удаление категории снимает её связи, строки media остаются", links(draftId).length === 0 && (db.prepare("SELECT COUNT(*) AS n FROM media").get() as { n: number }).n === mediaCountBefore);

    // ── 3. Схема PATCH и логика формы ──
    console.log("\n3. Схема PATCH и логика формы:");
    const ok = (body: unknown) => roomCategoryPatchSchema.safeParse(body).success;
    check("схема принимает media", ok({ media: { items: [{ mediaId: 1, alt: null }], expected: [] } }));
    check("подпись обрезается, пустая становится null", (() => {
      const p = roomCategoryPatchSchema.parse({ media: { items: [{ mediaId: 1, alt: "  Вид  " }, { mediaId: 2, alt: "   " }], expected: [] } });
      return p.media?.items[0]?.alt === "Вид" && p.media?.items[1]?.alt === null;
    })());
    check("лишние поля, неверные id, отсутствие expected, длинная подпись и больше предела отвергаются",
      !ok({ media: { items: [{ mediaId: 1, alt: null, x: 1 }], expected: [] } }) &&
        !ok({ media: { items: [{ mediaId: 0, alt: null }], expected: [] } }) &&
        !ok({ media: { items: [] } }) &&
        !ok({ media: { items: [{ mediaId: 1, alt: "я".repeat(ROOM_MEDIA_ALT_MAX + 1) }], expected: [] } }) &&
        !ok({ media: { items: Array.from({ length: ROOM_MEDIA_MAX + 1 }, (_, i) => ({ mediaId: i + 1, alt: null })), expected: [] } }));
    const base = [{ mediaId: 1, path: "/media/a.jpg", alt: null }, { mediaId: 2, path: "/media/b.jpg", alt: "  Холл " }];
    check("форма: нетронутые фото не уходят в PATCH, порядок — уходит", buildMediaPatch(base, toPhotoForms(base)) === undefined && buildMediaPatch(base, [toPhotoForms(base)[1]!, toPhotoForms(base)[0]!])?.items.map((i) => i.mediaId).join() === "2,1");

    // ── 4. Гонка двух процессов ──
    console.log("\n4. Гонка процессов на одном expected:");
    const raceId = newPublished("Гонка");
    rooms.updateRoomCategory(raceId, { media: { items: [{ mediaId: pa.id, alt: "gen-0" }, { mediaId: pb.id, alt: null }], expected: [] } });
    db.pragma("wal_checkpoint(PASSIVE)");
    const results = await Promise.all(Array.from({ length: 4 }, () => runWorker(env, [`--category=${raceId}`, "--rounds=15"])));
    const allGens = results.flatMap((r) => r.gens).sort((x, y) => x - y);
    const finalGen = Number(/^gen-(\d+)$/.exec(adminImages(raceId)[0]!.alt ?? "")?.[1] ?? -1);
    check(
      "потерянных обновлений нет: каждое успешное поколение уникально и подряд, итог = число успехов",
      allGens.every((g, i) => g === i + 1) && finalGen === allGens.length && allGens.length > 0,
      `успехов ${allGens.length}, итог ${finalGen}, конфликтов ${results.reduce((n, r) => n + r.conflicts, 0)}`
    );
    check("в гонке были и успехи, и отказы (проверка не пустая)", allGens.length > 0 && results.reduce((n, r) => n + r.conflicts, 0) > 0);

    // ── 5. Отдача ──
    console.log("\n5. Отдача: оптимизатор для настоящих фото:");
    const consumers = [
      "components/rooms/RoomGallery.tsx",
      "components/room-card/RoomCardGallery.tsx",
      "components/landing/RoomCollectionCard.tsx",
      "components/booking/RoomOptionList.tsx",
      "components/booking/BookingSummaryCard.tsx",
      "components/booking-flow/RoomParts.tsx",
    ];
    for (const file of consumers) {
      const text = fs.readFileSync(file, "utf8");
      // unoptimized допустим только для SVG-заглушки: условием isSvg(…) или в ветке «своих фото нет»
      // страницы номера (там заглушка с пустым alt)
      const bad = text
        .split("\n")
        .filter((line) => line.includes("unoptimized") && !line.includes("isSvg(") && !(file.endsWith("RoomGallery.tsx") && line.includes("room.photo") && line.includes('alt=""')));
      check(`${file}: настоящие фото идут через оптимизатор`, bad.length === 0, `найдено ${bad.length}`);
    }
    const gallerySrc = fs.readFileSync("components/rooms/RoomGallery.tsx", "utf8");
    check("страница номера: у фото есть sizes", (gallerySrc.match(/sizes=/g) ?? []).length >= 2);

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
        request(port, "PATCH", `/api/admin/rooms/${id}`, { headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
      const postFile = (data: Buffer) => request(port, "POST", "/api/admin/media", { headers: { ...authed, "Content-Type": "image/jpeg", "Content-Length": data.length }, body: data });

      const target = cfg[0]!.id;
      const targetSlug = site.getRoomById(target)!.slug;
      check("PATCH без входа: 401", (await patch(target, { tagline: "x" }, {})).status === 401);

      const jpeg = async () => sharp(randomBytes(200 * 150 * 3), { raw: { width: 200, height: 150, channels: 3 } }).jpeg().toBuffer();
      const up1 = json(await postFile(await jpeg())) as { media?: { id: number; path: string } };
      const up2 = json(await postFile(await jpeg())) as { media?: { id: number; path: string } };
      check("загрузка через настоящую ручку даёт id и адрес", Boolean(up1.media?.id) && Boolean(up2.media?.id));
      const current = json(await patch(target, { tagline: "http" })) as { category?: { images: { mediaId: number; alt: string | null }[] } };
      const exp0 = (current.category?.images ?? []).map(({ mediaId, alt }) => ({ mediaId, alt }));
      const attach = await patch(target, { media: { items: [{ mediaId: up1.media!.id, alt: "Первое HTTP" }, { mediaId: up2.media!.id, alt: null }], expected: exp0 } });
      const attached = json(attach) as { category?: { images: { mediaId: number; path: string; alt: string | null }[] } };
      check("PATCH с media: 200, в ответе category.images (база для expected), первое — загруженное", attach.status === 200 && attached.category?.images.length === 2 && attached.category.images[0]!.mediaId === up1.media!.id && attached.category.images[0]!.alt === "Первое HTTP");
      const served = await request(port, "GET", up1.media!.path);
      check("фото отдаётся с адреса /media/…", served.status === 200 && sha(served.body) === up1.media!.path.slice(7, 71));

      // Один список — все места показа
      const enc1 = encodeURIComponent(up1.media!.path);
      const enc2 = encodeURIComponent(up2.media!.path);
      const roomPage = (await request(port, "GET", `/rooms/${targetSlug}`)).body.toString("utf8");
      check("страница номера: cover и второе фото в порядке владельца, подпись связи", roomPage.includes(enc1) && roomPage.includes(enc2) && roomPage.indexOf(enc1) < roomPage.indexOf(enc2) && roomPage.includes("Первое HTTP"));
      const catalogPage = (await request(port, "GET", "/rooms")).body.toString("utf8");
      check("каталог: карточка категории показывает то же первое фото", catalogPage.includes(enc1));
      const homePage = (await request(port, "GET", "/")).body.toString("utf8");
      check("главная: карточка категории показывает то же первое фото", homePage.includes(enc1));
      const optimized = await request(port, "GET", `/_next/image?url=${enc1}&w=640&q=75`);
      check("оптимизатор отдаёт загруженное фото уменьшенным (изображение, не 4xx)", optimized.status === 200 && String(optimized.headers["content-type"] ?? "").startsWith("image/"), `${optimized.status} ${optimized.headers["content-type"]}`);
      const ids = [up1.media!.id, up2.media!.id];

      const stale = await patch(target, { tagline: "ТЕКСТ ВКЛАДКИ A", media: { items: [{ mediaId: up1.media!.id, alt: "Моя" }], expected: exp0 } });
      const staleBody = json(stale) as { error?: string; current?: { mediaId: number; path: string; alt: string | null }[] };
      check("устаревшая вкладка: 409 media_conflict, в теле — актуальные фото", stale.status === 409 && staleBody.error === "media_conflict" && staleBody.current?.map((i) => i.mediaId).join() === ids.join());
      check("при 409 текст не записан", rooms.getRoomCategoryForAdmin(target)!.fields.tagline === "http");
      const fresh = (staleBody.current ?? []).map(({ mediaId, alt }) => ({ mediaId, alt }));
      const reorder = await patch(target, { media: { items: [fresh[1]!, fresh[0]!], expected: fresh } });
      check("повтор с актуальным expected: 200", reorder.status === 200);
      const roomPage2 = (await request(port, "GET", `/rooms/${targetSlug}`)).body.toString("utf8");
      check("порядок на сайте сразу следует за правкой: cover сменился", roomPage2.indexOf(enc2) < roomPage2.indexOf(enc1));

      const bad = await Promise.all([
        patch(target, { media: { items: Array.from({ length: ROOM_MEDIA_MAX + 1 }, (_, i) => ({ mediaId: i + 1, alt: null })), expected: [] } }),
        patch(target, { media: { items: [] } }),
        patch(target, { media: { items: [{ mediaId: 1, alt: null, лишнее: 1 }], expected: [] } }),
        patch(target, { media: { items: [{ mediaId: -3, alt: null }], expected: [] } }),
      ]);
      check("неверное тело media: 400 invalid_input", bad.every((r) => r.status === 400 && json(r).error === "invalid_input"), bad.map((r) => r.status).join());
      const cur = expectedOf(target);
      const dupHttp = await patch(target, { media: { items: [cur[0]!, cur[0]!], expected: cur } });
      check("один файл дважды: 400 media_duplicate", dupHttp.status === 400 && json(dupHttp).error === "media_duplicate");
      const missHttp = await patch(target, { media: { items: [cur[0]!, { mediaId: 99_999_999, alt: null }], expected: cur } });
      check("несуществующий mediaId: 400 media_missing", missHttp.status === 400 && json(missHttp).error === "media_missing");

      const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.from([0, 0, 0, 0]), Buffer.from("mif1heic"), randomBytes(2000)]);
      const heicReply = await postFile(heic);
      check("загрузка HEIC: понятный отказ с подсказкой про JPEG", heicReply.status === 415 && /JPEG/.test(String(json(heicReply).message)));
      const notImage = await postFile(Buffer.from("это не картинка, а просто текст ".repeat(40)));
      check("не-картинка: отказ, фото не создано", notImage.status >= 400 && notImage.status < 500);

      const page = await request(port, "GET", `/admin/rooms/${target}`, { headers: { Cookie: cookie } });
      const html = page.body.toString("utf8");
      check("страница редактора открывается и содержит блок фото и кнопки", page.status === 200 && html.includes("Добавить фото") && html.includes(encodeURIComponent(up2.media!.path)));
      check("в разметке плитки: описание для незрячих, ручка перетаскивания, номер, меню «Действия», отметка «Главное» (пункты меню открываются нажатием)", ["Описание фото для незрячих", "Перетащить: фото 1", "Действия: фото 1", "Главное"].every((t) => html.includes(t)) && !html.includes('role="menuitem"'));
      check("редактор: четыре вкладки, видна только первая (остальные панели в разметке с hidden)", ["Основное", "Карточка и фото", "Страница номера", "Удобства"].every((t) => html.includes(t)) && (html.match(/role="tabpanel"[^>]*hidden/g) ?? []).length === 3);
      check("«Ограничения»-текст про категорию, а не про услугу", html.includes("только к этой категории") && !html.includes("только к этой услуге"));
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
