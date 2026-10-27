import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

/**
 * Расширенные услуги (C8): страница /services/<slug> и промо на странице «Услуги».
 *
 *   npm run check:expanded-services            # сервер next dev
 *   npm run check:expanded-services -- --prod  # next build + next start
 *   npm run check:expanded-services -- --skip-http
 *
 * 1. перенос прежнего тизера SPA: черновое промо и фото первого экрана услуги из карты, представление и
 *    показ не меняются, повтор ничего не пишет, правка владельца не возвращается, нет услуги — метка
 *    без записи и без падения;
 * 2. черновик хранится неполным; показ неполной — отказ `expanded_incomplete` со списком, без записи;
 *    у показанной нельзя убрать обязательное (каждое поле по отдельности), состояние не меняется;
 * 3. необязательные: галерея 0 / 3–8 (1–2 у показанной — отказ, 9 — отказ), «Полезно знать» 0 / 1–6 и
 *    заголовок, пункты 2–6 (7 — отказ);
 * 4. адрес: из заголовка, уникален (повтор → -2), переименование не меняет, смена представления
 *    сохраняет, до публикации правится, после — `slug_locked`, чужой — `slug_taken`;
 * 5. фото мест: одно и то же фото в нескольких местах — одна строка media, замена и «убрать» меняют
 *    только своё место, используемое не помечается уборкой, отвязанное — помечается; конфликт
 *    устаревшей вкладки — `expanded_conflict` без записи;
 * 6. факты первого экрана и «Полезно знать» независимы; заявка (предлагать, цена, способ, порядок,
 *    описание) не меняется от смены представления;
 * 7. не больше трёх показанных: по одной и гонкой нескольких процессов; порядок промо свой, переставляется,
 *    устаревший — `stale`, скрытая освобождает место, ставшая ключевой — тоже;
 * 8. чтение сайта: промо 0/1/2/3, порядок, заголовки и фото с запасными вариантами, общий заголовок;
 *    страница только у показанной готовой расширенной; ключевые и обычные не изменились;
 * 9. HTTP: владелец через настоящие ручки (вход, PATCH, порядок, общий заголовок) → промо на /services →
 *    страница; скрытая, обычная, неизвестная, неготовая — 404 без утечки черновика; без входа — 401.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы (scripts/requireScratchDb.ts). Писем нет. Падение — код 1.
 */

const CHILD = process.argv.find((arg) => arg.startsWith("--child-publish="));
const PROD = process.argv.includes("--prod");
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

/** Дочерний процесс гонки: ждёт общий момент старта и показывает свою услугу на сайте */
async function child(spec: string): Promise<void> {
  const [id, startAt] = spec.slice("--child-publish=".length).split("@");
  await import("./requireScratchDb");
  const svc = await import("@/lib/db/services");
  while (Date.now() < Number(startAt)) {
    // ждём общий старт, чтобы записи шли разом
  }
  const result = svc.updateService(id!, { public: { visible: true } });
  process.stdout.write(JSON.stringify(result));
  process.exit(0);
}

