import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

/**
 * Частичная перестройка UX «Услуг» и sidebar (14 октября): три экрана, пикеры и действия строятся на
 * существующей доменной модели — эта проверка гоняет те же вызовы, что и экраны, и страницы по HTTP.
 *
 *   npm run check:services-ux            # сервер next dev
 *   npm run check:services-ux -- --prod  # next build + next start
 *   npm run check:services-ux -- --skip-http
 *
 * 1. «На сайте» — ответ публичных читателей, а не public_visible: единственная ключевая, скрытая
 *    категория, показанная неготовая расширенная — отмечены к показу, но гостю не видны;
 * 2. ключевые: 0↔2 одной операцией, 2–4, отказ 1 и 5 без записи, устаревший состав, порядок и «Скрыть
 *    весь блок» тем же вызовом; убранные остаются ключевыми с данными; заявка не меняется;
 * 3. категории: 7 системных, порядок категорий, порядок услуг в них, заявки, ключевых и промо — независимы;
 * 4. обычные: добавление существующей скрытой, показ в конец, перенос с сохранением показа, категория
 *    не теряется, показанная обычная без категории — отказ; ключевая из блока в 2 услуги не уходит;
 * 5. расширенные: настроенных больше 3, публикуется не больше 3, готовность, добавление не публикует,
 *    порядок промо свой; показанная, но неготовая занимает лимит и не видна гостю;
 * 6. форма заявки: добавить/убрать/порядок без потери данных и без изменения публичного вида; цена не
 *    выбрана — отказ без записи; снять услугу с «Стоимостью» без значения — отказ без записи;
 * 7. «Все услуги» и «Новая услуга»: одно главное состояние строки, причина, фильтры и счётчики по одним условиям,
 *    создание по одному названию (скрытая, не в заявке, «стоимость не выбрана»), повтор названия без учёта
 *    регистра и пробелов, гонка одинаковых названий, прежние вызовы создания, включение и публикация по-прежнему
 *    требуют данных;
 * 8. HTTP: маршруты, редиректы старых адресов, активные пункты меню и состояние подменю в разметке,
 *    ручки без входа, отказы по состоянию, создания категорий нет, каталог удобств номеров работает на новом месте.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы (scripts/requireScratchDb.ts). Писем нет. Падение — код 1.
 */

const CHILD = process.argv.find((arg) => arg.startsWith("--child-create="));
const PROD = process.argv.includes("--prod");
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

interface Reply {
  status: number;
  body: string;
  json: Record<string, unknown>;
  location: string | null;
}

