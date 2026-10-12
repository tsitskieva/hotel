import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

/**
 * Галерея фото в окне подробностей услуги (C7, галерея popup C6):
 *
 *   npm run check:service-gallery            # сервер next dev
 *   npm run check:service-gallery -- --prod  # next build + next start
 *   npm run check:service-gallery -- --skip-http
 *
 * 1. данные окна: полный список фото услуги в порядке владельца (uploaded и демо вперемешку), подпись
 *    каждой связи (пустая — заголовок карточки), кадрирование, `image` = первое = обложка карточки;
 *    порядок следует правке владельца, одно фото и отсутствие фото — прежнее поведение, услуги не
 *    влияют друг на друга; в окно не уходят административные поля (идентификаторы, размеры, состояние);
 * 2. публичная страница по HTTP: карточка показывает только первое фото, остальные есть в данных окна
 *    в нужном порядке, а админских полей в странице нет.
 *
 * Листание, счётчик, свайп, фокус и Escape — поведение браузера: проверяются глазами и кликами.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы (scripts/requireScratchDb.ts). Падение — код 1.
 *
 * Обязательна при правке lib/showcase.ts (popupOf / photosOf) и components/services/ServicePopup.tsx.
 */

const PROD = process.argv.includes("--prod");
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function request(port: number, urlPath: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: urlPath, agent: false }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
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

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-service-gallery-"));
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

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: "gallery@example.com",
    ADMIN_PASSWORD: randomBytes(12).toString("hex"),
    ADMIN_EMAIL_TO: "gallery@example.com",
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.gallery.invalid",
    SMTP_USER: "gallery",
    SMTP_PASS: "gallery",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const svc = await import("@/lib/db/services");
    const { getKeyServiceCards, getOrdinaryServiceCatalog } = await import("@/lib/showcase");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    const { SERVICE_CATEGORY_KEYS } = await import("@/lib/serviceCategories");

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
    const expectedOf = (id: string) => svc.getServiceForAdmin(id)!.images.map(({ mediaId, alt }) => ({ mediaId, alt }));
    const demo = db.prepare("SELECT id, path FROM media WHERE source = 'static_demo' ORDER BY id LIMIT 1").get() as { id: number; path: string };
    const [u1, u2, u3] = [await upload(), await upload(), await upload()];
    db.prepare("UPDATE media SET focal = '40% 60%' WHERE id = ?").run(u2.id);

    const ordinaryItem = (id: string) => getOrdinaryServiceCatalog().flatMap((c) => c.items).find((i) => i.id === id);
    const keyCard = (id: string) => getKeyServiceCards().find((c) => c.id === id);
    const ADMIN_FIELDS = /mediaId|"id"|width|height|bytes|mime|orphaned|trashed|created_at|sort_order|sortOrder/;

    // ── 1. Данные окна ──
    console.log("\n1. Данные окна подробностей (lib/showcase.ts):");
    const o = svc.createService({ name: "Обычная с галереей", description: "", price: 0, unit: "once" }).id;
    const category = SERVICE_CATEGORY_KEYS[0]!;
    const setup = svc.updateService(o, {
      public: { visible: true, representation: "ordinary", category, popupEnabled: true, popupDescription: "Подробности для проверки" },
      media: {
        items: [
          { mediaId: u1.id, alt: "Первое фото: холл" },
          { mediaId: u2.id, alt: null },
          { mediaId: demo.id, alt: "Демо-фото" },
          { mediaId: u3.id, alt: "  " },
        ],
        expected: [],
      },
    });
    check("услуга с четырьмя фото (uploaded и демо) и включёнными подробностями создана", setup.ok, JSON.stringify(setup));
    // Соседняя услуга с тем же файлом и своей подписью: правки первой не должны её менять
    const other = svc.createService({ name: "Соседняя услуга", description: "", price: 0, unit: "once" }).id;
    svc.updateService(other, {
      public: { visible: true, representation: "ordinary", category, popupEnabled: true, popupDescription: "Подробности соседней" },
      media: { items: [{ mediaId: u1.id, alt: "Подпись соседней" }], expected: [] },
    });
    const otherBefore = JSON.stringify(ordinaryItem(other)?.popup);
    const popup = ordinaryItem(o)?.popup;
    check("в окно передан весь список фото услуги", popup?.images.length === 4);
    check("порядок = порядок владельца (uploaded, uploaded, демо, uploaded)", popup?.images.map((i) => i.src).join() === [u1.path, u2.path, demo.path, u3.path].join(), popup?.images.map((i) => i.src).join());
    check("подпись берётся с каждой связи; пустая подпись → заголовок карточки", popup?.images[0]?.alt === "Первое фото: холл" && popup.images[2]?.alt === "Демо-фото" && popup.images[1]?.alt === "Обычная с галереей" && popup.images[3]?.alt === "Обычная с галереей", JSON.stringify(popup?.images.map((i) => i.alt)));
    check("кадрирование файла передаётся (только у того, где оно задано)", popup?.images[1]?.focal === "40% 60%" && popup.images[0]?.focal === undefined);
    check("image (главное в окне) = первое фото списка", JSON.stringify(popup?.image) === JSON.stringify(popup?.images[0]));
    check("в окно не уходят административные поля: у фото только src, alt и focal", popup?.images.every((i) => Object.keys(i).every((k) => ["src", "alt", "focal"].includes(k))) === true);
    check("в данных окна нет идентификаторов, размеров и состояния", !ADMIN_FIELDS.test(JSON.stringify(popup)), JSON.stringify(popup).slice(0, 200));

    const reorder = svc.updateService(o, { media: { items: [{ mediaId: u3.id, alt: "Теперь первое" }, { mediaId: u1.id, alt: "Первое фото: холл" }], expected: expectedOf(o) } });
    const popup2 = ordinaryItem(o)?.popup;
    check("после правки владельца: порядок и состав в окне следуют за ним (два фото)", reorder.ok && popup2?.images.map((i) => i.src).join() === [u3.path, u1.path].join() && popup2.image?.src === u3.path && popup2.image.alt === "Теперь первое");

    svc.updateService(o, { media: { items: [{ mediaId: u2.id, alt: null }], expected: expectedOf(o) } });
    const single = ordinaryItem(o)?.popup;
    check("одно фото: images из одного элемента, image — он же (переключатели не нужны)", single?.images.length === 1 && single.image?.src === u2.path);

    svc.updateService(o, { media: { items: [], expected: expectedOf(o) } });
    const none = ordinaryItem(o)?.popup;
    check("нет фото: окно есть, image нет, images пуст — поведение без фото прежнее", none !== undefined && none.image === undefined && none.images.length === 0);

    const plain = svc.createService({ name: "Без подробностей", description: "", price: 0, unit: "once" }).id;
    svc.updateService(plain, { public: { visible: true, representation: "ordinary", category }, media: { items: [{ mediaId: u1.id, alt: null }], expected: [] } });
    check("услуга без подробностей: окна нет (галерея его не создаёт)", ordinaryItem(plain) !== undefined && ordinaryItem(plain)?.popup === undefined);
    check(
      "правки фото одной услуги не меняют окно другой с тем же файлом (и её подпись)",
      JSON.stringify(ordinaryItem(other)?.popup) === otherBefore && ordinaryItem(other)?.popup?.images[0]?.alt === "Подпись соседней"
    );

    // Ключевая: обложка карточки остаётся первым фото, окно — весь список
    const kid = getKeyServiceCards()[0]!.id;
    svc.updateService(kid, {
      public: { popupEnabled: true, popupDescription: "Подробности ключевой" },
      media: { items: [{ mediaId: u2.id, alt: "Обложка" }, { mediaId: u1.id, alt: "Второе" }, { mediaId: u3.id, alt: null }], expected: expectedOf(kid) },
    });
    const card = keyCard(kid)!;
    check("ключевая: обложка карточки — первое фото, с подписью связи", card.image?.src === u2.path && card.image.alt === "Обложка");
    check("ключевая: окно получает весь список, главное — то же, что обложка", card.popup?.images.map((i) => i.src).join() === [u2.path, u1.path, u3.path].join() && JSON.stringify(card.popup.image) === JSON.stringify(card.image));
    check("ключевая: карточка не получила лишнего (поля прежние)", Object.keys(card).every((k) => ["id", "title", "description", "image", "status", "facts", "popup"].includes(k)));
    check("ключевая: в данных нет административных полей", !ADMIN_FIELDS.test(JSON.stringify(card.popup)));
    check("alt последнего фото без подписи — заголовок ключевой карточки", card.popup?.images[2]?.alt === card.title);

    // ── 2. HTTP ──
    http: {
      if (SKIP_HTTP) break http;
      console.log(`\n2. Публичная страница /services по HTTP (${PROD ? "next build + next start" : "next dev"}):`);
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
        up = /Ready in/.test(serverLog) && (await request(port, "/robots.txt").then((r) => r.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      const page = await request(port, "/services");
      check("страница /services открывается", page.status === 200, String(page.status));
      const html = page.body;
      fs.writeFileSync(path.join(workDir, "services.html"), html); // остаётся в папке проверки, если она упала
      const enc = (p: string) => encodeURIComponent(p);
      const imgTags = html.match(/<img[^>]+>/g) ?? [];
      const rendered = (p: string) => imgTags.some((tag) => tag.includes(enc(p)));
      check("карточка ключевой услуги показывает первое фото (обложка)", rendered(u2.path));
      check("остальные фото окна на странице не отрисованы картинками (окно закрыто)", !rendered(u1.path) && !rendered(u3.path));
      // Данные окна — свойства клиентского компонента, лежат в разметке страницы экранированной строкой.
      // Сериализатор страницы заменяет первое фото в images ссылкой на тот же объект, что обложка
      // карточки (image и images[0] — один объект), поэтому первый элемент — ссылка или адрес первого фото,
      // а второе и третье идут следом по порядку владельца
      const description = html.indexOf('description\\":\\"Подробности ключевой');
      const listOpen = 'images\\":[';
      const list = html.indexOf(listOpen, description);
      const afterOpen = list + listOpen.length;
      const firstIsCover = html.startsWith('\\"$', afterOpen) || html.startsWith(`{\\"src\\":\\"${u2.path}`, afterOpen);
      const second = html.indexOf(u1.path, afterOpen);
      const third = html.indexOf(u3.path, afterOpen);
      check("в данных страницы весь список окна: первое фото (то же, что обложка), второе, третье — по порядку владельца", description > 0 && list > description && firstIsCover && second > afterOpen && third > second && third - second < 400, JSON.stringify({ description, list, firstIsCover, second, third }));
      check("данные страницы не содержат идентификаторов фото и размеров", !/"mediaId"|"orphaned_at"|"trashed_at"|"bytes"/.test(html));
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

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