interface Reply {
  status: number;
  body: string;
  json: Record<string, unknown>;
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
          resolve({ status: res.statusCode ?? 0, body: text, json });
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

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-expanded-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);
  const workingMedia = path.resolve("data", "media");
  const workingMediaBefore = fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет";
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "expanded@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.expanded.invalid",
    SMTP_USER: "expanded",
    SMTP_PASS: "expanded",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const svc = await import("@/lib/db/services");
    const { getExpandedPromos, getExpandedServicePage } = await import("@/lib/expandedServices");
    const { getKeyServiceCards, getOrdinaryServiceCatalog } = await import("@/lib/showcase");
    const { handoffServiceExpanded } = await import("@/lib/db/serviceExpandedHandoff");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    const { markUnusedUploads } = await import("@/lib/db/mediaLifecycle");
    const { mediaReferenceKeys } = await import("@/lib/db/mediaReferences");
    const Database = (await import("better-sqlite3")).default;
    type Patch = Parameters<typeof svc.updateService>[1];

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
    const photos: { id: number; path: string }[] = [];
    for (let i = 0; i < 12; i++) photos.push(await upload());
    const P = (i: number) => photos[i]!;

    const keyBefore = JSON.stringify(getKeyServiceCards());
    const ordinaryBefore = JSON.stringify(getOrdinaryServiceCatalog());
    const admin = (id: string) => svc.getServiceForAdmin(id)!;
    const exp = (id: string) => admin(id).expanded;
    const slotExpected = (id: string, slot: "hero" | "about" | "promo" | "gallery") => exp(id).pageMedia[slot].map(({ mediaId, alt }) => ({ mediaId, alt }));
    const featureExpected = (id: string) => exp(id).features.map(({ title, description, fact, mediaId, alt }) => ({ title, description, fact, mediaId, alt }));
    // Фото пункта обязательно для показа: по умолчанию у пункта есть фото, «без фото» — явное null
    const feature = (n: number, mediaId: number | null = P(3).id) => ({ title: `Пункт ${n}`, description: `Описание пункта ${n}`, fact: null, mediaId, alt: null });
    /** Состояние услуги целиком: строка и все связанные строки */
    const stateOf = (id: string) =>
      JSON.stringify({
        row: db.prepare("SELECT * FROM services WHERE id = ?").get(id),
        page: db.prepare("SELECT * FROM service_page_media WHERE service_id = ? ORDER BY slot, sort_order").all(id),
        features: db.prepare("SELECT * FROM service_features WHERE service_id = ? ORDER BY sort_order").all(id),
        info: db.prepare("SELECT * FROM service_info_facts WHERE service_id = ? ORDER BY sort_order").all(id),
        facts: db.prepare("SELECT * FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id),
      });
    /** Полное содержимое для показа: тексты, фото первого экрана, два пункта */
    const fullPatch = (id: string, hero: number, extra: Partial<Patch> = {}): Patch => ({
      public: { representation: "expanded" },
      expanded: {
        intro: "Вводный текст первого экрана",
        aboutHeading: "Об услуге",
        aboutText: "Подробный рассказ об услуге",
        featuresHeading: "Что вас ждёт",
        promoTeaser: "Текст промо",
      },
      pageMedia: { hero: { items: [{ mediaId: hero, alt: null }], expected: slotExpected(id, "hero") } },
      features: { items: [feature(1), feature(2)], expected: featureExpected(id) },
      ...extra,
    });
    const make = (name: string) => svc.createService({ name, description: "", price: 0, unit: "once" }).id;

    // ── 1. Перенос прежнего тизера SPA ──
    console.log("\n1. Перенос прежнего тизера SPA (lib/db/serviceExpandedHandoff.ts):");
    const marker = db.prepare("SELECT value FROM legacy_handoff WHERE key = 'service_expanded_legacy'").get() as { value: string } | undefined;
    check("метка перехода записана при открытии базы", marker !== undefined, String(marker?.value));
    const sauna = db.prepare("SELECT * FROM services WHERE id = 'sauna'").get() as Record<string, unknown>;
    check("заголовок и текст промо — из тизера", sauna.promo_title === "SPA и wellness" && sauna.promo_teaser === "Бассейн, сауна и процедуры для восстановления после насыщенного дня.");
    const hero = db
      .prepare("SELECT m.source, m.path, l.alt FROM service_page_media l JOIN media m ON m.id = l.media_id WHERE l.service_id = 'sauna' AND l.slot = 'hero'")
      .all() as { source: string; path: string; alt: string | null }[];
    check(
      "фото тизера — фото первого экрана (демо-строка media, подпись на связи)",
      hero.length === 1 && hero[0]!.source === "static_demo" && hero[0]!.path === "/images/services/spa.png" && hero[0]!.alt === "Бассейн и шезлонги в SPA-зоне отеля",
      JSON.stringify(hero)
    );
    check(
      "представление, показ, адрес и заявка не тронуты: это черновик",
      sauna.public_visible === 0 && sauna.representation !== "expanded" && sauna.slug === null && sauna.expanded_published_at === null && sauna.is_active === 1,
      JSON.stringify({ v: sauna.public_visible, r: sauna.representation, s: sauna.slug, a: sauna.is_active })
    );
    check("неготовый черновик не виден ни промо, ни страницей", getExpandedPromos().length === 0);
    const saunaBefore = stateOf("sauna");
    handoffServiceExpanded(db);
    check("повторный запуск ничего не пишет", stateOf("sauna") === saunaBefore);
    svc.updateService("sauna", { expanded: { promoTitle: null } });
    handoffServiceExpanded(db);
    check("правка владельца после перехода не возвращается", (db.prepare("SELECT promo_title FROM services WHERE id = 'sauna'").get() as { promo_title: string | null }).promo_title === null);
    {
      const copy = path.join(workDir, "handoff-missing.db");
      await db.backup(copy);
      const other = new Database(copy);
      other.exec("DELETE FROM legacy_handoff WHERE key = 'service_expanded_legacy'; DELETE FROM service_page_media WHERE service_id = 'sauna'; DELETE FROM services WHERE id = 'sauna';");
      let threw = false;
      try {
        handoffServiceExpanded(other);
      } catch {
        threw = true;
      }
      const label = other.prepare("SELECT value FROM legacy_handoff WHERE key = 'service_expanded_legacy'").get() as { value: string } | undefined;
      check("нет услуги из карты — метка с причиной, без записи и без падения", !threw && label !== undefined && label.value.includes("skipped") && (other.prepare("SELECT COUNT(*) AS n FROM service_page_media").get() as { n: number }).n === 0, label?.value);
      other.close();
    }

    // ── 2. Черновик и готовность ──
    console.log("\n2. Черновик и готовность:");
    const a = make("Конференц-зал");
    const coreBefore = db.prepare("SELECT is_active, price, unit, description, sort_order, name FROM services WHERE id = ?").get(a);
    const draft = svc.updateService(a, { public: { representation: "expanded" }, expanded: { intro: "Только вводный текст" } });
    check("неполный черновик (скрыт) сохраняется", draft.ok, JSON.stringify(draft));
    check("адрес назначен из названия при выборе «Расширенной»", exp(a).slug === "konferents-zal", String(exp(a).slug));
    const draftState = stateOf(a);
    const incomplete = svc.updateService(a, { public: { visible: true } });
    check(
      "показ неполной — отказ expanded_incomplete со списком недостающего",
      !incomplete.ok &&
        incomplete.error === "expanded_incomplete" &&
        ["hero_image_required", "about_heading_required", "about_text_required", "features_heading_required", "features_count", "promo_teaser_required"].every((p) =>
          (incomplete as { problems: string[] }).problems.includes(p)
        ),
      JSON.stringify(incomplete)
    );
    check("отказ ничего не записал", stateOf(a) === draftState);
    const filled = svc.updateService(a, fullPatch(a, P(0).id));
    const published = filled.ok && svc.updateService(a, { public: { visible: true } });
    check("заполненная показывается", filled.ok && published !== false && published.ok, JSON.stringify(published));
    check("первая публикация закрепила адрес, место в промо — 0", exp(a).slugLocked && (db.prepare("SELECT expanded_sort_order FROM services WHERE id = ?").get(a) as { expanded_sort_order: number }).expanded_sort_order === 0);
    check("представление не тронуло заявку (предлагать, цена, способ, описание, порядок)", JSON.stringify(db.prepare("SELECT is_active, price, unit, description, sort_order, name FROM services WHERE id = ?").get(a)) === JSON.stringify(coreBefore));
    const shownState = stateOf(a);
    const removals: [string, Patch][] = [
      ["фото первого экрана", { pageMedia: { hero: { items: [], expected: slotExpected(a, "hero") } } }],
      ["вводный текст", { expanded: { intro: null } }],
      ["заголовок «Об услуге»", { expanded: { aboutHeading: null } }],
      ["описание «Об услуге»", { expanded: { aboutText: null } }],
      ["заголовок пунктов", { expanded: { featuresHeading: null } }],
      ["пункты до одного", { features: { items: [feature(1)], expected: featureExpected(a) } }],
      ["описание пункта", { features: { items: [feature(1), { ...feature(2), description: null }], expected: featureExpected(a) } }],
      ["текст промо", { expanded: { promoTeaser: null } }],
      ["галерея из двух", { pageMedia: { gallery: { items: [{ mediaId: P(1).id, alt: null }, { mediaId: P(2).id, alt: null }], expected: [] } } }],
      ["факт «Полезно знать» без заголовка", { infoFacts: [{ key: "hours", value: "10:00–22:00" }] }],
    ];
    for (const [what, patch] of removals) {
      const result = svc.updateService(a, patch);
      check(`у показанной нельзя убрать: ${what} — отказ без записи`, !result.ok && result.error === "expanded_incomplete" && stateOf(a) === shownState, JSON.stringify(result));
    }
    // ── Короткое описание карточки: общий лимит 120 с ключевой ──
    const promoTextOf = () => (db.prepare("SELECT promo_teaser FROM services WHERE id = ?").get(a) as { promo_teaser: string | null }).promo_teaser;
    const wasPromoText = promoTextOf();
    const over = svc.updateService(a, { expanded: { promoTeaser: "а".repeat(121) } });
    check("текст промо 121 символ — отказ, прежний текст на месте", !over.ok && over.error === "promo_teaser_too_long" && promoTextOf() === wasPromoText, JSON.stringify(over));
    const edge = svc.updateService(a, { expanded: { promoTeaser: "а".repeat(120) } });
    check("текст промо ровно 120 символов — можно, на сайте целиком", edge.ok && getExpandedPromos().find((p) => p.slug === exp(a).slug)?.teaser.length === 120, JSON.stringify(edge));
    // Прежний длинный текст (хранение до 400): уже показанная остаётся и правится по другим полям, скрытая впервые не публикуется
    db.prepare("UPDATE services SET promo_teaser = ? WHERE id = ?").run("б".repeat(300), a);
    check("прежний длинный текст промо показывается целиком, без обрезки", getExpandedPromos().find((p) => p.slug === exp(a).slug)?.teaser.length === 300);
    const otherField = svc.updateService(a, { expanded: { promoTitle: "Заголовок промо" } });
    check("правка другого поля показанной расширенной с прежним длинным текстом проходит", otherField.ok, JSON.stringify(otherField));
    svc.updateService(a, { public: { visible: false } });
    const republish = svc.updateService(a, { public: { visible: true } });
    check("скрытую с прежним длинным текстом показать нельзя, пока текст не сократят", !republish.ok && republish.error === "promo_teaser_too_long", JSON.stringify(republish));
    svc.updateService(a, { expanded: { promoTeaser: "Короткий текст промо." } });
    check("сократили — показ возвращается", svc.updateService(a, { public: { visible: true } }).ok);
    // Теги карточки — первые три факта услуги из её же набора
    svc.updateService(a, { facts: [{ key: "hours", value: "10:00–22:00" }, { key: "location", value: "2 этаж" }, { key: "capacity", value: "До 20 гостей" }, { key: "age", value: "С 12 лет" }] });
    const cardFacts = getExpandedPromos().find((p) => p.slug === exp(a).slug)?.facts.map((f) => f.key).join();
    check("на карточке расширенной — первые три факта услуги (на странице — все)", cardFacts === "hours,location,capacity" && getExpandedServicePage(exp(a).slug!)?.facts.length === 4, cardFacts);
    svc.updateService(a, { facts: [] });
    check("фактов нет — на карточке их нет, ничего не выдумывается", getExpandedPromos().find((p) => p.slug === exp(a).slug)?.facts.length === 0);

    const hide = svc.updateService(a, { public: { visible: false }, expanded: { intro: null } });
    check("скрыть и одновременно убрать обязательное можно (черновик)", hide.ok && exp(a).texts.intro === null && getExpandedServicePage("konferents-zal") === null);
    svc.updateService(a, { public: { visible: true }, expanded: { intro: "Вводный текст первого экрана" } });

    // ── 2б. Фото пункта обязательно для показа ──
    console.log("\n2б. Фото пункта обязательно для показа:");
    const beforeNoImage = stateOf(a);
    const noImage = svc.updateService(a, { features: { items: [feature(1), feature(2, null)], expected: featureExpected(a) } });
    check(
      "у показанной нельзя оставить пункт без фото — отказ с номером пункта, без записи",
      !noImage.ok && noImage.error === "expanded_incomplete" && noImage.problems.includes("feature_image_required") && JSON.stringify(noImage.missingImage) === "[2]" && stateOf(a) === beforeNoImage,
      JSON.stringify(noImage)
    );
    const noImageWithText = svc.updateService(a, { expanded: { intro: "Другой вводный текст" }, features: { items: [feature(1, null), feature(2, null)], expected: featureExpected(a) } });
    check("отказ атомарен: остальные поля той же правки не записаны", !noImageWithText.ok && noImageWithText.error === "expanded_incomplete" && JSON.stringify(noImageWithText.missingImage) === "[1,2]" && stateOf(a) === beforeNoImage);
    const draft2 = make("Черновик без фото пункта");
    svc.updateService(draft2, fullPatch(draft2, P(0).id));
    const draftNoImage = svc.updateService(draft2, { features: { items: [feature(1), feature(2, null)], expected: featureExpected(draft2) } });
    check("скрытый черновик с пунктом без фото сохраняется", draftNoImage.ok && exp(draft2).features[1]?.mediaId === null && exp(draft2).features[1]?.title === "Пункт 2");
    const showDraft2 = svc.updateService(draft2, { public: { visible: true } });
    check("показать черновик с пунктом без фото нельзя — отказ с номером пункта", !showDraft2.ok && showDraft2.error === "expanded_incomplete" && JSON.stringify(showDraft2.missingImage) === "[2]");
    check("после отказа он не показан: ни страницы, ни промо", getExpandedServicePage(exp(draft2).slug!) === null && !getExpandedPromos().some((p) => p.slug === exp(draft2).slug));
    const fixed2 = svc.updateService(draft2, { features: { items: [feature(1), feature(2)], expected: featureExpected(draft2) }, public: { visible: true } });
    const page2 = getExpandedServicePage(exp(draft2).slug!);
    check(
      "с фото у каждого пункта услуга публикуется; страница и промо согласованы",
      fixed2.ok && page2 !== null && page2.features.items.every((f) => f.image.src.length > 0) && getExpandedPromos().some((p) => p.slug === exp(draft2).slug),
      JSON.stringify(fixed2)
    );
    svc.updateService(draft2, { public: { visible: false } });
    // Прежние данные: показанная услуга, у пункта которой фото нет (так выглядят пункты, созданные до этого правила)
    db.prepare("UPDATE service_features SET media_id = NULL WHERE service_id = ? AND sort_order = 1").run(a);
    const legacyRows = JSON.stringify(db.prepare("SELECT title, description, fact, alt FROM service_features WHERE service_id = ? ORDER BY sort_order").all(a));
    check(
      "прежний пункт без фото: страница и промо пропали с сайта, данные на месте",
      getExpandedServicePage(exp(a).slug!) === null && !getExpandedPromos().some((p) => p.slug === exp(a).slug) && exp(a).features.length === 2 && exp(a).features[1]?.title === "Пункт 2"
    );
    const coreEdit = svc.updateService(a, { description: "Правка ядра заявки" });
    check("правка ядра заявки (не страницы) такой услуги проходит и пункты не трогает", coreEdit.ok && JSON.stringify(db.prepare("SELECT title, description, fact, alt FROM service_features WHERE service_id = ? ORDER BY sort_order").all(a)) === legacyRows, JSON.stringify(coreEdit));
    const pageEdit = svc.updateService(a, { expanded: { intro: "Новый вводный текст" } });
    check("правка страницы такой услуги — отказ с номером пункта, пока фото нет", !pageEdit.ok && pageEdit.error === "expanded_incomplete" && JSON.stringify(pageEdit.missingImage) === "[2]");
    const hideLegacy = svc.updateService(a, { public: { visible: false } });
    const reshowLegacy = svc.updateService(a, { public: { visible: true } });
    check("её можно скрыть; показать снова без фото нельзя", hideLegacy.ok && !reshowLegacy.ok && reshowLegacy.error === "expanded_incomplete");
    const repair = svc.updateService(a, { features: { items: [feature(1), feature(2)], expected: featureExpected(a) }, public: { visible: true } });
    check("добавили фото и показали — страница и промо вернулись", repair.ok && getExpandedServicePage(exp(a).slug!) !== null && getExpandedPromos().some((p) => p.slug === exp(a).slug), JSON.stringify(repair));

    // ── 3. Необязательные разделы и границы ──
    console.log("\n3. Необязательные разделы и границы:");
    const gallery3 = svc.updateService(a, { pageMedia: { gallery: { items: [P(1), P(2), P(3)].map((p) => ({ mediaId: p.id, alt: null })), expected: [] } } });
    check("галерея из трёх принимается", gallery3.ok && getExpandedServicePage("konferents-zal")?.gallery.length === 3, JSON.stringify(gallery3));
    const gallery9 = svc.updateService(a, { pageMedia: { gallery: { items: photos.slice(0, 9).map((p) => ({ mediaId: p.id, alt: null })), expected: slotExpected(a, "gallery") } } });
    check("галерея из девяти — отказ media_too_many", !gallery9.ok && gallery9.error === "media_too_many", JSON.stringify(gallery9));
    const gallery8 = svc.updateService(a, { pageMedia: { gallery: { items: photos.slice(1, 9).map((p) => ({ mediaId: p.id, alt: null })), expected: slotExpected(a, "gallery") } } });
    check("галерея из восьми принимается, порядок — владельца", gallery8.ok && getExpandedServicePage("konferents-zal")?.gallery.map((g) => g.src).join() === photos.slice(1, 9).map((p) => p.path).join());
    const gallery0 = svc.updateService(a, { pageMedia: { gallery: { items: [], expected: slotExpected(a, "gallery") } } });
    check("галерею можно убрать целиком — раздела нет", gallery0.ok && getExpandedServicePage("konferents-zal")?.gallery.length === 0);
    const info = svc.updateService(a, { expanded: { infoHeading: "Полезно знать" }, infoFacts: [{ key: "hours", value: "10:00–22:00" }, { key: "capacity", value: "до 40 гостей" }] });
    check("«Полезно знать» с заголовком и фактами принимается", info.ok && getExpandedServicePage("konferents-zal")?.info?.facts.length === 2);
    const info7 = svc.updateService(a, {
      infoFacts: (["hours", "booking", "capacity", "location", "duration", "age", "bring"] as const).map((key) => ({ key, value: "x" })),
    });
    check("«Полезно знать» из семи — отказ", !info7.ok && info7.error === "info_facts_invalid", JSON.stringify(info7));
    const infoOff = svc.updateService(a, { infoFacts: [] });
    check("без фактов «Полезно знать» раздела нет (заголовок хранится)", infoOff.ok && getExpandedServicePage("konferents-zal")?.info === undefined && exp(a).texts.infoHeading === "Полезно знать");
    const features7 = svc.updateService(a, { features: { items: [1, 2, 3, 4, 5, 6, 7].map((n) => feature(n)), expected: featureExpected(a) } });
    check("семь пунктов — отказ features_too_many", !features7.ok && features7.error === "features_too_many");
    const features6 = svc.updateService(a, { features: { items: [1, 2, 3, 4, 5, 6].map((n) => feature(n, n === 3 ? P(4).id : P(3).id)), expected: featureExpected(a) } });
    const page6 = getExpandedServicePage("konferents-zal");
    check("шесть пунктов принимаются, у каждого своё фото", features6.ok && page6?.features.items.length === 6 && page6.features.items[2]?.image.src === P(4).path && page6.features.items[0]?.image.src === P(3).path);
    check("без фото «Об услуге» — раздел без фото", page6?.about.image === undefined);
    check("кнопка по умолчанию — нет", page6?.cta === "none");
    svc.updateService(a, { expanded: { cta: "contact" } });
    check("кнопка «Связаться с отелем» включается", getExpandedServicePage("konferents-zal")?.cta === "contact");

    // ── 4. Адрес ──
    console.log("\n4. Адрес страницы:");
    const b = make("Конференц-зал");
    svc.updateService(b, { public: { representation: "expanded" } });
    check("одинаковое название — адрес с суффиксом", exp(b).slug === "konferents-zal-2", String(exp(b).slug));
    const own = svc.updateService(b, { expanded: { slug: "zal-dlya-vstrech" } });
    check("до публикации адрес правится", own.ok && exp(b).slug === "zal-dlya-vstrech");
    const taken = svc.updateService(b, { expanded: { slug: "konferents-zal" } });
    check("чужой адрес — slug_taken", !taken.ok && taken.error === "slug_taken");
    svc.updateService(a, { name: "Большой зал", showcase: { displayName: "Зал для мероприятий" } });
    check("переименование не меняет адрес", exp(a).slug === "konferents-zal" && getExpandedServicePage("konferents-zal")?.title === "Зал для мероприятий");
    const locked = svc.updateService(a, { expanded: { slug: "drugoy" } });
    check("после публикации адрес закреплён — slug_locked", !locked.ok && locked.error === "slug_locked");
    const toOrdinary = svc.updateService(a, { public: { representation: "ordinary", category: "work" } });
    check("расширенная → обычная: страницы нет, адрес сохранён", toOrdinary.ok && getExpandedServicePage("konferents-zal") === null && exp(a).slug === "konferents-zal");
    const back = svc.updateService(a, { public: { representation: "expanded" } });
    check("обратно в расширенную — тот же адрес и страница", back.ok && getExpandedServicePage("konferents-zal") !== null && exp(a).slug === "konferents-zal");
    const c0 = make("Без латиницы ёъ");
    svc.updateService(c0, { public: { representation: "expanded" } });
    check("адрес из кириллицы — транслитерация", exp(c0).slug === "bez-latinitsy-e", String(exp(c0).slug));

    // ── 5. Фото мест ──
    console.log("\n5. Фото мест страницы (C7):");
    const shared = P(10).id;
    svc.updateService(a, {
      pageMedia: {
        hero: { items: [{ mediaId: shared, alt: "Подпись первого экрана" }], expected: slotExpected(a, "hero") },
        gallery: { items: [shared, P(1).id, P(2).id].map((mediaId) => ({ mediaId, alt: mediaId === shared ? "Подпись в галерее" : null })), expected: slotExpected(a, "gallery") },
      },
      media: { items: [{ mediaId: shared, alt: null }], expected: admin(a).images.map(({ mediaId, alt }) => ({ mediaId, alt })) },
    });
    check("одно фото в первом экране, галерее и фото услуги — одна строка media", (db.prepare("SELECT COUNT(*) AS n FROM media WHERE id = ?").get(shared) as { n: number }).n === 1 && mediaReferenceKeys(db, shared).join() === "service,service_page");
    const page = getExpandedServicePage("konferents-zal")!;
    check("подпись — у места показа", page.heroImage.alt === "Подпись первого экрана" && page.gallery[0]?.alt === "Подпись в галерее" && page.gallery[1]?.alt === "Зал для мероприятий — фото 2");
    const replaced = svc.updateService(a, { pageMedia: { hero: { items: [{ mediaId: P(11).id, alt: null }], expected: slotExpected(a, "hero") } } });
    check("замена первого экрана не трогает галерею с тем же файлом", replaced.ok && exp(a).pageMedia.gallery[0]?.mediaId === shared && exp(a).pageMedia.gallery[0]?.alt === "Подпись в галерее");
    const staleHero = svc.updateService(a, { pageMedia: { hero: { items: [{ mediaId: P(0).id, alt: null }], expected: [{ mediaId: shared, alt: "Подпись первого экрана" }] } } });
    check("устаревшая вкладка — expanded_conflict с актуальным, без записи", !staleHero.ok && staleHero.error === "expanded_conflict" && exp(a).pageMedia.hero[0]?.mediaId === P(11).id);
    const staleFeatures = svc.updateService(a, { features: { items: [feature(1), feature(2)], expected: [feature(9)] } });
    check("устаревшие пункты — expanded_conflict", !staleFeatures.ok && staleFeatures.error === "expanded_conflict");
    markUnusedUploads(db);
    const orphaned = (id: number) => (db.prepare("SELECT orphaned_at FROM media WHERE id = ?").get(id) as { orphaned_at: string | null }).orphaned_at !== null;
    check("используемые на странице и в пункте фото уборка не помечает", !orphaned(shared) && !orphaned(P(11).id) && !orphaned(P(4).id));
    svc.updateService(a, {
      pageMedia: { gallery: { items: [P(1).id, P(2).id, P(3).id].map((mediaId) => ({ mediaId, alt: null })), expected: slotExpected(a, "gallery") } },
      media: { items: [], expected: admin(a).images.map(({ mediaId, alt }) => ({ mediaId, alt })) },
    });
    markUnusedUploads(db);
    check("«убрать» снимает связь; отвязанное отовсюду фото помечается уборкой, файл не удалён сразу", orphaned(shared) && fs.existsSync(path.join(MEDIA, path.basename(P(10).path))));

    // ── 6. Факты ──
    console.log("\n6. Факты первого экрана и «Полезно знать»:");
    svc.updateService(a, { facts: [{ key: "capacity", value: "до 40 гостей" }], expanded: { infoHeading: "Полезно знать" }, infoFacts: [{ key: "bring", value: "Ноутбук" }] });
    const heroFacts = JSON.stringify(admin(a).facts);
    svc.updateService(a, { infoFacts: [{ key: "bring", value: "Ноутбук и зарядку" }, { key: "hours", value: "9:00–21:00" }] });
    check("правка «Полезно знать» не меняет факты первого экрана", JSON.stringify(admin(a).facts) === heroFacts);
    const infoNow = JSON.stringify(exp(a).infoFacts);
    svc.updateService(a, { facts: [{ key: "location", value: "2 этаж" }] });
    check("правка фактов первого экрана не меняет «Полезно знать»", JSON.stringify(exp(a).infoFacts) === infoNow);
    const pageFacts = getExpandedServicePage("konferents-zal")!;
    check("на странице — два независимых набора", pageFacts.facts.map((f) => f.key).join() === "location" && pageFacts.info?.facts.map((f) => f.key).join() === "bring,hours");

    // ── 7. Не больше трёх, порядок промо ──
    console.log("\n7. Не больше трёх показанных, порядок промо:");
    const d = make("SPA-комплекс");
    svc.updateService(d, fullPatch(d, P(5).id));
    svc.updateService(d, { public: { visible: true } });
    const e = make("Ресторан");
    svc.updateService(e, fullPatch(e, P(6).id));
    svc.updateService(e, { public: { visible: true } });
    check("показано три", svc.publishedCounts().expanded === 3);
    const f = make("Фитнес");
    svc.updateService(f, fullPatch(f, P(7).id));
    const fourth = svc.updateService(f, { public: { visible: true } });
    check("четвёртая — отказ expanded_limit", !fourth.ok && fourth.error === "expanded_limit");
    const order = () => svc.listShownExpanded().map((r) => r.id).join();
    check("порядок промо — по показу", order() === [a, d, e].join(), order());
    check("перестановка порядка", svc.reorderExpanded([e, a, d]) === "ok" && order() === [e, a, d].join() && getExpandedPromos().map((p) => p.slug).join() === [exp(e).slug, exp(a).slug, exp(d).slug].join());
    check("устаревший состав — stale без записи", svc.reorderExpanded([a, d]) === "stale" && order() === [e, a, d].join());
    svc.updateService(a, { public: { visible: false } });
    check("скрытая освобождает место, оставшиеся смыкаются", order() === [e, d].join() && JSON.stringify(db.prepare(`SELECT expanded_sort_order AS o FROM services WHERE id IN ('${e}','${d}') ORDER BY o`).all()) === '[{"o":0},{"o":1}]');
    // Ставшая ключевой через состав «Ключевых услуг» тоже освобождает место
    const keyIds = svc.listShownKeyIds();
    svc.updateService(d, { showcase: { detailDescription: "Короткий текст карточки" }, media: { items: [{ mediaId: P(5).id, alt: null }], expected: [] } });
    const toKey = svc.setKeyComposition([...keyIds.slice(0, 3), d], keyIds);
    check("расширенная, выбранная в «Ключевые услуги», уходит из промо", toKey.ok && order() === e && (db.prepare("SELECT expanded_sort_order FROM services WHERE id = ?").get(d) as { expanded_sort_order: number | null }).expanded_sort_order === null, JSON.stringify(toKey));
    svc.setKeyComposition(keyIds, svc.listShownKeyIds());
    svc.updateService(d, { public: { representation: "expanded", visible: true } });
    check("заявка заполненных не тронута сменой представлений", (db.prepare("SELECT COUNT(*) AS n FROM services WHERE id IN (?, ?, ?) AND is_active = 0 AND price = 0").get(d, e, f) as { n: number }).n === 3);

    // Гонка: два показано, четыре процесса разом показывают по одной — пройти должна ровно одна
    console.log("\n   Гонка нескольких процессов:");
    const racers = [make("Гонка 1"), make("Гонка 2"), make("Гонка 3"), make("Гонка 4")];
    for (const [i, id] of racers.entries()) svc.updateService(id, fullPatch(id, photos[i]!.id));
    check("перед гонкой показано две", svc.publishedCounts().expanded === 2, String(svc.publishedCounts().expanded));
    const startAt = Date.now() + 4000;
    const results = await Promise.all(
      racers.map(
        (id) =>
          new Promise<string>((resolve) => {
            const proc = spawn(TSX, [path.join("scripts", "expanded-services-check.ts"), `--child-publish=${id}@${startAt}`], { env });
            let out = "";
            proc.stdout.on("data", (chunk) => (out += chunk));
            proc.on("close", () => resolve(out));
          })
      )
    );
    const parsed = results.map((out) => {
      try {
        return JSON.parse(out) as { ok: boolean; error?: string };
      } catch {
        return { ok: false, error: `вывод: ${out.slice(0, 200)}` };
      }
    });
    check(
      "из четырёх одновременных показов прошёл один, остальные — expanded_limit",
      parsed.filter((r) => r.ok).length === 1 && parsed.filter((r) => r.error === "expanded_limit").length === 3,
      JSON.stringify(parsed)
    );
    check("показано ровно три, места 0..2 без повторов", svc.publishedCounts().expanded === 3 && JSON.stringify(svc.listShownExpanded().map((_, i) => i)) === JSON.stringify((db.prepare("SELECT expanded_sort_order AS o FROM services WHERE public_visible = 1 AND representation = 'expanded' ORDER BY o").all() as { o: number }[]).map((r) => r.o)));
    for (const id of racers) svc.updateService(id, { public: { visible: false } });

    // ── 8. Чтение сайта ──
    console.log("\n8. Промо и страница на сайте:");
    const shown = () => svc.listShownExpanded().map((r) => r.id);
    for (const id of shown()) svc.updateService(id, { public: { visible: false } });
    check("0 показанных — промо нет", getExpandedPromos().length === 0);
    svc.updateService(d, { public: { visible: true } });
    const one = getExpandedPromos();
    check("1 показанная — одно промо", one.length === 1 && one[0]!.href === `/services/${exp(d).slug}`);
    check("заголовок промо без своего — заголовок на сайте или название; фото — первого экрана", one[0]!.title === "SPA-комплекс" && one[0]!.image.src === P(5).path);
    svc.updateService(d, { expanded: { promoTitle: "Особый SPA", promoLabel: "WELLNESS" }, pageMedia: { promo: { items: [{ mediaId: P(8).id, alt: null }], expected: [] } } });
    const own2 = getExpandedPromos()[0]!;
    check("свой заголовок, надзаголовок и фото промо", own2.title === "Особый SPA" && own2.label === "WELLNESS" && own2.image.src === P(8).path && own2.image.alt === "Особый SPA");
    check("текст промо — свой, не вводный текст страницы", own2.teaser === "Текст промо" && getExpandedServicePage(exp(d).slug!)?.intro === "Вводный текст первого экрана");
    svc.updateService(e, { public: { visible: true } });
    svc.updateService(a, { public: { visible: true } });
    check("3 показанные — три промо по порядку", getExpandedPromos().map((p) => p.slug).join() === [exp(d).slug, exp(e).slug, exp(a).slug].join());
    check("общий заголовок по умолчанию", JSON.stringify(svc.getExpandedIntro()) === JSON.stringify({ label: "БОЛЬШЕ, ЧЕМ УСЛУГА", heading: "Особые возможности отеля" }));
    svc.setExpandedIntro({ label: null, heading: "Больше возможностей" });
    check("общий заголовок меняется в одном месте, надзаголовок можно убрать", JSON.stringify(svc.getExpandedIntro()) === JSON.stringify({ label: null, heading: "Больше возможностей" }));
    // Испорченная вручную база: показанная, но без фото первого экрана — ни промо, ни страницы
    db.prepare("DELETE FROM service_page_media WHERE service_id = ? AND slot = 'hero'").run(e);
    check("неготовая (база испорчена вручную) — нет ни промо, ни страницы", !getExpandedPromos().some((p) => p.slug === exp(e).slug) && getExpandedServicePage(exp(e).slug!) === null);
    svc.updateService(e, { public: { visible: false } });
    svc.updateService(e, { pageMedia: { hero: { items: [{ mediaId: P(6).id, alt: null }], expected: [] } } });
    svc.updateService(e, { public: { visible: true } });
    const publicJson = JSON.stringify([getExpandedPromos(), getExpandedServicePage(exp(a).slug!)]);
    check("в данных сайта нет идентификаторов фото, размеров и состояния", !/mediaId|orphaned|trashed|bytes|width|expanded_published_at|sort_order/.test(publicJson));
    check("ключевые и обычные услуги не изменились", JSON.stringify(getKeyServiceCards()) === keyBefore && JSON.stringify(getOrdinaryServiceCatalog()) === ordinaryBefore);

    // ── 9. HTTP ──
    http: {
      if (SKIP_HTTP) break http;
      console.log(`\n9. Владелец → публикация → промо → страница по HTTP (${PROD ? "next build + next start" : "next dev"}):`);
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
      server.stdout?.on("data", (chunk) => (serverLog += chunk));
      server.stderr?.on("data", (chunk) => (serverLog += chunk));
      const deadline = Date.now() + 120_000;
      let up = false;
      while (Date.now() < deadline && server.exitCode === null && !up) {
        up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((r) => r.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      // Начало: показана одна расширенная — d; черновик со своим маркером скрыт
      for (const id of shown()) if (id !== d) svc.updateService(id, { public: { visible: false } });
      const SECRET = "ЧЕРНОВИК-НЕ-ДЛЯ-ГОСТЯ";
      const g = make("Банкетный зал");
      svc.updateService(g, { public: { representation: "expanded" }, expanded: { intro: SECRET, promoTeaser: SECRET } });
      const anon = await request(port, "PATCH", `/api/admin/services/${g}`, { expanded: { intro: "x" } });
      check("ручка услуги без входа — 401", anon.status === 401);
      const anonOrder = await request(port, "PUT", "/api/admin/services/expanded-order", { ids: [] });
      const anonIntro = await request(port, "PUT", "/api/admin/services/expanded-intro", { label: null, heading: "x" });
      check("ручки порядка и общего заголовка без входа — 401", anonOrder.status === 401 && anonIntro.status === 401);
      const services1 = await request(port, "GET", "/services");
      check("одна расширенная: карточка — настоящая ссылка на страницу, без общего заголовка", services1.status === 200 && services1.body.includes(`href="/services/${exp(d).slug}"`) && !services1.body.includes("Больше возможностей"));
      check(
        "расширенные идут первыми: до «Ключевых услуг», затем «Ещё для вашего комфорта», затем «Не нашли нужную услугу?»",
        services1.body.indexOf("Особый SPA") < services1.body.indexOf("services-featured-heading") &&
          services1.body.indexOf("services-featured-heading") < services1.body.indexOf("services-catalog-heading") &&
          services1.body.indexOf("services-catalog-heading") < services1.body.indexOf("Не нашли нужную услугу?")
      );
      check("прежнего фиксированного тизера SPA нет", !services1.body.includes("Подробнее о SPA") && !services1.body.includes("/info/spa"));
      check("черновик не виден на /services", !services1.body.includes(SECRET));
      const draftPage = await request(port, "GET", `/services/${exp(g).slug}`);
      check("страница черновика — 404 без его текста", draftPage.status === 404 && !draftPage.body.includes(SECRET));
      svc.updateService(c0, { public: { representation: "ordinary", category: "work", visible: true } });
      for (const [what, url] of [
        ["неизвестный адрес", "/services/net-takoy-uslugi"],
        ["скрытая готовая", `/services/${exp(a).slug}`],
        ["стала обычной (адрес хранится)", `/services/${exp(c0).slug}`],
      ] as const) {
        const r = await request(port, "GET", url);
        check(`${what} — 404`, r.status === 404, String(r.status));
      }
      check("бывший адрес заглушки SPA — 404", (await request(port, "GET", "/info/spa")).status === 404);

      const login = await request(port, "POST", "/api/admin/auth/login", ADMIN);
      check("вход владельца", login.status === 200 && cookie !== "", String(login.status));
      const ownerPatch = {
        public: { visible: true },
        expanded: {
          label: "ДЛЯ ПРАЗДНИКОВ",
          title: "Банкеты и праздники",
          intro: "Зал на 60 гостей с собственной кухней.",
          aboutHeading: "О зале",
          aboutText: "Светлый зал с панорамными окнами.\n\nКухня ресторана отеля.",
          featuresHeading: "Что входит",
          infoHeading: "Полезно знать",
          cta: "contact",
          promoTeaser: "Праздник под ключ в центре города.",
        },
        pageMedia: {
          hero: { items: [{ mediaId: P(9).id, alt: "Банкетный зал" }], expected: [] },
          about: { items: [{ mediaId: P(3).id, alt: null }], expected: [] },
          gallery: { items: [P(0), P(1), P(2)].map((p) => ({ mediaId: p.id, alt: null })), expected: [] },
        },
        features: { items: [{ ...feature(1), fact: "до 60 гостей" }, feature(2, P(4).id)], expected: [] },
        infoFacts: [{ key: "hours", value: "12:00–23:00" }],
        facts: [{ key: "capacity", value: "до 60 гостей" }],
      };
      const invalid = await request(port, "PATCH", `/api/admin/services/${g}`, { ...ownerPatch, pageMedia: { cover: { items: [], expected: [] } } });
      check("неизвестное место фото — 400 invalid_input", invalid.status === 400 && invalid.json.error === "invalid_input");
      const incompleteHttp = await request(port, "PATCH", `/api/admin/services/${g}`, { public: { visible: true } });
      check("показ неполной по HTTP — 400 expanded_incomplete со списком", incompleteHttp.status === 400 && incompleteHttp.json.error === "expanded_incomplete" && Array.isArray(incompleteHttp.json.problems));
      const ownerSave = await request(port, "PATCH", `/api/admin/services/${g}`, ownerPatch);
      check("владелец заполнил и показал — 200", ownerSave.status === 200, JSON.stringify(ownerSave.json).slice(0, 300));
      const noPhotoHttp = await request(port, "PATCH", `/api/admin/services/${g}`, { features: { items: [feature(1), feature(2, null)], expected: featureExpected(g) } });
      check(
        "пункт без фото у показанной по HTTP — 400 expanded_incomplete с номером пункта; страница на месте",
        noPhotoHttp.status === 400 && noPhotoHttp.json.error === "expanded_incomplete" && JSON.stringify(noPhotoHttp.json.missingImage) === "[2]" && (await request(port, "GET", `/services/${exp(g).slug}`)).status === 200
      );
      const conflict = await request(port, "PATCH", `/api/admin/services/${g}`, { pageMedia: { hero: { items: [], expected: [] } } });
      check("устаревшая вкладка по HTTP — 409 expanded_conflict с актуальным", conflict.status === 409 && conflict.json.error === "expanded_conflict" && typeof conflict.json.current === "object");
      const intro = await request(port, "PUT", "/api/admin/services/expanded-intro", { label: "БОЛЬШЕ, ЧЕМ УСЛУГА", heading: "Особые возможности отеля" });
      const reorder = await request(port, "PUT", "/api/admin/services/expanded-order", { ids: [g, d] });
      const staleOrder = await request(port, "PUT", "/api/admin/services/expanded-order", { ids: [d] });
      check("общий заголовок и порядок сохранены; устаревший порядок — 409", intro.status === 200 && reorder.status === 200 && staleOrder.status === 409);
      const services2 = await request(port, "GET", "/services");
      const slugG = exp(g).slug!;
      const first = services2.body.indexOf(`href="/services/${slugG}"`);
      const second = services2.body.indexOf(`href="/services/${exp(d).slug}"`);
      check("два промо: общий заголовок, порядок владельца", services2.body.includes("Особые возможности отеля") && first > 0 && second > first);
      const pageG = await request(port, "GET", `/services/${slugG}`);
      const html = pageG.body;
      const at = (text: string) => html.indexOf(text);
      // Переключатель «page_cta»: включён — общий блок связи (components/layout/ContactBlock.tsx); ссылка на /contacts есть
      // и в шапке (раздел «Контакты»), поэтому блок ищем по его заголовку внутри <main>
      const inMain = (page: string) => page.slice(page.indexOf("<main"), page.indexOf("</main>"));
      const ctaAt = html.indexOf('id="service-contact-heading"', at("<main"));
      check("страница открывается", pageG.status === 200, String(pageG.status));
      check("H1 — свой заголовок страницы; заголовок вкладки и описание", /<h1[^>]*>Банкеты и праздники<\/h1>/.test(html) && html.includes("<title>Банкеты и праздники —") && html.includes('content="Зал на 60 гостей с собственной кухней."'));
      check("крошки: Главная → Услуги отеля → страница", at('aria-label="Хлебные крошки"') > 0 && at('href="/services"') > 0);
      check(
        "порядок разделов: первый экран → «О зале» → «Что входит» → галерея → «Полезно знать» → блок связи",
        at("Банкеты и праздники") < at("О зале") && at("О зале") < at("Что входит") && at("Что входит") < at("Фотографии: Банкеты") && at("Фотографии: Банкеты") < at("service-info-heading") && at("service-info-heading") < ctaAt && ctaAt < at("</main>")
      );
      const contactSection = /<section aria-labelledby="service-contact-heading"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
      check("блок связи: «Хотите узнать больше?» и точное описание; «Позвонить» (tel:), Telegram и WhatsApp — контакты отеля; старой плашки «Связаться с отелем» нет", contactSection.includes("Хотите узнать больше?") && contactSection.includes("Уточним условия, доступность и поможем организовать посещение.") && contactSection.includes("Позвонить") && /href="tel:\+?\d+"/.test(contactSection) && /href="https:\/\/t\.me\//.test(contactSection) && /href="https:\/\/wa\.me\//.test(contactSection) && !inMain(html).includes("Хотите воспользоваться услугой?") && !inMain(html).includes('href="/contacts"') && (inMain(html).match(/id="service-contact-heading"/g) ?? []).length === 1);
      check("в первом экране фото идёт раньше крошек (телефонный порядок)", at(encodeURIComponent(P(9).path)) > 0 && at(encodeURIComponent(P(9).path)) < at('aria-label="Хлебные крошки"'));
      check("факты первого экрана и «Полезно знать» на странице", html.includes("до 60 гостей") && html.includes("12:00–23:00"));
      check("в странице нет идентификаторов фото и состояния", !/mediaId|orphaned_at|trashed_at|expanded_published_at/.test(html));
      svc.updateService(g, { expanded: { cta: "none" }, pageMedia: { gallery: { items: [], expected: slotExpected(g, "gallery") }, about: { items: [], expected: slotExpected(g, "about") } }, infoFacts: [] });
      const bare = (await request(port, "GET", `/services/${slugG}`)).body;
      check("без необязательных разделов: нет галереи, «Полезно знать», блока связи и пустых заголовков", !bare.includes("Фотографии: Банкеты") && !bare.includes("service-info-heading") && !bare.includes("service-contact-heading") && !bare.includes("Хотите узнать больше?") && bare.includes("О зале"));
      svc.updateService(g, { name: "Банкетный зал (переименован)" });
      check("после переименования адрес тот же", (await request(port, "GET", `/services/${slugG}`)).status === 200);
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
    check("рабочая папка data/media не изменена", (fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет") === workingMediaBefore);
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