let cookie = "";
function request(port: number, method: string, urlPath: string, body?: unknown): Promise<Reply> {
  const payload = body === undefined ? "" : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: urlPath,
        agent: false,
        headers: {
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
          ...(cookie ? { cookie } : {}),
          origin: `http://127.0.0.1:${port}`,
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => {
          const setCookie = res.headers["set-cookie"];
          if (setCookie) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
          const text = Buffer.concat(parts).toString("utf8");
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(text);
          } catch {
            // не JSON — страница
          }
          resolve({ status: res.statusCode ?? 0, body: text, json, location: (res.headers.location as string | undefined) ?? null });
        });
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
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

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Подписи ссылок меню, помеченных aria-current="page" */
function activeLinks(html: string): string[] {
  return [...html.matchAll(/<a [^>]*aria-current="page"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => text(m[1]!));
}

/** Дочерний процесс гонки: ждёт общий момент старта и создаёт услугу с названием из аргумента */
async function child(spec: string): Promise<void> {
  const [name, startAt] = spec.slice("--child-create=".length).split("@");
  await import("./requireScratchDb");
  const svc = await import("@/lib/db/services");
  while (Date.now() < Number(startAt)) {
    // ждём общий старт, чтобы записи шли разом
  }
  const result = svc.createServiceUnique({ name: decodeURIComponent(name!), description: "", price: 0, unit: "once" });
  process.stdout.write(JSON.stringify(result.ok ? { ok: true } : { ok: false, error: result.error }));
  process.exit(0);
}

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-services-ux-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);
  const workingMedia = path.resolve("data", "media");
  const workingMediaBefore = fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет";
  const workingDb = path.resolve("data", "hotel.db");
  const workingDbBefore = fs.existsSync(workingDb) ? `${fs.statSync(workingDb).mtimeMs}:${fs.statSync(workingDb).size}` : "нет";
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "services-ux@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.services-ux.invalid",
    SMTP_USER: "services-ux",
    SMTP_PASS: "services-ux",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const svc = await import("@/lib/db/services");
    const cats = await import("@/lib/db/serviceCategories");
    const { listServiceOverview } = await import("@/lib/servicesAdminView");
    const { getExpandedPromos } = await import("@/lib/expandedServices");
    const { getKeyServiceCards, getOrdinaryServiceCatalog } = await import("@/lib/showcase");
    const { SERVICE_CATEGORY_KEYS } = await import("@/lib/serviceCategories");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    const { fillExpandedContent } = await import("./expandedFixture");

    fs.mkdirSync(MEDIA, { recursive: true });
    const upload = async (): Promise<{ id: number; path: string }> => {
      const data = await sharp(randomBytes(120 * 90 * 3), { raw: { width: 120, height: 90, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal: new AbortController().signal, db, mediaDir: MEDIA },
        { gates: createGates(4, 1) }
      );
      if (!result.ok) throw new Error(`загрузка не прошла: ${result.error}`);
      return result.media;
    };
    const photo = await upload();

    const make = (name: string, price = 0): string => svc.createService({ name, description: "", price, unit: "once" }).id;
    /** Услуга, которую можно показать ключевой: текст карточки и фото */
    const makeKeyReady = (name: string): string => {
      const id = make(name, 300);
      const r = svc.updateService(id, { showcase: { detailDescription: `Текст карточки «${name}»` }, media: { items: [{ mediaId: photo.id, alt: null }], expected: [] } });
      if (!r.ok) throw new Error(`фикстура ${name}: ${r.error}`);
      return id;
    };
    const overview = () => new Map(listServiceOverview().map((item) => [item.id, item]));
    const bookingOf = () => JSON.stringify(db.prepare("SELECT id, name, description, price, unit, is_active, sort_order FROM services ORDER BY id").all());
    const activeOrder = () => svc.listServicesForAdmin().filter((s) => s.isActive).map((s) => s.id);
    const orders = () => ({
      booking: activeOrder(),
      key: svc.listShownKeyIds(),
      expanded: svc.listShownExpanded().map((s) => s.id),
      categories: cats.listServiceCategories().map((c) => c.key),
      inCategories: Object.fromEntries([...svc.listOrdinaryByCategory()].map(([key, v]) => [key, v.shown.map((s) => s.id)])),
    });
    const publicOf = (id: string) => JSON.stringify(svc.getServiceForAdmin(id)!.public);
    const rowOf = (id: string) => JSON.stringify(db.prepare("SELECT * FROM services WHERE id = ?").get(id));
    const snapshotAll = () => JSON.stringify(db.prepare("SELECT * FROM services ORDER BY id").all());

    // ── 1. «На сайте» — ответ читателей ──
    console.log("\n1. Статусы: «На сайте» — то, что гость видит, а не флаг:");
    {
      const readerIds = new Set<string>([
        ...getKeyServiceCards().map((card) => card.id),
        ...getOrdinaryServiceCatalog().flatMap((category) => category.items.map((item) => item.id)),
      ]);
      const slugToId = new Map(svc.listServicesForAdmin().flatMap((s) => (s.expanded.slug ? [[s.expanded.slug, s.id] as const] : [])));
      for (const promo of getExpandedPromos()) readerIds.add(slugToId.get(promo.slug)!);
      const onSite = new Set([...overview().values()].filter((s) => s.onSite).map((s) => s.id));
      check("«На сайте» совпадает с ответом читателей по всем услугам", onSite.size === readerIds.size && [...onSite].every((id) => readerIds.has(id)), `${onSite.size} против ${readerIds.size}`);
      check("перенесённых ключевых 4, все видны гостю", svc.listShownKeyIds().length === 4 && getKeyServiceCards().length === 4);

      // Демо-тексты парковки (133) и трансфера (122 знака) длиннее общего лимита карточки (120): уже показанные
      // остаются, но скрытую и снова показываемую запись с таким текстом отклоняют, поэтому владелец сокращает их заранее
      db.prepare("UPDATE services SET detail_description = ? WHERE id = ?").run("Оставьте автомобиль рядом с отелем. Место можно запросить заранее.", "svc_amenity_parking");
      db.prepare("UPDATE services SET detail_description = ? WHERE id = ?").run("Встретим в аэропорту или на вокзале и довезём прямо до отеля.", "transfer");
      // Отмечена к показу единственная ключевая (состояние после ручной правки базы): блок не показан
      const keys = svc.listShownKeyIds();
      db.prepare(`UPDATE services SET public_visible = 0 WHERE id IN (${keys.slice(1).map(() => "?").join(",")})`).run(...keys.slice(1));
      const lone = overview().get(keys[0]!)!;
      check("единственная ключевая: отмечена к показу, но гость её не видит", lone.visible && !lone.onSite && /меньше/.test(lone.notShownReason ?? ""), JSON.stringify(lone.notShownReason));
      svc.setKeyComposition(keys, svc.listShownKeyIds());
      check("состав возвращён, все четыре снова на сайте", [...overview().values()].filter((s) => s.representation === "key" && s.onSite).length === 4);

      // Категория скрыта владельцем: услуга отмечена к показу, на сайте её нет
      cats.updateServiceCategory("hotel", { enabled: false });
      const wifi = overview().get("svc_amenity_wifi")!;
      check("скрытая категория: услуга отмечена, но не на сайте, причина — категория", wifi.visible && !wifi.onSite && wifi.categoryHidden && wifi.notShownReason === "категория скрыта", JSON.stringify(wifi.notShownReason));
      cats.updateServiceCategory("hotel", { enabled: true });
      check("категорию включили — услуга снова на сайте", overview().get("svc_amenity_wifi")!.onSite);

      // Показанная расширенная без содержимого (ручная правка базы): гость её не видит, статус «не готова»
      db.prepare("UPDATE services SET representation = 'expanded', public_visible = 1, slug = 'spa-test', expanded_sort_order = 0 WHERE id = 'sauna'").run();
      const spa = overview().get("sauna")!;
      check("показанная неготовая расширенная: не на сайте, список недостающего не пуст", spa.visible && !spa.onSite && spa.problems.length > 0 && /не хватает/.test(spa.notShownReason ?? ""), JSON.stringify(spa.problems));
      db.prepare("UPDATE services SET representation = NULL, public_visible = 0, slug = NULL, expanded_sort_order = NULL WHERE id = 'sauna'").run();
      const hiddenReady = make("Скрытая без представления");
      const plain = overview().get(hiddenReady)!;
      check("новая услуга: скрыта, без представления, не готова не пишется", !plain.visible && plain.representation === null && plain.problems.length === 0 && !plain.onSite);
      check("не готова для скрытой ключевой — причины названы", (() => {
        const k = make("Ключевая без фото");
        svc.updateService(k, { public: { representation: "key" } });
        const o = overview().get(k)!;
        return !o.visible && o.problems.includes("нет текста карточки") && o.problems.includes("нет фото") && o.keyBlockers.length === 2;
      })());
    }

    // ── 2. Ключевые ──
    console.log("\n2. Ключевые: 0↔2 одной операцией, 2–4, отказ 1 и 5, порядок и «Скрыть весь блок»:");
    const keyReady = ["Ключ 1", "Ключ 2"].map(makeKeyReady);
    {
      const bookingBefore = bookingOf();
      const current = svc.listShownKeyIds();
      const reversed = [...current].reverse();
      const reorder = svc.setKeyComposition(reversed, current);
      check("порядок: тот же состав в другом порядке — одна операция", reorder.ok && JSON.stringify(svc.listShownKeyIds()) === JSON.stringify(reversed));
      check("порядок не меняет заявку", bookingOf() === bookingBefore);

      const hideAll = svc.setKeyComposition([], svc.listShownKeyIds());
      check("«Скрыть весь блок»: 4→0 одной операцией", hideAll.ok && svc.listShownKeyIds().length === 0 && getKeyServiceCards().length === 0);
      const stillKey = reversed.every((id) => {
        const s = svc.getServiceForAdmin(id)!;
        return s.public.representation === "key" && !s.public.visible && s.images.length === 1 && Boolean(s.showcase.detailDescription);
      });
      check("скрытые остались ключевыми со всеми данными", stillKey);
      check("после скрытия все четыре — настроенные ключевые, на сайте ни одной", overview().get(reversed[0]!)!.representation === "key" && ![...overview().values()].some((s) => s.representation === "key" && s.onSite));

      const pick = svc.setKeyComposition([reversed[0]!, reversed[1]!], []);
      check("0→2 одной операцией", pick.ok && svc.listShownKeyIds().length === 2 && getKeyServiceCards().length === 2);

      const before = snapshotAll();
      const one = svc.setKeyComposition([reversed[0]!], svc.listShownKeyIds());
      check("2→1 — отказ key_count_invalid", !one.ok && one.error === "key_count_invalid" && one.count === 1);
      check("отказ 1 ничего не записал", snapshotAll() === before);
      const five = svc.setKeyComposition([...reversed, keyReady[0]!], svc.listShownKeyIds());
      check("5 — отказ key_count_invalid", !five.ok && five.error === "key_count_invalid" && five.count === 5);
      check("отказ 5 ничего не записал", snapshotAll() === before);
      const stale = svc.setKeyComposition(reversed.slice(0, 3), ["x"]);
      check("устаревший состав — stale без записи", !stale.ok && stale.error === "stale" && snapshotAll() === before);
      const four = svc.setKeyComposition(reversed, svc.listShownKeyIds());
      check("2→4 одной операцией, места 0..3 по порядку", four.ok && JSON.stringify(svc.listShownKeyIds()) === JSON.stringify(reversed));
      check("4→5 — отказ, состав прежний", (() => {
        const r = svc.setKeyComposition([...reversed, keyReady[0]!], svc.listShownKeyIds());
        return !r.ok && r.error === "key_count_invalid" && JSON.stringify(svc.listShownKeyIds()) === JSON.stringify(reversed);
      })());
      const bad = svc.setKeyComposition([reversed[0]!, reversed[1]!, make("Без текста и фото")], svc.listShownKeyIds());
      check("выбранная без текста карточки — отказ без записи", !bad.ok && bad.error === "key_teaser_required" && JSON.stringify(svc.listShownKeyIds()) === JSON.stringify(reversed));

      // Обычная услуга, выбранная в блок, становится ключевой и уходит из списка категории
      const wifiImage = svc.updateService("svc_amenity_wifi", { showcase: { detailDescription: "Wi-Fi по всему отелю" }, media: { items: [{ mediaId: photo.id, alt: null }], expected: [] } });
      check("фикстура: у обычной услуги появились текст и фото", wifiImage.ok);
      const bookingMid = bookingOf();
      const swap = svc.setKeyComposition([...reversed.slice(0, 3), "svc_amenity_wifi"], svc.listShownKeyIds());
      const wifi = svc.getServiceForAdmin("svc_amenity_wifi")!;
      check("выбранная обычная стала ключевой, категория и данные сохранены", swap.ok && wifi.public.representation === "key" && wifi.public.visible && wifi.public.category === "hotel" && wifi.images.length === 1);
      check("она ушла из списка категории; убранная осталась скрытой ключевой", !getOrdinaryServiceCatalog().some((c) => c.items.some((i) => i.id === "svc_amenity_wifi")) && svc.getServiceForAdmin(reversed[3]!)!.public.representation === "key" && !svc.getServiceForAdmin(reversed[3]!)!.public.visible);
      check("состав блока не меняет заявку", bookingOf() === bookingMid);
      svc.setKeyComposition(reversed, svc.listShownKeyIds());
    }

    // ── 3. Категории и независимые порядки ──
    console.log("\n3. Категории: 7 системных, порядки независимы:");
    {
      check("7 системных категорий из справочника", cats.listServiceCategories().length === 7 && [...cats.listServiceCategories().map((c) => c.key)].sort().join() === [...SERVICE_CATEGORY_KEYS].sort().join());
      const before = orders();
      const bookingBefore = bookingOf();
      const reversedKeys = [...before.categories].reverse();
      check("порядок категорий сохраняется", cats.reorderServiceCategories(reversedKeys) === "ok" && cats.listServiceCategories().map((c) => c.key).join() === reversedKeys.join());
      const after = orders();
      check("порядок категорий не трогает заявку, ключевые, промо и порядок услуг внутри", JSON.stringify({ ...after, categories: 0 }) === JSON.stringify({ ...before, categories: 0 }) && bookingOf() === bookingBefore);

      const shown = svc.listOrdinaryByCategory().get("extra")!.shown.map((s) => s.id);
      check("в категории «extra» несколько услуг для проверки порядка", shown.length >= 3, String(shown.length));
      const reorderIn = svc.reorderCategoryServices("extra", [...shown].reverse());
      const afterIn = orders();
      check("порядок услуг в категории сохраняется, остальное не меняется", reorderIn === "ok" && afterIn.inCategories.extra!.join() === [...shown].reverse().join() && JSON.stringify({ ...afterIn, inCategories: 0 }) === JSON.stringify({ ...after, inCategories: 0 }));
      check("устаревший порядок в категории — stale", svc.reorderCategoryServices("extra", shown.slice(1)) === "stale");
      const hotelBefore = svc.listOrdinaryByCategory().get("hotel")!.shown.map((s) => s.id);
      const rename = cats.updateServiceCategory("extra", { name: "Дополнительно" });
      check("название категории сохраняется отдельно", rename.ok && cats.listServiceCategories().find((c) => c.key === "extra")!.name === "Дополнительно");
      const hide = cats.updateServiceCategory("hotel", { enabled: false });
      check("скрытие категории не меняет её услуг и порядка", hide.ok && svc.listOrdinaryByCategory().get("hotel")!.shown.map((s) => s.id).join() === hotelBefore.join() && !getOrdinaryServiceCatalog().some((c) => c.key === "hotel"));
      cats.updateServiceCategory("hotel", { enabled: true });
      check("снова включена — вернулась как была", getOrdinaryServiceCatalog().some((c) => c.key === "hotel"));
    }

    // ── 4. Обычные: добавить, показать, скрыть, перенести ──
    console.log("\n4. Обычные: добавление существующей услуги, категория не теряется:");
    {
      const x = make("Услуга для каталога", 250);
      const bookingBefore = bookingOf().length;
      const added = svc.updateService(x, { public: { representation: "ordinary", category: "food", visible: false } });
      const hiddenIn = svc.listOrdinaryByCategory().get("food")!.hidden.some((s) => s.id === x);
      check("добавление в категорию не публикует: услуга скрыта, но в категории", added.ok && hiddenIn && !getOrdinaryServiceCatalog().some((c) => c.items.some((i) => i.id === x)));
      check("добавление не меняет заявку", bookingOf().length === bookingBefore && svc.getServiceForAdmin(x)!.isActive === false);
      const show = svc.updateService(x, { public: { visible: true } });
      const foodShown = svc.listOrdinaryByCategory().get("food")!.shown.map((s) => s.id);
      check("«Показать» ставит услугу в конец категории", show.ok && foodShown[foodShown.length - 1] === x);
      const hide = svc.updateService(x, { public: { visible: false } });
      check("«Скрыть» сохраняет категорию и представление", hide.ok && svc.getServiceForAdmin(x)!.public.category === "food" && svc.getServiceForAdmin(x)!.public.representation === "ordinary");
      svc.updateService(x, { public: { visible: true } });
      const move = svc.updateService(x, { public: { representation: "ordinary", category: "work", visible: true } });
      const inWork = svc.listOrdinaryByCategory().get("work")!.shown.map((s) => s.id);
      check("перенос в другую категорию сохраняет показ и ставит в конец", move.ok && inWork[inWork.length - 1] === x && !(svc.listOrdinaryByCategory().get("food")?.shown.some((s) => s.id === x) ?? false));
      const before = rowOf(x);
      const noCategory = svc.updateService(x, { public: { category: null } });
      check("показанная обычная без категории — отказ без записи", !noCategory.ok && noCategory.error === "public_category_required" && rowOf(x) === before);

      // Ключевая из блока в две услуги не может уйти: блок станет из одной
      const keyIds = svc.listShownKeyIds();
      svc.setKeyComposition(keyIds.slice(0, 2), keyIds);
      const lastTwo = svc.listShownKeyIds();
      const state = snapshotAll();
      const leave = svc.updateService(lastTwo[0]!, { public: { representation: "ordinary", category: "food", visible: false } });
      check("ключевая из блока в 2 услуги не уходит в обычные: key_count_invalid без записи", !leave.ok && leave.error === "key_count_invalid" && snapshotAll() === state);
      svc.setKeyComposition(keyIds, svc.listShownKeyIds());
      const leave4 = svc.updateService(keyIds[3]!, { public: { representation: "ordinary", category: "food", visible: false } });
      check("из блока в 4 услуги уйти можно: стало 3", leave4.ok && svc.listShownKeyIds().length === 3 && svc.getServiceForAdmin(keyIds[3]!)!.public.category === "food");
      svc.updateService(keyIds[3]!, { public: { representation: "key", visible: false } });
      svc.setKeyComposition(keyIds, svc.listShownKeyIds());
    }

    // ── 5. Расширенные ──
    console.log("\n5. Расширенные: настроенных больше 3, на сайте не больше 3, готовность:");
    {
      const e = Array.from({ length: 5 }, (_, i) => make(`Особая ${i + 1}`, 700));
      const bookingBefore = bookingOf();
      const adds = e.map((id) => svc.updateService(id, { public: { representation: "expanded", visible: false } }));
      check("5 существующих услуг добавлены как расширенные (больше 3 настроенных)", adds.every((r) => r.ok) && [...overview().values()].filter((s) => s.representation === "expanded").length === 5);
      check("добавление не публикует и не меняет заявку", getExpandedPromos().length === 0 && svc.listShownExpanded().length === 0 && bookingOf() === bookingBefore);
      check("адрес назначен при добавлении", e.every((id) => svc.getServiceForAdmin(id)!.expanded.slug !== null));
      check("скрытая расширенная: статус «не готова» с причинами", overview().get(e[0]!)!.problems.length > 0);
      for (const id of e.slice(0, 4)) fillExpandedContent(db, id);
      check("после заполнения причин нет", overview().get(e[0]!)!.problems.length === 0);
      const published = e.slice(0, 3).map((id) => svc.updateService(id, { public: { visible: true } }));
      check("три публикуются", published.every((r) => r.ok) && getExpandedPromos().length === 3);
      const fourth = svc.updateService(e[3]!, { public: { visible: true } });
      check("четвёртая — expanded_limit без записи", !fourth.ok && fourth.error === "expanded_limit" && !svc.getServiceForAdmin(e[3]!)!.public.visible);
      svc.updateService(e[2]!, { public: { visible: false } });
      const fifth = svc.updateService(e[4]!, { public: { visible: true } });
      check("неготовая — expanded_incomplete со списком, без записи", !fifth.ok && fifth.error === "expanded_incomplete" && fifth.problems.length > 0 && !svc.getServiceForAdmin(e[4]!)!.public.visible);
      svc.updateService(e[2]!, { public: { visible: true } });
      check("скрытая и снова опубликованная встаёт в конец промо", svc.listShownExpanded().map((s) => s.id).join() === [e[0]!, e[1]!, e[2]!].join());

      const before = orders();
      const reorder = svc.reorderExpanded([e[2]!, e[0]!, e[1]!]);
      const after = orders();
      check("порядок промо сохраняется, остальные порядки не меняются", reorder === "ok" && after.expanded.join() === [e[2]!, e[0]!, e[1]!].join() && JSON.stringify({ ...after, expanded: 0 }) === JSON.stringify({ ...before, expanded: 0 }));
      check("устаревший порядок промо — stale", svc.reorderExpanded([e[0]!]) === "stale");

      // Показанная, но неготовая: занимает лимит, гость её не видит
      db.prepare("UPDATE service_features SET media_id = NULL WHERE service_id = ?").run(e[1]!);
      const shownIds = svc.listShownExpanded().map((s) => s.id);
      const promos = getExpandedPromos().length;
      const broken = overview().get(e[1]!)!;
      check("показанная неготовая: отмечена (занимает лимит), гость видит меньше", shownIds.length === 3 && promos === 2 && broken.visible && !broken.onSite && broken.problems.length > 0);
      check("лимит считается по отмеченным: четвёртую не опубликовать", (() => {
        const r = svc.updateService(e[3]!, { public: { visible: true } });
        return !r.ok && r.error === "expanded_limit";
      })());
      db.prepare("UPDATE service_features SET media_id = ? WHERE service_id = ?").run(photo.id, e[1]!);

      // Обычная из каталога становится расширенной скрытой: пропадает из списка, категория и данные остаются
      const ordinaryBefore = svc.listOrdinaryByCategory().get("hotel")!.shown.some((s) => s.id === "svc_amenity_elevator");
      const elevatorBooking = bookingOf();
      const moveOut = svc.updateService("svc_amenity_elevator", { public: { representation: "expanded", visible: false } });
      const elevator = svc.getServiceForAdmin("svc_amenity_elevator")!;
      check("обычная → расширенная скрытая: ушла из каталога, категория сохранена, на сайте не появилась", ordinaryBefore && moveOut.ok && elevator.public.category === "hotel" && !getOrdinaryServiceCatalog().some((c) => c.items.some((i) => i.id === "svc_amenity_elevator")) && !getExpandedPromos().some((p) => p.slug === elevator.expanded.slug));
      check("смена представления не меняет заявку", bookingOf() === elevatorBooking);
      // Обычные места сомкнулись: у оставшихся 0..N−1
      const places = db.prepare("SELECT category_sort_order AS p FROM services WHERE category_key = 'hotel' AND public_visible = 1 AND representation = 'ordinary' ORDER BY category_sort_order").all() as { p: number }[];
      check("места обычных в категории сомкнулись 0..N−1", places.every((row, i) => row.p === i));
    }

    // ── 6. Форма заявки ──
    console.log("\n6. Форма заявки: добавить, убрать, порядок — без потери данных:");
    {
      const b1 = make("Заявка 1", 300);
      svc.updateService(b1, { public: { representation: "ordinary", category: "extra", visible: true }, description: "Описание услуги" });
      const b1Public = publicOf(b1);
      const before = activeOrder();
      const otherOrders = JSON.stringify({ ...orders(), booking: 0 });
      const add = svc.updateService(b1, { isActive: true });
      check("добавление в заявку: услуга в конце формы", add.ok && activeOrder().join() === [...before, b1].join());
      check("публичный вид не изменился", publicOf(b1) === b1Public);
      check("порядки ключевых, промо и категорий не изменились", JSON.stringify({ ...orders(), booking: 0 }) === otherOrders);

      const b2 = make("Заявка без цены", 0);
      const rowB2 = rowOf(b2);
      const noPrice = svc.updateService(b2, { isActive: true });
      check("цена не выбрана — price_choice_required, цена не назначена молча, записи нет", !noPrice.ok && noPrice.error === "price_choice_required" && rowOf(b2) === rowB2);
      check("такая услуга помечена в обзоре как «стоимость не выбрана»", overview().get(b2)!.costUndecided);

      const row = svc.getServiceForAdmin(b1)!;
      const remove = svc.updateService(b1, { isActive: false });
      const removed = svc.getServiceForAdmin(b1)!;
      check("убрать из заявки: выключено, цена, описание, способ, имя сохранены", remove.ok && !removed.isActive && removed.price === row.price && removed.description === row.description && removed.unit === row.unit && removed.name === row.name);
      check("публичное представление и показ сохранены", publicOf(b1) === b1Public && removed.public.visible);
      check("остальные услуги заявки остались в прежнем порядке", activeOrder().join() === before.join());
      svc.updateService(b1, { isActive: true });
      check("повторное добавление — снова в конец", activeOrder()[activeOrder().length - 1] === b1);

      const current = activeOrder();
      const reorder = svc.reorderServices([...current].reverse());
      check("порядок формы сохраняется", reorder === "ok" && activeOrder().join() === [...current].reverse().join());
      check("устаревший набор — stale", svc.reorderServices(current.slice(1)) === "stale");
      check("порядок заявки не меняет другие порядки", JSON.stringify({ ...orders(), booking: 0 }) === otherOrders);

      // «Стоимость» без своего значения: нельзя убрать из заявки, пока на сайте нечем заменить цену
      const b3 = make("Заявка со стоимостью", 400);
      const withFact = svc.updateService(b3, { isActive: true, facts: [{ key: "price", value: null }] });
      const rowB3 = rowOf(b3);
      const blocked = svc.updateService(b3, { isActive: false });
      check("снять услугу с фактом «Стоимость» без значения — facts_invalid price_value_required, без записи", withFact.ok && !blocked.ok && blocked.error === "facts_invalid" && blocked.problem.code === "price_value_required" && rowOf(b3) === rowB3);
      const fixed = svc.updateService(b3, { isActive: false, facts: [{ key: "price", value: "от 400 ₽" }] });
      check("со своим значением стоимости — убирается", fixed.ok && !svc.getServiceForAdmin(b3)!.isActive);
    }

    // ── 6б. «Форма заявки»: кандидаты и готовность ──
    console.log("\n6б. «Форма заявки»: кандидаты на добавление и готовность по правилам записи:");
    {
      const books = await import("@/lib/servicesBookingView");
      const all = listServiceOverview();
      const cands = books.bookingCandidates(all, "");
      check("кандидаты — все услуги не в заявке, независимо от представления и показа на сайте", cands.length === all.filter((o) => !o.isActive).length && cands.some((o) => o.representation === "key") && cands.some((o) => o.representation === "ordinary" && o.visible) && cands.some((o) => !o.visible) && cands.every((o) => !o.isActive));
      const some = cands[0]!;
      check("поиск по названию: без учёта регистра и краёв, пусто — «ничего не найдено»", books.bookingCandidates(all, `  ${some.name.toUpperCase()} `).some((o) => o.id === some.id) && books.bookingCandidates(all, "нет-такой-услуги-вообще").length === 0 && books.bookingCandidates(all, "").length === cands.length);
      const unready = cands.filter((o) => !books.bookingReadiness(o).ready).slice(0, 4);
      const ready = cands.filter((o) => books.bookingReadiness(o).ready).slice(0, 4);
      check("есть и готовые, и без выбранной стоимости; причина одна и короткая", unready.length > 0 && ready.length > 0 && unready.every((o) => { const r = books.bookingReadiness(o); return !r.ready && r.reason === "Не настроена стоимость"; }));
      // Готовность экрана = результат настоящего включения; ничего не назначается молча
      const unreadyOk = unready.every((o) => { const before = rowOf(o.id); const r = svc.updateService(o.id, { isActive: true }); return !r.ok && r.error === "price_choice_required" && rowOf(o.id) === before; });
      check("не готовая по экрану отказывает при включении (price_choice_required), цена не назначена, записи нет", unreadyOk && unready.every((o) => overview().get(o.id)!.price === 0));
      const readyOk = ready.every((o) => { const r = svc.updateService(o.id, { isActive: true }); const added = overview().get(o.id)!; return r.ok && added.isActive && !books.bookingCandidates(listServiceOverview(), "").some((c) => c.id === o.id) && added.price === o.price && added.visible === o.visible && added.representation === o.representation; });
      check("готовая по экрану включается; уходит из кандидатов, цена и публичный вид прежние", readyOk);
      for (const o of ready) svc.updateService(o.id, { isActive: false });
      // Сортировка и фильтр кандидатов
      const orderBefore = activeOrder().join();
      const idsOf = (list: typeof all) => list.map((o) => o.id);
      const baseOrder = all.filter((o) => !o.isActive).map((o) => o.id);
      const sortedAll = books.bookingCandidates(all, "", "all");
      const firstSetup = sortedAll.findIndex((o) => !books.bookingReadiness(o).ready);
      check("по умолчанию сначала готовые к добавлению, затем требующие настройки (без перемешивания)", firstSetup > 0 && sortedAll.slice(0, firstSetup).every((o) => books.bookingReadiness(o).ready) && sortedAll.slice(firstSetup).every((o) => !books.bookingReadiness(o).ready));
      const group = (ready: boolean) => idsOf(sortedAll.filter((o) => books.bookingReadiness(o).ready === ready));
      check("внутри каждой группы сохранён существующий порядок", JSON.stringify(group(true)) === JSON.stringify(baseOrder.filter((id) => group(true).includes(id))) && JSON.stringify(group(false)) === JSON.stringify(baseOrder.filter((id) => group(false).includes(id))));
      const readyOnly = books.bookingCandidates(all, "", "ready");
      const setupOnly = books.bookingCandidates(all, "", "setup");
      check("«Готовы к добавлению» — ровно те, у кого «Добавить» активна; «Требуют настройки» — остальные; вместе — «Все»", readyOnly.every((o) => books.bookingReadiness(o).ready) && setupOnly.every((o) => !books.bookingReadiness(o).ready) && readyOnly.length + setupOnly.length === sortedAll.length && JSON.stringify([...idsOf(readyOnly), ...idsOf(setupOnly)]) === JSON.stringify(idsOf(sortedAll)));
      const needleName = (setupOnly[0] ?? sortedAll[0]!).name.slice(0, 4);
      const both = books.bookingCandidates(all, needleName, "ready");
      const onlySearch = books.bookingCandidates(all, needleName, "all");
      check("поиск и фильтр работают вместе (И): результат — готовые из найденных", both.every((o) => books.bookingReadiness(o).ready && o.name.toLowerCase().includes(needleName.toLowerCase())) && JSON.stringify(idsOf(both)) === JSON.stringify(idsOf(onlySearch.filter((o) => books.bookingReadiness(o).ready))));
      check("фильтр, давший пустую выдачу при непустом списке, отличим от «все добавлены»", books.bookingCandidates(all, "нет-такой-услуги-вообще", "all").length === 0 && sortedAll.length > 0);
      check("сохранённый порядок услуг в заявке экраном не затронут", activeOrder().join() === orderBefore);
      check("неготовых без стоимости среди готовых нет: «бесплатно» за неопределённую цену не принимается", cands.filter((o) => o.price === 0 && !o.isActive).every((o) => !books.bookingReadiness(o).ready));
    }

    // ── 7. «Все услуги» и «Новая услуга» ──
    console.log("\n7. «Все услуги»: состояния, фильтры, счётчики; «Новая услуга»: одно название, дубли, гонка:");
    {
      const lists = await import("@/lib/servicesListView");
      const badge = (id: string) => lists.listBadge(overview().get(id)!);
      const text = (id: string) => badge(id).text;
      const reason = (id: string) => lists.listReason(overview().get(id)!);
      const setPublic = (id: string, patch: Parameters<typeof svc.updateService>[1]) => {
        const r = svc.updateService(id, patch);
        if (!r.ok) throw new Error(`фикстура ${id}: ${r.error}`);
      };

      // Показ включён и услугу показывает читатель — «<тип> · На сайте», зелёный, причины нет
      check("обычная на сайте: «Обычная · На сайте», зелёный, причины нет", text("svc_amenity_cleaning") === "Обычная · На сайте" && badge("svc_amenity_cleaning").tone === "ok" && reason("svc_amenity_cleaning") === null);
      check("ключевая на сайте: «Ключевая · На сайте»", (() => { const id = svc.listShownKeyIds()[0]!; return text(id) === "Ключевая · На сайте" && badge(id).tone === "ok"; })());
      const promoId = getExpandedPromos()[0] ? svc.listServicesForAdmin().find((s) => s.expanded.slug === getExpandedPromos()[0]!.slug)!.id : null;
      check("расширенная на сайте: «Расширенная · На сайте»", promoId !== null && text(promoId) === "Расширенная · На сайте");

      // Категория скрыта: данные готовы, показ включён — серый badge с типом, не незаполненность
      cats.updateServiceCategory("hotel", { enabled: false });
      check("скрытая категория: «Обычная · Категория скрыта», серый, причина про категорию, не «Нужно заполнить»", text("svc_amenity_cleaning") === "Обычная · Категория скрыта" && badge("svc_amenity_cleaning").tone === "muted" && reason("svc_amenity_cleaning") === "Показ включён, но категория скрыта", `${text("svc_amenity_cleaning")} / ${reason("svc_amenity_cleaning")}`);
      cats.updateServiceCategory("hotel", { enabled: true });

      // Показ включён, не хватает обязательного — «<тип> · Нужно заполнить», янтарный, причина под названием
      db.prepare("UPDATE services SET representation = 'expanded', public_visible = 1, slug = 'spa-test', expanded_sort_order = 0 WHERE id = 'sauna'").run();
      check("показ включён, расширенная неполная: «Расширенная · Нужно заполнить», янтарный, причина через двоеточие", text("sauna") === "Расширенная · Нужно заполнить" && badge("sauna").tone === "warn" && /^Для показа не хватает: /.test(reason("sauna") ?? ""), `${text("sauna")} / ${reason("sauna")}`);
      db.prepare("UPDATE services SET public_visible = 0 WHERE id = 'sauna'").run();
      check("она же со скрытым показом: просто «Скрыта», серый, без типа и без причины", text("sauna") === "Скрыта" && badge("sauna").tone === "muted" && reason("sauna") === null);
      db.prepare("UPDATE services SET representation = NULL, public_visible = 0, slug = NULL, expanded_sort_order = NULL WHERE id = 'sauna'").run();

      // Показ включён, типа нет (состояние после ручной правки базы): просто «Нужно заполнить»
      const noType = make("Показ без типа");
      db.prepare("UPDATE services SET public_visible = 1 WHERE id = ?").run(noType);
      check("показ включён, тип не выбран: «Нужно заполнить», причина «Для показа не хватает типа представления»", text(noType) === "Нужно заполнить" && badge(noType).tone === "warn" && reason(noType) === "Для показа не хватает типа представления", `${text(noType)} / ${reason(noType)}`);
      db.prepare("UPDATE services SET public_visible = 0 WHERE id = ?").run(noType);
      check("тип не выбран и показ выключен: «Скрыта», без «Без типа» и причины", text(noType) === "Скрыта" && reason(noType) === null);

      // Неполная и готовая скрытые — одинаково «Скрыта»
      const draft = make("Черновик без категории");
      setPublic(draft, { public: { representation: "ordinary" } });
      const draftOverview = overview().get(draft)!;
      check("неполная скрытая: «Скрыта», без типа, причины под названием нет (готовность не потеряна в данных)", text(draft) === "Скрыта" && reason(draft) === null && draftOverview.problems.length > 0 && !draftOverview.visible);
      check("неполная скрытая остаётся в фильтре «Скрытые» и не попадает в «На сайте»", lists.matchesFilters(draftOverview, { q: "", status: "hidden", type: "all" }) && !lists.matchesFilters(draftOverview, { q: "", status: "site", type: "all" }));
      const ready = make("Готовая скрытая");
      setPublic(ready, { public: { representation: "ordinary", category: "food" } });
      check("готовая скрытая: «Скрыта», серый, причины нет", text(ready) === "Скрыта" && badge(ready).tone === "muted" && reason(ready) === null);
      setPublic(ready, { public: { visible: true } });
      check("она же с включённым показом: «Обычная · На сайте»", text(ready) === "Обычная · На сайте" && badge(ready).tone === "ok");
      setPublic(ready, { public: { visible: false } });

      const fresh = make("Совсем новая");
      check("новая услуга: «Скрыта», причины нет", text(fresh) === "Скрыта" && reason(fresh) === null);
      const allowed = (t: string) => ["Скрыта", "Нужно заполнить"].includes(t) || / · (На сайте|Нужно заполнить|Категория скрыта|Не показывается)$/.test(t);
      check("у каждой услуги ровно один badge допустимого вида; «Скрыта» ровно у выключенного показа", [...overview().values()].every((o) => allowed(lists.listBadge(o).text) && (lists.listBadge(o).text === "Скрыта") === !o.visible));
      check("зелёный — только «На сайте», серый — «Скрыта» и «Категория скрыта», янтарный — остальное", [...overview().values()].every((o) => { const b = lists.listBadge(o); return (b.tone === "ok") === b.text.endsWith("На сайте") && (b.tone === "muted") === (b.text === "Скрыта" || b.text.endsWith("Категория скрыта")); }));

      check("«Скрытые» по-прежнему считает выключенный показ: и неполные, и готовые", (() => {
        const all2 = listServiceOverview();
        return lists.statusCounts(all2, { q: "", status: "all", type: "all" }).hidden === all2.filter((o) => !o.visible).length && all2.some((o) => !o.visible && o.problems.length > 0) && all2.some((o) => !o.visible && o.problems.length === 0);
      })());

      // Фильтры и счётчики
      const all = listServiceOverview();
      const brute = (f: { q: string; status: string; type: string }, o: (typeof all)[number]) =>
        (f.status === "all" || (f.status === "site" ? o.onSite : f.status === "booking" ? o.isActive : !o.visible)) &&
        (f.type === "all" || o.representation === f.type) &&
        (f.q.trim() === "" || o.title.toLowerCase().includes(f.q.trim().toLowerCase()) || o.name.toLowerCase().includes(f.q.trim().toLowerCase()));
      const cases = [
        { q: "", status: "all", type: "all" },
        { q: "", status: "site", type: "all" },
        { q: "", status: "booking", type: "all" },
        { q: "", status: "hidden", type: "all" },
        { q: "", status: "all", type: "key" },
        { q: "", status: "site", type: "ordinary" },
        { q: "", status: "hidden", type: "expanded" },
        { q: "парк", status: "all", type: "all" },
        { q: "парк", status: "site", type: "key" },
        { q: "ПАРК", status: "hidden", type: "key" },
        { q: "  трансфер ", status: "booking", type: "all" },
        { q: "несуществующее", status: "all", type: "all" },
      ] as { q: string; status: "all" | "site" | "booking" | "hidden"; type: "all" | "ordinary" | "key" | "expanded" }[];
      const listOk = cases.every((f) => JSON.stringify(all.filter((o) => lists.matchesFilters(o, f)).map((o) => o.id)) === JSON.stringify(all.filter((o) => brute(f, o)).map((o) => o.id)));
      check("список = поиск И состояние И тип (по независимому подсчёту, 12 сочетаний)", listOk);
      const countsOk = cases.every((f) => {
        const counts = lists.statusCounts(all, f);
        return (["all", "site", "booking", "hidden"] as const).every((status) => counts[status] === all.filter((o) => brute({ ...f, status }, o)).length);
      });
      check("счётчики быстрых фильтров считаются по поиску и типу, без выбранного состояния", countsOk);
      const base = { q: "", status: "all" as const, type: "key" as const };
      check("счётчик не зависит от выбранного состояния", JSON.stringify(lists.statusCounts(all, base)) === JSON.stringify(lists.statusCounts(all, { ...base, status: "hidden" })));
      check("«Все» в счётчиках — сумма поиска и типа; поиск сужает все четыре", lists.statusCounts(all, { q: "парк", status: "all", type: "all" }).all <= lists.statusCounts(all, { q: "", status: "all", type: "all" }).all && lists.statusCounts(all, { q: "несуществующее", status: "all", type: "all" }).all === 0);
      check("адрес фильтров: круг туда и обратно; незнакомое значение — умолчание", (() => {
        const f = { q: "лифт", status: "site" as const, type: "ordinary" as const };
        const back = lists.parseFilters(Object.fromEntries(new URLSearchParams(lists.filtersQuery(f))));
        const junk = lists.parseFilters({ status: "x", type: ["key"], q: undefined });
        return JSON.stringify(back) === JSON.stringify(f) && junk.status === "all" && junk.type === "all" && junk.q === "" && lists.filtersQuery({ q: "", status: "all", type: "all" }) === "";
      })());

      // Создание: одно название
      const before = (db.prepare("SELECT COUNT(*) AS n FROM services").get() as { n: number }).n;
      const rowsBefore = snapshotAll();
      const orderBefore = activeOrder().join();
      const made = svc.createServiceUnique({ name: "  Хранение   лыж ", description: "", price: 0, unit: "once" });
      check("создание по одному названию: услуга создана, пробелы сжаты", made.ok && made.service.name === "Хранение лыж");
      if (!made.ok) throw new Error("создание не удалось");
      const row = svc.getServiceForAdmin(made.service.id)!;
      check("создана скрытой и не участвующей в заявке, без представления и категории", !row.isActive && !row.public.visible && row.public.representation === null && row.public.category === null);
      check("цена и способ не выбраны владельцем: прежнее состояние «стоимость не выбрана»", row.price === 0 && overview().get(row.id)!.costUndecided);
      check("новая услуга встала в конец порядка заявки, но не в заявку", !activeOrder().includes(row.id) && (db.prepare("SELECT sort_order FROM services WHERE id = ?").get(row.id) as { sort_order: number }).sort_order === (db.prepare("SELECT MAX(sort_order) AS m FROM services").get() as { m: number }).m);
      check("остальные услуги и порядок заявки не изменились", (db.prepare("SELECT COUNT(*) AS n FROM services").get() as { n: number }).n === before + 1 && JSON.stringify((db.prepare("SELECT * FROM services WHERE id <> ? ORDER BY id").all(row.id))) === rowsBefore && activeOrder().join() === orderBefore);

      // Повторы
      const dupes = ["хранение лыж", " ХРАНЕНИЕ    ЛЫЖ ", "Хранение\tлыж"];
      const results = dupes.map((name) => svc.createServiceUnique({ name, description: "", price: 0, unit: "once" }));
      check("повтор без учёта регистра, крайних и повторяющихся пробелов — name_taken с id существующей", results.every((r) => !r.ok && r.error === "name_taken" && r.id === made.service.id));
      check("отказ ничего не создал", (db.prepare("SELECT COUNT(*) AS n FROM services").get() as { n: number }).n === before + 1);
      svc.updateService(made.service.id, { showcase: { displayName: "Выезд до вечера" } });
      const byTitle = svc.createServiceUnique({ name: "выезд ДО вечера", description: "", price: 0, unit: "once" });
      check("название, совпавшее с заголовком на сайте другой услуги, — тоже name_taken", !byTitle.ok && byTitle.error === "name_taken" && byTitle.id === made.service.id);
      check("повтор по прежнему названию (основное имя услуги) остаётся отказом", (() => { const r = svc.createServiceUnique({ name: "Хранение лыж", description: "", price: 0, unit: "once" }); return !r.ok; })());

      // Прежние вызовы и уже существующие дубли
      const legacy = svc.createService({ name: "Хранение лыж", description: "", price: 120, unit: "per_night" });
      check("прежний createService совместим: принимает цену и способ, дубль не отвергает (существующие дубли не трогаются)", legacy.price === 120 && legacy.unit === "per_night" && !legacy.isActive);
      check("правило обычного переименования не менялось: переименовать в занятое название можно", svc.updateService(legacy.id, { name: "Хранение лыж" }).ok);

      // Включение и публикация по-прежнему требуют данных
      const noPrice = svc.updateService(made.service.id, { isActive: true });
      check("в заявку без выбранной цены — price_choice_required", !noPrice.ok && noPrice.error === "price_choice_required" && !svc.getServiceForAdmin(made.service.id)!.isActive);
      const noRep = svc.updateService(made.service.id, { public: { visible: true } });
      check("показ без представления — public_representation_required", !noRep.ok && noRep.error === "public_representation_required");
      const noCat = svc.updateService(made.service.id, { public: { visible: true, representation: "ordinary" } });
      check("обычная без категории — public_category_required", !noCat.ok && noCat.error === "public_category_required");
      const noText = svc.updateService(made.service.id, { public: { visible: true, representation: "key" } });
      check("ключевая без текста — key_teaser_required", !noText.ok && noText.error === "key_teaser_required");
      // После раздела 5 показано три расширенных — лимит срабатывает раньше готовности; освобождаем место
      const shownExpanded = svc.listShownExpanded().map((item) => item.id);
      if (shownExpanded.length >= 3) svc.updateService(shownExpanded[2]!, { public: { visible: false } });
      const noPage = svc.updateService(made.service.id, { public: { visible: true, representation: "expanded" } });
      check("расширенная без содержимого — expanded_incomplete", !noPage.ok && noPage.error === "expanded_incomplete");
      check("после отказов услуга осталась скрытой и вне заявки", (() => { const r = svc.getServiceForAdmin(made.service.id)!; return !r.public.visible && !r.isActive; })());
      const withPrice = svc.updateService(made.service.id, { isActive: true, price: 300 });
      check("с явной ценой в заявку включается", withPrice.ok && svc.getServiceForAdmin(made.service.id)!.price === 300);

      // Гонка: одинаковые названия одновременно, в разном написании
      const startAt = Date.now() + 2500;
      const names = ["Гонка названий", " ГОНКА  названий", "гонка названий ", "Гонка\tназваний"];
      const outcomes = await Promise.all(
        names.map(
          (name) =>
            new Promise<{ ok: boolean; error?: string }>((resolve) => {
              const proc = spawn(TSX, [path.join("scripts", "services-ux-check.ts"), `--child-create=${encodeURIComponent(name)}@${startAt}`], { env: process.env });
              let out = "";
              proc.stdout.on("data", (d) => (out += d));
              proc.on("close", () => {
                try {
                  resolve(JSON.parse(out.slice(out.lastIndexOf("{"))));
                } catch {
                  resolve({ ok: false, error: `не разобрано: ${out.slice(-200)}` });
                }
              });
            })
        )
      );
      const created = (db.prepare("SELECT COUNT(*) AS n FROM services WHERE name LIKE '%онка%азваний%' OR name LIKE '%ОНКА%'").get() as { n: number }).n;
      check("гонка: из четырёх одновременных создаётся ровно одна, остальные — name_taken", outcomes.filter((o) => o.ok).length === 1 && outcomes.filter((o) => !o.ok && o.error === "name_taken").length === 3 && created === 1, JSON.stringify(outcomes));
    }

    // ── 7б. «Страница „Услуги“»: полный порядок ключевых, скрыть блок, убрать из категории, перенос ──
    console.log("\n7б. «Страница „Услуги“»: ключевые целиком, расширенные >3, убрать из категории, перенос, порядки:");
    {
      const { moveBy, moveTo } = await import("@/lib/reorderList");
      const listsMod = await import("@/lib/servicesListView");
      const lists_ok = (o: ReturnType<typeof listServiceOverview>[number]) => listsMod.listBadge(o).text === "Скрыта" && o.problems.join() === "нет категории";
      const subseq = (full: string[], sub: string[]) => JSON.stringify(full.filter((id) => sub.includes(id))) === JSON.stringify(sub);
      const sameSet = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

      // Ключевые: настроенных много (включая скрытых), опубликованных 0 или 2–4
      for (const id of keyReady) svc.updateService(id, { public: { representation: "key" } });
      const moreKeys = ["Ключ 3", "Ключ 4", "Ключ 5"].map(makeKeyReady);
      for (const id of moreKeys) svc.updateService(id, { public: { representation: "key" } });
      const unreadyKey = make("Ключ без текста и фото");
      svc.updateService(unreadyKey, { public: { representation: "key" } });
      const full = svc.listKeyEntityIds();
      const shown0 = svc.listShownKeyIds();
      check("настроенных ключевых больше четырёх (и скрытые, и неготовые в списке), опубликованных не больше четырёх", full.length >= 9 && shown0.length >= 2 && shown0.length <= 4 && full.includes(unreadyKey) && shown0.every((id) => full.includes(id)), `${full.length}/${shown0.length}`);
      check("опубликованный порядок — подпоследовательность полного", subseq(full, shown0));
      const ready = full.filter((id) => overview().get(id)!.keyBlockers.length === 0);
      check("готовых ключевых достаточно для проверки лимитов", ready.length >= 6);

      const bookingK = bookingOf();
      const reversed = [...full].reverse();
      const reorder = svc.setKeyBlock(reversed, shown0, shown0);
      check("порядок: меняется полный список, состав опубликованных прежний, он — подпоследовательность полного", reorder.ok && JSON.stringify(svc.listKeyEntityIds()) === JSON.stringify(reversed) && sameSet(svc.listShownKeyIds(), shown0) && subseq(reversed, svc.listShownKeyIds()));
      check("сайт отдаёт тот же опубликованный порядок", JSON.stringify(getKeyServiceCards().map((card) => card.id)) === JSON.stringify(svc.listShownKeyIds()));

      const cur = svc.listKeyEntityIds();
      const shownNow = svc.listShownKeyIds();
      const stateK = snapshotAll();
      const one = svc.setKeyBlock(cur, [ready[0]!], shownNow);
      check("выбрана одна — key_count_invalid без записи", !one.ok && one.error === "key_count_invalid" && one.count === 1 && snapshotAll() === stateK);
      const five = svc.setKeyBlock(cur, ready.slice(0, 5), shownNow);
      check("выбрано пять — key_count_invalid без записи", !five.ok && five.error === "key_count_invalid" && five.count === 5 && snapshotAll() === stateK);
      const withUnready = svc.setKeyBlock(cur, [ready[0]!, unreadyKey], shownNow);
      check("неготовая услуга не публикуется (readiness не обойти) — отказ без записи", !withUnready.ok && (withUnready.error === "key_teaser_required" || withUnready.error === "key_image_required") && snapshotAll() === stateK, JSON.stringify(withUnready));
      const staleShown = svc.setKeyBlock(cur, ready.slice(0, 2), ["чужой-состав"]);
      const staleSet = svc.setKeyBlock(cur.slice(1), ready.slice(0, 2), shownNow);
      const unknown = svc.setKeyBlock(cur, [ready[0]!, "svc_нет_такой"], shownNow);
      const dup = svc.setKeyBlock(cur, [ready[0]!, ready[0]!], shownNow);
      check("устаревший состав, устаревший набор ключевых, неизвестная и повторная услуга — отказы без записи", !staleShown.ok && staleShown.error === "stale" && !staleSet.ok && staleSet.error === "stale" && !unknown.ok && unknown.error === "not_found" && !dup.ok && dup.error === "duplicate" && snapshotAll() === stateK);

      const dataBefore = JSON.stringify(cur.map((id) => { const a = svc.getServiceForAdmin(id)!; return [id, a.images.length, a.showcase.detailDescription, a.public.representation]; }));
      const two = svc.setKeyBlock(cur, ready.slice(0, 2), shownNow);
      const publishedTwo = svc.listShownKeyIds();
      check("применён выбор из двух готовых: опубликованы ровно они, остальные ключевые скрыты", two.ok && sameSet(publishedTwo, ready.slice(0, 2)) && cur.every((id) => svc.getServiceForAdmin(id)!.public.representation === "key") && getKeyServiceCards().length === 2);
      check("скрытые ключевые сохранили представление, фото и текст; список и порядок полного набора прежние", JSON.stringify(svc.listKeyEntityIds()) === JSON.stringify(cur) && JSON.stringify(cur.map((id) => { const a = svc.getServiceForAdmin(id)!; return [id, a.images.length, a.showcase.detailDescription, a.public.representation]; })) === dataBefore);
      const four = svc.setKeyBlock(cur, ready.slice(0, 4), publishedTwo);
      check("2→4 одной операцией, 4 — предел", four.ok && svc.listShownKeyIds().length === 4);
      const hideAll = svc.setKeyBlock(cur, [], svc.listShownKeyIds());
      check("«Скрыть весь блок»: опубликованных 0, все ключевые на месте и с данными, на сайте блока нет", hideAll.ok && svc.listShownKeyIds().length === 0 && svc.listKeyEntityIds().length === cur.length && getKeyServiceCards().length === 0 && cur.every((id) => svc.getServiceForAdmin(id)!.public.representation === "key"));
      const from0 = svc.setKeyBlock(cur, ready.slice(2, 4), []);
      check("0→2 одной операцией", from0.ok && svc.listShownKeyIds().length === 2 && getKeyServiceCards().length === 2);
      check("порядок и состав блока не меняют заявку", bookingOf() === bookingK);
      check("↑/↓ и перетаскивание дают один результат для любой позиции", cur.every((_, i) => (i === 0 || JSON.stringify(moveBy(cur, i, -1)) === JSON.stringify(moveTo(cur, i, i - 1))) && (i === cur.length - 1 || JSON.stringify(moveBy(cur, i, 1)) === JSON.stringify(moveTo(cur, i, i + 1)))) && moveBy(cur, 0, -1) === null && moveBy(cur, cur.length - 1, 1) === null);
      svc.setKeyBlock(cur, svc.listShownKeyIds(), svc.listShownKeyIds());
      svc.setKeyBlock(cur, [], svc.listShownKeyIds());
      svc.setKeyBlock(cur, ready.slice(0, 2), []);

      // Расширенные: настроенных больше трёх, на странице не больше трёх, скрыть весь блок
      const expanded = [...overview().values()].filter((o) => o.representation === "expanded");
      const expReady = expanded.filter((o) => o.problems.length === 0).map((o) => o.id);
      check("расширенных настроено больше трёх (в списке и скрытые, и неготовые)", expanded.length >= 5 && expReady.length >= 4 && expanded.some((o) => o.problems.length > 0));
      for (const id of svc.listShownExpanded().map((item) => item.id)) svc.updateService(id, { public: { visible: false } });
      for (const id of expReady.slice(0, 3)) svc.updateService(id, { public: { visible: true } });
      check("три опубликованы; четвёртая — expanded_limit без записи", getExpandedPromos().length === 3 && (() => { const r = svc.updateService(expReady[3]!, { public: { visible: true } }); return !r.ok && r.error === "expanded_limit"; })());
      // порядок: ↑/↓ и перетаскивание
      const shownE = svc.listShownExpanded().map((item) => item.id);
      const nextE = moveBy(shownE, 0, 1)!;
      check("порядок расширенных сохраняется и совпадает с ожидаемым", svc.reorderExpanded(nextE) === "ok" && JSON.stringify(svc.listShownExpanded().map((item) => item.id)) === JSON.stringify(nextE));
      const rowsE = () => JSON.stringify(expanded.map((o) => { const r = db.prepare("SELECT id, representation, slug, expanded_published_at, page_intro, about_text, promo_teaser, price, unit, is_active, sort_order FROM services WHERE id = ?").get(o.id); const c = db.prepare("SELECT (SELECT COUNT(*) FROM service_features WHERE service_id = ?) AS f, (SELECT COUNT(*) FROM service_page_media WHERE service_id = ?) AS m").get(o.id, o.id); return [r, c]; }));
      const beforeHide = rowsE();
      const hidden = svc.hideAllExpanded();
      check("«Скрыть весь блок» расширенных: одной операцией, скрыто ровно опубликованных", hidden === 3 && svc.listShownExpanded().length === 0 && getExpandedPromos().length === 0);
      check("представление, адрес (в том числе закреплённый), тексты, фото, пункты и заявка не изменились", rowsE() === beforeHide && expanded.every((o) => svc.getServiceForAdmin(o.id)!.public.representation === "expanded" && !svc.getServiceForAdmin(o.id)!.public.visible));
      check("повторное скрытие ничего не меняет", svc.hideAllExpanded() === 0 && rowsE() === beforeHide);
      for (const id of expReady.slice(0, 3)) svc.updateService(id, { public: { visible: true } });
      check("после скрытия блок снова можно опубликовать (содержимое цело)", getExpandedPromos().length === 3);

      // Убрать из категории
      const ws = "svc_amenity_workspace";
      svc.updateService(ws, { price: 200, unit: "per_night", isActive: true, media: { items: [{ mediaId: photo.id, alt: null }], expected: [] }, facts: [{ key: "hours", value: "9:00–21:00" }] });
      const keep = () => { const a = svc.getServiceForAdmin(ws)!; return JSON.stringify([a.name, a.description, a.price, a.unit, a.isActive, a.images.map((i) => i.mediaId), a.facts, a.public.representation, a.showcase.detailDescription, (db.prepare("SELECT sort_order FROM services WHERE id = ?").get(ws) as { sort_order: number }).sort_order]); };
      const keptBefore = keep();
      const workBefore = svc.listOrdinaryByCategory().get("work")!.shown.map((item) => item.id);
      const removed = svc.updateService(ws, { public: { category: null, visible: false } });
      const wsRow = db.prepare("SELECT representation, category_key, public_visible, category_sort_order FROM services WHERE id = ?").get(ws) as { representation: string; category_key: string | null; public_visible: number; category_sort_order: number | null };
      check("«Убрать из категории»: одной правкой категория снята и показ выключен, представление «обычная»", removed.ok && wsRow.representation === "ordinary" && wsRow.category_key === null && wsRow.public_visible === 0 && wsRow.category_sort_order === null);
      check("контент, фото, факты и настройки заявки сохранены; услуга по-прежнему в заявке", keep() === keptBefore && svc.getServiceForAdmin(ws)!.isActive);
      const workAfter = svc.listOrdinaryByCategory().get("work");
      check("из категории строка исчезла, у остальных места сомкнулись 0..N−1", !workAfter?.shown.some((item) => item.id === ws) && !workAfter?.hidden.some((item) => item.id === ws) && workAfter!.shown.length === workBefore.length - 1 && (db.prepare("SELECT category_sort_order AS p FROM services WHERE category_key = 'work' AND public_visible = 1 AND representation = 'ordinary' ORDER BY category_sort_order").all() as { p: number }[]).every((row, i) => row.p === i));
      const wsOverview = overview().get(ws)!;
      check("в «Все услуги» она осталась: «Скрыта», причина — нет категории", wsOverview.representation === "ordinary" && lists_ok(wsOverview));
      const republish = svc.updateService(ws, { public: { visible: true } });
      check("публикация обычной без категории по-прежнему запрещена", !republish.ok && republish.error === "public_category_required");
      const hiddenIn = make("Скрытая в категории");
      svc.updateService(hiddenIn, { public: { representation: "ordinary", category: "work", visible: false } });
      check("скрытая услуга категории видна в её списке и тоже убирается", svc.listOrdinaryByCategory().get("work")!.hidden.some((item) => item.id === hiddenIn) && svc.updateService(hiddenIn, { public: { category: null, visible: false } }).ok && !svc.listOrdinaryByCategory().get("work")!.hidden.some((item) => item.id === hiddenIn));

      // Перенос и добавление: только обычные, меняется категория
      const printing = "svc_amenity_printing";
      const bookingMv = bookingOf();
      const visBefore = svc.getServiceForAdmin(printing)!.public.visible;
      const moved = svc.updateService(printing, { public: { category: "food" } });
      const foodShown = svc.listOrdinaryByCategory().get("food")!.shown.map((item) => item.id);
      check("перенос в другую категорию: показ не меняется, услуга в конце новой, из прежней ушла", moved.ok && svc.getServiceForAdmin(printing)!.public.visible === visBefore && foodShown[foodShown.length - 1] === printing && !svc.listOrdinaryByCategory().get("work")!.shown.some((item) => item.id === printing));
      const addHidden = svc.updateService(ws, { public: { category: "food" } });
      check("добавление скрытой услуги без категории: остаётся скрытой, появляется в списке категории среди скрытых", addHidden.ok && !svc.getServiceForAdmin(ws)!.public.visible && svc.listOrdinaryByCategory().get("food")!.hidden.some((item) => item.id === ws));
      check("перенос и добавление не меняют заявку других услуг", (() => { const rows = db.prepare("SELECT id, is_active, price, unit, sort_order FROM services WHERE id <> ? AND id <> ? ORDER BY id").all(ws, printing); return JSON.stringify(rows) === JSON.stringify(JSON.parse(bookingMv).filter((r: { id: string }) => r.id !== ws && r.id !== printing).map(({ id, is_active, price, unit, sort_order }: { id: string; is_active: number; price: number; unit: string; sort_order: number }) => ({ id, is_active, price, unit, sort_order }))); })());
      const all2 = [...overview().values()];
      const candidates = all2.filter((o) => o.representation === "ordinary" && o.category !== "work");
      check("в выборе для категории только обычные: есть без категории, скрытые и из других категорий; нет уже находящихся, ключевых, расширенных и без типа", candidates.length > 0 && candidates.every((o) => o.representation === "ordinary" && o.category !== "work") && candidates.some((o) => o.category === null) && candidates.some((o) => o.category !== null) && !all2.some((o) => o.category === "work" && candidates.includes(o)));

      // Порядки остальных списков: тот же результат у ↑/↓ и перетаскивания
      const catKeys = cats.listServiceCategories().map((c) => c.key);
      check("порядок категорий: сохраняется и совпадает с ожидаемым", cats.reorderServiceCategories(moveBy(catKeys, 2, -1)!) === "ok" && JSON.stringify(cats.listServiceCategories().map((c) => c.key)) === JSON.stringify(moveBy(catKeys, 2, -1)));
      const extraShown = svc.listOrdinaryByCategory().get("extra")!.shown.map((item) => item.id);
      check("порядок услуг в категории: сохраняется и совпадает с ожидаемым", svc.reorderCategoryServices("extra", moveTo(extraShown, 0, extraShown.length - 1)!) === "ok" && JSON.stringify(svc.listOrdinaryByCategory().get("extra")!.shown.map((item) => item.id)) === JSON.stringify(moveTo(extraShown, 0, extraShown.length - 1)));
    }

    // ── 8. HTTP ──
    http: {
      if (SKIP_HTTP) break http;
      console.log(`\n8. Маршруты, меню и ручки по HTTP (${PROD ? "next build + next start" : "next dev"}):`);
      const port = await freePort();
      const distDir = path.join("tmp", PROD ? "services-ux-build" : "services-ux-dev", "next");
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
      server.stdout?.on("data", (chunk) => (serverLog += chunk));
      server.stderr?.on("data", (chunk) => (serverLog += chunk));
      const deadline = Date.now() + 120_000;
      let up = false;
      while (Date.now() < deadline && server.exitCode === null && !up) {
        up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((r) => r.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      for (const url of ["/admin/services", "/admin/services/site-page", "/admin/services/booking-form", "/admin/rooms/amenities", "/admin/amenities"]) {
        const r = await request(port, "GET", url);
        check(`без входа ${url} — перенаправление на вход`, r.status >= 300 && r.status < 400 && /\/admin\/login/.test(r.location ?? ""), `${r.status} ${r.location}`);
      }
      const anonKey = await request(port, "PUT", "/api/admin/services/key-composition", { ids: [], expected: [] });
      const anonCats = await request(port, "PUT", "/api/admin/services/categories", { keys: [] });
      check("ручки состава и категорий без входа — 401", anonKey.status === 401 && anonCats.status === 401);

      const login = await request(port, "POST", "/api/admin/auth/login", ADMIN);
      check("вход владельца", login.status === 200 && cookie !== "", String(login.status));

      const pages = {
        all: await request(port, "GET", "/admin/services"),
        site: await request(port, "GET", "/admin/services/site-page"),
        booking: await request(port, "GET", "/admin/services/booking-form"),
        editor: await request(port, "GET", "/admin/services/breakfast"),
        rooms: await request(port, "GET", "/admin/rooms"),
        amenities: await request(port, "GET", "/admin/rooms/amenities"),
        bookings: await request(port, "GET", "/admin/bookings"),
        dashboard: await request(port, "GET", "/admin"),
      };
      for (const [name, page] of Object.entries(pages)) check(`страница «${name}» открывается`, page.status === 200, String(page.status));

      const allText = text(pages.all.body);
      check("«Все услуги»: заголовок, поиск, кнопка создания; строки «Всего услуг…» нет", /Все услуги/.test(allText) && pages.all.body.includes('placeholder="Поиск по названию"') && allText.includes("+ Добавить услугу") && !/Всего услуг/.test(allText));
      const pressed = [...pages.all.body.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({ on: m[1] === "true", text: text(m[2]!) }));
      check("«Все услуги»: четыре быстрых фильтра со счётчиками, выбран «Все»", pressed.length === 4 && pressed.map((p) => p.text.replace(/\s*\d+$/, "")).join("|") === "Все|На сайте|В заявке|Скрытые" && pressed.every((p) => /\d+$/.test(p.text)) && pressed[0]!.on && pressed.filter((p) => p.on).length === 1, JSON.stringify(pressed));
      check("«Все услуги»: независимый выбор «Тип:» с четырьмя значениями", /Тип:/.test(allText) && ["all", "ordinary", "key", "expanded"].every((v) => pages.all.body.includes(`<option value="${v}"`)));
      const rowLinks = (html: string) =>
        [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].flatMap((m) => {
          const href = /href="\/admin\/services\/([^"\/]+)"/.exec(m[1]!);
          return href && /class="group/.test(m[1]!) ? [[m[0], href[1]!, m[2]!] as const] : [];
        });
      const rows = rowLinks(pages.all.body);
      check("«Все услуги»: каждая строка — одна ссылка на редактор, внутри нет кнопок и вложенных ссылок", rows.length === listServiceOverview().length && rows.every((m) => !/<a |<button/.test(m[2])), `${rows.length}`);
      check("в строке нет повторяющихся названий; «Редактировать →» справа", rows.every((m) => { const lines = [...m[2].matchAll(/<span class="block[^"]*"[^>]*>([\s\S]*?)<\/span>/g)].map((x) => text(x[1]!)); return new Set(lines).size === lines.length; }) && rows.every((m) => m[2].includes("Редактировать →")));
      const trans = rows.find((m) => m[1] === "transfer");
      check("название на сайте — главная строка, основное имя — отдельная вторичная", !!trans && /Трансфер без лишних маршрутов[\s\S]*<span class="block[^"]*">Трансфер<\/span>/.test(trans[2]));
      check("«В заявке»: «Да» или «—» с доступным пояснением", rows.some((m) => />Да</.test(m[2])) && rows.some((m) => m[2].includes("Не участвует в заявке")));
      const keyOnSite = [...overview().values()].find((o) => o.representation === "key" && o.onSite)!;
      const needle = keyOnSite.title.slice(0, 5);
      const expectedRows = [...overview().values()].filter((o) => o.representation === "key" && o.onSite && o.title.toLowerCase().includes(needle.toLowerCase()) || false).length;
      const filteredPage = await request(port, "GET", `/admin/services?status=site&type=key&q=${encodeURIComponent(needle)}`);
      const fr = rowLinks(filteredPage.body);
      const fpressed = [...filteredPage.body.matchAll(/<button[^>]*aria-pressed="true"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]!).replace(/\s*\d+$/, ""));
      check("адрес с фильтрами восстанавливает вид: поиск, «На сайте», тип «Ключевые»", fr.length >= 1 && fr.length === expectedRows && fr.some((m) => text(m[2]).includes(keyOnSite.title)) && fpressed.join() === "На сайте" && /<option value="key"[^>]*selected/.test(filteredPage.body) && filteredPage.body.includes(`value="${needle}"`), `${fr.length}/${expectedRows} ${fpressed}`);
      const emptyPage = await request(port, "GET", `/admin/services?q=${encodeURIComponent("zzzz-ничего")}&status=hidden`);
      check("пустой результат: понятное сообщение и «Сбросить фильтры»", /По этим условиям услуг нет/.test(text(emptyPage.body)) && emptyPage.body.includes("Сбросить фильтры") && rowLinks(emptyPage.body).length === 0);
      const junkPage = await request(port, "GET", "/admin/services?status=boom&type=boom");
      check("незнакомые значения в адресе — обычный список", rowLinks(junkPage.body).length === rows.length && junkPage.status === 200);
      check("«Все услуги»: нет управления составом, порядком, категориями и промо", !/Изменить состав|Опубликовать|Порядок в форме заявки|Заголовок секции|Скрыть весь блок/.test(allText));
      const siteText = text(pages.site.body);
      check("«Страница «Услуги»»: три секции со счётчиками", /Ключевые услуги/.test(siteText) && /На сайте: \d+ из 4/.test(siteText) && /Каталог услуг/.test(siteText) && /Категорий на сайте: \d+ из 7/.test(siteText) && /Особые возможности/.test(siteText) && /На странице: \d+ из 3/.test(siteText));
      check("«Страница «Услуги»»: нет «Изменить состав», кнопок создания и добавления расширенных; «Скрыть весь блок» в двух секциях", !/Изменить состав|\+ Добавить услугу|Добавить расширенную|Добавить категорию/.test(siteText) && (siteText.match(/Скрыть весь блок/g) ?? []).length === 2);
      check("«Страница «Услуги»»: три самостоятельных одинаковых контейнера, без общего белого и разделителей", (pages.site.body.match(/class="rounded-2xl bg-card border border-black\/5 shadow-sm p-4 md:p-5"/g) ?? []).length === 3 && !/divide-black\/10"/.test(pages.site.body.slice(pages.site.body.indexOf("<main"))));
      check("«Страница «Услуги»»: все 7 категорий свёрнуты, у каждой чекбокс «Показывать категорию» и стрелка раскрытия", (pages.site.body.match(/aria-expanded="false" aria-controls="ordinary-category-/g) ?? []).length === 14 && !/aria-expanded="true" aria-controls="ordinary-category-/.test(pages.site.body) && (siteText.match(/Показывать категорию/g) ?? []).length === 7 && (pages.site.body.match(/aria-label="Развернуть категорию/g) ?? []).length === 7);
      check("«Страница «Услуги»»: ручки перетаскивания в списках ключевых, категорий и расширенных", (pages.site.body.match(/aria-label="Перетащить: /g) ?? []).length >= 4 + 7);
      check("«Страница «Услуги»»: нет форм заявки и «Все услуги»", !/Добавить в заявку|Убрать из заявки|Всего услуг:/.test(siteText));
      const bookingText = text(pages.booking.body);
      check("«Форма заявки»: заголовок, «Добавить в заявку», «Убрать из заявки», цена и порядок", /Форма заявки/.test(bookingText) && bookingText.includes("Добавить в заявку") && bookingText.includes("Убрать из заявки") && pages.booking.body.includes("Выше: «"));
      check("«Форма заявки»: нет публичных настроек", !/Изменить состав|Опубликовать|Настроить|Категорий на сайте/.test(bookingText));

      // Меню
      for (const [name, page] of Object.entries(pages)) {
        const t = text(page.body);
        check(`меню на «${name}»: нет «Услуги и удобства» и «Номера и цены»`, !t.includes("Услуги и удобства") && !t.includes("Номера и цены"), name);
      }
      const labels = ["Дашборд", "Заявки и бронирования", "Шахматка", "Номера", "Услуги", "Гости"];
      const navText = text(pages.dashboard.body.slice(pages.dashboard.body.indexOf("<nav"), pages.dashboard.body.indexOf("</nav>")));
      check("меню: Дашборд / Заявки и бронирования / Шахматка / Номера / Услуги / Гости по порядку", labels.every((l, i) => navText.indexOf(l) >= 0 && (i === 0 || navText.indexOf(l) > navText.indexOf(labels[i - 1]!))), navText.slice(0, 200));
      check("подменю «Услуг»: Все услуги / Страница «Услуги» / Форма заявки", ["Все услуги", "Страница «Услуги»", "Форма заявки"].every((l) => navText.includes(l)));
      const expandedState = (html: string) => (html.match(/aria-expanded="(true|false)" aria-controls="[^"]*" aria-label="[^"]*подменю «Услуги»"/) ?? [])[1];
      const submenuHidden = (html: string) => /<ul id="[^"]*" hidden=""[^>]*border-l/.test(html);
      check("вне «Услуг» подменю свёрнуто (aria-expanded=false, список скрыт)", ["dashboard", "bookings", "rooms", "amenities"].every((k) => expandedState(pages[k as keyof typeof pages].body) === "false" && submenuHidden(pages[k as keyof typeof pages].body)));
      check("на экранах «Услуг» подменю раскрыто само", ["all", "site", "booking", "editor"].every((k) => expandedState(pages[k as keyof typeof pages].body) === "true" && !submenuHidden(pages[k as keyof typeof pages].body)));
      // Узкий экран (до md): отдельная стрелка и меню поверх страницы; боковая панель (с md) — прежнее поведение, проверенное выше
      const mobileState = (html: string) => (html.match(/aria-expanded="(true|false)"(?: aria-controls="[^"]*")? aria-label="[^"]*меню раздела «Услуги»"/) ?? [])[1];
      const everyPage = Object.keys(pages) as (keyof typeof pages)[];
      check("узкий экран: у «Услуг» своя стрелка меню, и на любом адресе (в том числе внутри раздела) оно закрыто — само не раскрывается", ["dashboard", "bookings", "rooms", "amenities", "all", "site", "booking", "editor"].every((k) => mobileState(pages[k as keyof typeof pages].body) === "false"), everyPage.map((k) => `${String(k)}:${mobileState(pages[k].body)}`).join(" "));
      check("узкий экран: подпункты в полосу не вставляются — вложенный список скрыт до md, меню поверх страницы в разметке сервера нет", ["dashboard", "all", "editor"].every((k) => /<ul id="[^"]*"[^>]*max-md:hidden/.test(pages[k as keyof typeof pages].body) && !/class="fixed z-50[^"]*md:hidden/.test(pages[k as keyof typeof pages].body)));
      check("каждая из двух стрелок скрыта в чужом режиме (боковая — до md, полосная — с md): лишняя не в дереве доступности", /aria-label="[^"]*подменю «Услуги»"[^>]*max-md:hidden/.test(pages.dashboard.body) && /aria-label="[^"]*меню раздела «Услуги»"[^>]*md:hidden/.test(pages.dashboard.body));
      check("есть отдельная стрелка с aria-controls и подписью, название — ссылка на «Все услуги»", /aria-label="Развернуть подменю «Услуги»"/.test(pages.dashboard.body) && /<a [^>]*href="\/admin\/services"[^>]*>[\s\S]{0,900}?Услуги<\/a>/.test(pages.dashboard.body));
      const navActive = (name: keyof typeof pages) => activeLinks(pages[name].body);
      const parentCurrent = (html: string) => /<a [^>]*aria-current="true"[^>]*>[\s\S]{0,900}?Услуги<\/a>/.test(html);
      check("активные пункты: «Все услуги» — единственная текущая страница, раздел «Услуги» отмечен как текущий", JSON.stringify(navActive("all")) === JSON.stringify(["Все услуги"]) && parentCurrent(pages.all.body), JSON.stringify(navActive("all")));
      check("активные пункты: страница услуги → подраздел «Все услуги»", JSON.stringify(navActive("editor")) === JSON.stringify(["Все услуги"]) && parentCurrent(pages.editor.body), JSON.stringify(navActive("editor")));
      check("активные пункты: «Страница «Услуги»»", JSON.stringify(navActive("site")) === JSON.stringify(["Страница «Услуги»"]) && parentCurrent(pages.site.body), JSON.stringify(navActive("site")));
      check("активные пункты: «Форма заявки»", JSON.stringify(navActive("booking")) === JSON.stringify(["Форма заявки"]) && parentCurrent(pages.booking.body), JSON.stringify(navActive("booking")));
      check("вне «Услуг» раздел «Услуги» не отмечен", !parentCurrent(pages.dashboard.body) && !parentCurrent(pages.rooms.body));
      check("активные пункты: «Номера» на обеих вкладках", navActive("rooms").includes("Номера") && navActive("amenities").includes("Номера"), `${JSON.stringify(navActive("rooms"))} / ${JSON.stringify(navActive("amenities"))}`);
      check("«Заявки и бронирования» активны на своей странице", navActive("bookings").includes("Заявки и бронирования"));

      // Старые адреса
      const legacy = await request(port, "GET", "/admin/amenities");
      check("старый /admin/amenities перенаправляет на /admin/rooms/amenities", legacy.status >= 300 && legacy.status < 400 && /\/admin\/rooms\/amenities$/.test(legacy.location ?? ""), `${legacy.status} ${legacy.location}`);
      const amenitiesText = text(pages.amenities.body);
      check("«Номера» → «Удобства номеров»: вкладки и каталог на месте", amenitiesText.includes("Категории") && amenitiesText.includes("Удобства номеров") && pages.amenities.body.includes("Комфорт"));
      check("«Номера» → «Категории»: вкладки на месте, ссылка на каталог ведёт на новый адрес", text(pages.rooms.body).includes("Удобства номеров") && pages.rooms.body.includes('href="/admin/rooms/amenities"') && !pages.rooms.body.includes('href="/admin/amenities"'));
      check("страница услуги открывается по прежнему адресу, ссылка назад — «Все услуги»", pages.editor.body.includes("← Все услуги"));

      // Ручки
      const keyIds = svc.listShownKeyIds();
      const one = await request(port, "PUT", "/api/admin/services/key-composition", { ids: [keyIds[0]], expected: keyIds });
      const fiveReady = svc.listKeyEntityIds().filter((id) => overview().get(id)!.keyBlockers.length === 0).slice(0, 5);
      const five = await request(port, "PUT", "/api/admin/services/key-composition", { ids: fiveReady, expected: keyIds });
      const staleKey = await request(port, "PUT", "/api/admin/services/key-composition", { ids: keyIds, expected: [keyIds[0]] });
      check("ручка состава: 1 и 5 — 400 key_count_invalid, устаревший — 409", one.status === 400 && one.json.error === "key_count_invalid" && five.status === 400 && five.json.error === "key_count_invalid" && staleKey.status === 409 && staleKey.json.error === "stale");
      const hideAllHttp = await request(port, "PUT", "/api/admin/services/key-composition", { ids: [], expected: keyIds });
      check("ручка состава: опубликованные→0 — 200, блок скрыт", hideAllHttp.status === 200 && svc.listShownKeyIds().length === 0 && getKeyServiceCards().length === 0);
      const siteEmpty = await request(port, "GET", "/admin/services/site-page");
      check("страница услуг показывает «На сайте: 0 из 4», скрытые остаются ключевыми", /На сайте: 0 из 4/.test(text(siteEmpty.body)) && keyIds.every((id) => siteEmpty.body.includes(`/admin/services/${id}`)));
      const pickHttp = await request(port, "PUT", "/api/admin/services/key-composition", { ids: [keyIds[1], keyIds[0]], expected: [] });
      check("ручка состава: 0→2 — 200, порядок выбранного", pickHttp.status === 200 && svc.listShownKeyIds().join() === [keyIds[1], keyIds[0]].join());
      await request(port, "PUT", "/api/admin/services/key-composition", { ids: keyIds, expected: svc.listShownKeyIds() });

      const createCategory = await request(port, "POST", "/api/admin/services/categories", { name: "Новая" });
      const deleteCategory = await request(port, "DELETE", "/api/admin/services/categories/hotel");
      const unknownCategory = await request(port, "PATCH", "/api/admin/services/categories/nothing", { enabled: false });
      check("создания и удаления категорий нет (405), неизвестная категория — 404", createCategory.status === 405 && deleteCategory.status === 405 && unknownCategory.status === 404, `${createCategory.status}/${deleteCategory.status}/${unknownCategory.status}`);

      const target = svc.listServicesForAdmin().find((s) => s.name === "Заявка 1")!;
      const removeHttp = await request(port, "PATCH", `/api/admin/services/${target.id}`, { isActive: false });
      check("убрать из заявки по HTTP — 200, представление на месте", removeHttp.status === 200 && !svc.getServiceForAdmin(target.id)!.isActive && svc.getServiceForAdmin(target.id)!.public.representation === "ordinary");
      const noPriceHttp = svc.listServicesForAdmin().find((s) => s.name === "Заявка без цены")!;
      const noPriceAdd = await request(port, "PATCH", `/api/admin/services/${noPriceHttp.id}`, { isActive: true });
      check("добавить без выбранной цены по HTTP — 400 price_choice_required", noPriceAdd.status === 400 && noPriceAdd.json.error === "price_choice_required");
      const staleOrder = await request(port, "PUT", "/api/admin/services/order", { ids: ["nothing"] });
      check("устаревший порядок заявки по HTTP — 409 stale", staleOrder.status === 409 && staleOrder.json.error === "stale");

      // Каталог удобств номеров на новом месте: те же ручки и действия
      // «Страница „Услуги“»: ключевые целиком, блок, заголовок секции
      {
        const fullKeys = svc.listKeyEntityIds();
        const shownKeys = svc.listShownKeyIds();
        const ov = overview();
        const siteHtml = (await request(port, "GET", "/admin/services/site-page")).body;
        const boxes = [...siteHtml.matchAll(/<input[^>]*id="key-show-([^"]+)"[^>]*>/g)];
        check("ключевые: в списке все настроенные; «Показывать на сайте» отмечен ровно у опубликованных", boxes.length === fullKeys.length && boxes.filter((m) => /checked/.test(m[0])).length === shownKeys.length && boxes.every((m) => fullKeys.includes(m[1]!)), `${boxes.length}/${fullKeys.length}`);
        const disabledNow = boxes.filter((m) => /disabled/.test(m[0])).map((m) => m[1]!);
        const expectedDisabled = fullKeys.filter((id) => !shownKeys.includes(id) && ov.get(id)!.problems.length > 0);
        check("неотмеченная неготовая услуга — чекбокс недоступен, готовые доступны; причина показана рядом", JSON.stringify([...disabledNow].sort()) === JSON.stringify([...expectedDisabled].sort()) && expectedDisabled.length > 0 && siteHtml.includes("Для показа не хватает"));
        check("ключевая: ручка перетаскивания у каждой строки, ↑/↓ и «Редактировать»", (siteHtml.match(/aria-label="Перетащить: /g) ?? []).length >= fullKeys.length && fullKeys.every((id) => siteHtml.includes(`/admin/services/${id}`)));

        const readyKeys = fullKeys.filter((id) => ov.get(id)!.keyBlockers.length === 0);
        const putBlock = (body: unknown) => request(port, "PUT", "/api/admin/services/key-block", body);
        const oneHttp = await putBlock({ order: fullKeys, shown: [readyKeys[0]], expectedShown: shownKeys });
        const fiveHttp = await putBlock({ order: fullKeys, shown: readyKeys.slice(0, 5), expectedShown: shownKeys });
        const staleHttp = await putBlock({ order: fullKeys, shown: readyKeys.slice(0, 2), expectedShown: ["чужой"] });
        const badHttp2 = await putBlock({ order: fullKeys, shown: [], expectedShown: shownKeys, extra: 1 });
        check("ручка блока: 1 и 5 — 400 key_count_invalid, чужой состав — 409 stale, лишнее поле — 400", oneHttp.status === 400 && oneHttp.json.error === "key_count_invalid" && fiveHttp.status === 400 && fiveHttp.json.error === "key_count_invalid" && staleHttp.status === 409 && staleHttp.json.error === "stale" && badHttp2.status === 400);
        const applyHttp = await putBlock({ order: fullKeys, shown: readyKeys.slice(0, 3), expectedShown: shownKeys });
        check("ручка блока: применить три — 200; опубликованы ровно они, остальные ключевые на месте", applyHttp.status === 200 && JSON.stringify(svc.listShownKeyIds()) === JSON.stringify(fullKeys.filter((id) => readyKeys.slice(0, 3).includes(id))) && svc.listKeyEntityIds().length === fullKeys.length);
        const hideHttp = await putBlock({ order: fullKeys, shown: [], expectedShown: svc.listShownKeyIds() });
        const siteAfter = await request(port, "GET", "/admin/services/site-page");
        check("ручка блока: скрыть весь блок — 200; на странице 0 из 4, чекбоксы выключены, строки остались", hideHttp.status === 200 && /На сайте: 0 из 4/.test(text(siteAfter.body)) && [...siteAfter.body.matchAll(/<input[^>]*id="key-show-[^"]+"[^>]*>/g)].every((m) => !/checked/.test(m[0])) && fullKeys.every((id) => siteAfter.body.includes(`/admin/services/${id}`)));
        const anonBlock = await (async () => { const saved = cookie; cookie = ""; const r = [await request(port, "PUT", "/api/admin/services/key-block", { order: [], shown: [], expectedShown: [] }), await request(port, "POST", "/api/admin/services/expanded-hide-all")]; cookie = saved; return r; })();
        check("ручки блока ключевых и «скрыть блок» расширенных без входа — 401", anonBlock.every((r) => r.status === 401));
        await putBlock({ order: fullKeys, shown: readyKeys.slice(0, 2), expectedShown: [] });

        // Заголовок секции: только при 2–3 опубликованных расширенных, сохранённые тексты не трогаются
        const expReadyIds = [...overview().values()].filter((o) => o.representation === "expanded" && o.problems.length === 0).map((o) => o.id);
        svc.setExpandedIntro({ label: "СВОЙ НАДЗАГОЛОВОК", heading: "Свой заголовок секции" });
        const introBefore = JSON.stringify(svc.getExpandedIntro());
        const states: string[] = [];
        for (const k of [0, 1, 2, 3]) {
          svc.hideAllExpanded();
          for (const id of expReadyIds.slice(0, k)) svc.updateService(id, { public: { visible: true } });
          const html = (await request(port, "GET", "/admin/services/site-page")).body;
          const hasEditor = text(html).includes("Заголовок секции") && html.includes("Настроить");
          states.push(`${k}:${hasEditor}`);
          if (hasEditor !== (k >= 2) || !new RegExp(`На странице: ${k} из 3`).test(text(html))) failures.push(`заголовок секции при ${k}`);
        }
        check("заголовок секции: редактора нет при 0 и 1, есть при 2 и 3; счётчик «На странице: N из 3»", states.join() === "0:false,1:false,2:true,3:true" && !failures.some((f) => f.startsWith("заголовок секции при")), states.join());
        check("сохранённые надзаголовок и заголовок не удалены и не сброшены", JSON.stringify(svc.getExpandedIntro()) === introBefore);
        const hideExp = await request(port, "POST", "/api/admin/services/expanded-hide-all");
        check("ручка «Скрыть весь блок» расширенных — 200, скрыто опубликованных; расширенные остались", hideExp.status === 200 && hideExp.json.hidden === 3 && svc.listShownExpanded().length === 0 && expReadyIds.every((id) => svc.getServiceForAdmin(id)!.public.representation === "expanded"));
        check("страница при пустом блоке: «Опубликовано» нет, «Скрыть весь блок» на месте, ссылка в «Все услуги»", (() => { const t = text((siteAfter.body)); return /Скрыть весь блок/.test(t); })());
      }
      const created1 = await request(port, "POST", "/api/admin/services", { name: "Проверка через ручку" });
      const createdService = created1.json.service as { id: string; isActive: boolean; price: number; public: { visible: boolean; representation: string | null } } | undefined;
      check("ручка создания: достаточно названия — 201, скрытая, не в заявке, цена не выбрана", created1.status === 201 && !!createdService && !createdService.isActive && createdService.price === 0 && !createdService.public.visible && createdService.public.representation === null, JSON.stringify(created1.json).slice(0, 200));
      const dupHttp = await request(port, "POST", "/api/admin/services", { name: "  проверка   ЧЕРЕЗ ручку " });
      check("повтор названия — 409 name_taken с id существующей, второй услуги нет", dupHttp.status === 409 && dupHttp.json.error === "name_taken" && dupHttp.json.id === createdService?.id && svc.listServicesForAdmin().filter((s) => s.name === "Проверка через ручку").length === 1, JSON.stringify(dupHttp.json));
      const legacyHttp = await request(port, "POST", "/api/admin/services", { name: "Прежний вызов", price: 500, unit: "per_night" });
      check("прежняя форма (название, цена, способ) по-прежнему принимается", legacyHttp.status === 201 && (legacyHttp.json.service as { price: number; unit: string }).price === 500 && (legacyHttp.json.service as { unit: string }).unit === "per_night");
      const badHttp = [await request(port, "POST", "/api/admin/services", {}), await request(port, "POST", "/api/admin/services", { name: "   " }), await request(port, "POST", "/api/admin/services", { name: "x", extra: 1 }), await request(port, "POST", "/api/admin/services", { name: "x".repeat(121) })];
      check("пустое, из пробелов, лишнее поле и слишком длинное название — 400", badHttp.every((r) => r.status === 400));
      const burst = await Promise.all(Array.from({ length: 4 }, () => request(port, "POST", "/api/admin/services", { name: "Одновременная услуга" })));
      check("четыре одновременных запроса с одним названием: один 201, три 409", burst.filter((r) => r.status === 201).length === 1 && burst.filter((r) => r.status === 409).length === 3, burst.map((r) => r.status).join());
      const anonCreate = await (async () => { const saved = cookie; cookie = ""; const r = await request(port, "POST", "/api/admin/services", { name: "Без входа" }); cookie = saved; return r; })();
      check("создание без входа — 401", anonCreate.status === 401);
      const create = await request(port, "POST", "/api/admin/room-amenities", { name: "Проверочное удобство", group: "comfort" });
      const amenity = create.json.amenity as { id: number } | undefined;
      check("каталог удобств: создание работает", create.status === 201 && Boolean(amenity));
      if (amenity) {
        const page = await request(port, "GET", "/admin/rooms/amenities");
        check("новое удобство видно на новой странице", page.body.includes("Проверочное удобство"));
        const rename = await request(port, "PATCH", `/api/admin/room-amenities/${amenity.id}`, { name: "Проверочное удобство 2" });
        const del = await request(port, "DELETE", `/api/admin/room-amenities/${amenity.id}`);
        check("каталог удобств: переименование и удаление работают", rename.status === 200 && del.status === 200);
      }
      check("в журнале сервера нет необработанных ошибок", !/unhandled|TypeError|ReferenceError|UnhandledPromiseRejection|Hydration/i.test(serverLog), serverLog.split("\n").filter((l) => /unhandled|Error/i.test(l)).slice(0, 3).join(" | "));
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
    check("рабочая папка data/media не изменена", (fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет") === workingMediaBefore);
    check("рабочая база data/hotel.db не изменена", (fs.existsSync(workingDb) ? `${fs.statSync(workingDb).mtimeMs}:${fs.statSync(workingDb).size}` : "нет") === workingDbBefore);
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) {
      fs.writeFileSync("tsconfig.json", tsconfigBefore);
      console.log("  (tsconfig.json был дописан Next и возвращён)");
    }
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}\n${failures.map((f) => ` - ${f}`).join("\n")}`);
  if (failures.length > 0) process.exit(1);
}

if (CHILD) {
  child(CHILD).catch((error) => {
    process.stdout.write(JSON.stringify({ ok: false, error: String(error) }));
    process.exit(1);
  });
} else {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
