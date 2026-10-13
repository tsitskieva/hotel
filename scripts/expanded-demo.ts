import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Демо-состояния расширенных услуг (C8) для визуальной приёмки — на ВРЕМЕННОЙ базе, рабочая не
 * открывается и не меняется:
 *
 *   npm run demo:expanded                    # три ведущие услуги, три промо на /services
 *   npm run demo:expanded -- --promos=0|1|2|3  # сколько ведущих услуг показано (состояния промо)
 *   npm run demo:expanded -- --variants      # + страницы-варианты (пункты 2–6, галерея 3–8, длинные тексты, минимум)
 *   npm run demo:expanded -- --port=3100     # свой порт (по умолчанию — свободный)
 *   npm run demo:expanded -- --keep          # не удалять временную папку при выходе
 *
 * База и папка фото — во временной папке ОС, пути заданы до импорта модулей базы
 * (scripts/requireScratchDb.ts). Поднимается свой `next dev` на свободном порту со своей папкой сборки
 * (tmp/expanded-demo/next) — он не мешает обычному `npm run dev` и ничего у него не останавливает. Ctrl+C
 * останавливает только этот сервер и возвращает tsconfig.json. Фото — демо-файлы из /public/images.
 *
 * Ведущие услуги публикуются настоящей записью (`updateService`, с проверкой готовности и лимитом 3), так
 * что демо заодно показывает, что владельческий путь работает. Варианты (`--variants`) публикуются прямой
 * записью флагов в ВРЕМЕННУЮ базу мимо лимита 3 — только чтобы открыть их страницы: в блоке промо на
 * `/services` в этом режиме будет больше трёх блоков, это не состояние сайта. Вход в админку временной
 * базы — адрес и пароль печатаются при запуске.
 */

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const PROMOS = Math.min(3, Math.max(0, Number(arg("promos") ?? 3)));
const VARIANTS = process.argv.includes("--variants");
const KEEP = process.argv.includes("--keep");
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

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

// ── Содержимое ──────────────────────────────────────────────────────────────────────────────────

/** Демо-фото из /public/images: по кругу, у каждого места своё */
const PHOTOS = [
  "/images/services/spa.png",
  "/images/services/hero.png",
  "/images/services/breakfest.png",
  "/images/services/support.png",
  "/images/services/transfer.png",
  "/images/services/parking.png",
  "/images/services/cta.png",
  "/images/about_hotel/lobby.png",
  "/images/about_hotel/room.png",
  "/images/about_hotel/window.png",
  "/images/about_hotel/breakfast.png",
  "/images/about_hotel/corridor.png",
  "/images/hero.png",
  "/images/park.png",
  "/images/square.png",
  "/images/coffee-shop.png",
];

type FactKey = "hours" | "price" | "booking" | "capacity" | "location" | "duration" | "age" | "availability" | "restriction" | "bring";

interface Spec {
  name: string;
  slug: string;
  label?: string;
  title?: string;
  intro: string;
  facts: [FactKey, string][];
  aboutHeading: string;
  aboutText: string;
  aboutImage: boolean;
  featuresHeading: string;
  features: { title: string; description: string; fact?: string }[];
  gallery: number;
  infoHeading?: string;
  info: [FactKey, string][];
  cta: "none" | "contact";
  promoLabel?: string;
  promoTitle?: string;
  promoTeaser: string;
  /** Своё фото промо, иначе фото первого экрана */
  promoImage?: boolean;
}

const FEATURE_POOL: { title: string; description: string; fact?: string }[] = [
  { title: "Подогреваемый бассейн", description: "Просторный бассейн с комфортной температурой воды для спокойного плавания и отдыха.", fact: "Температура воды 28–30 °C" },
  { title: "Финская сауна", description: "Классическая сухая сауна для глубокого прогрева и восстановления после активного дня.", fact: "До 90 °C" },
  { title: "Зона отдыха", description: "Мягкие кресла и спокойная атмосфера для отдыха между посещениями бассейна и сауны.", fact: "Чай и вода включены" },
  { title: "Всё необходимое", description: "Гостям предоставляются полотенца, халаты и базовые принадлежности для посещения.", fact: "Без дополнительной платы" },
  { title: "Массажный кабинет", description: "Классический и расслабляющий массаж по предварительной записи." },
  { title: "Хаммам", description: "Мягкий влажный пар для расслабления; подойдёт, если сухая сауна слишком жаркая.", fact: "Около 45 °C" },
];

const INFO_POOL: [FactKey, string][] = [
  ["booking", "Рекомендуем записаться минимум за 2 часа"],
  ["capacity", "До 8 гостей одновременно"],
  ["age", "Дети до 14 лет — только со взрослыми"],
  ["location", "−1 этаж, рядом с лифтом"],
  ["bring", "Купальник или плавки"],
  ["restriction", "Стеклянная посуда в SPA запрещена"],
];

const ABOUT_TEXT =
  "SPA & Wellness — это спокойное пространство для отдыха после дороги, насыщенного дня или прогулок по городу. Здесь можно провести несколько часов у воды, прогреться в сауне и отдохнуть в комфортной лаунж-зоне.\n\nПространство подходит как для индивидуального отдыха, так и для пары. Мы сохранили камерную атмосферу, чтобы в SPA оставалось тихо и свободно даже в вечерние часы.";

const features = (count: number, offset = 0) => Array.from({ length: count }, (_, i) => FEATURE_POOL[(i + offset) % FEATURE_POOL.length]!);

const LEADS: Spec[] = [
  {
    name: "SPA & Wellness",
    slug: "spa",
    label: "SPA & WELLNESS",
    title: "Отдых, в котором можно никуда не спешить",
    intro: "Тёплая вода, мягкий свет и пространство, где легко переключиться с насыщенного дня на полноценный отдых.",
    facts: [["hours", "Ежедневно, 10:00–22:00"], ["price", "от 3000 ₽"], ["duration", "от 2 часов"], ["booking", "Рекомендуем записаться заранее"]],
    aboutHeading: "О SPA",
    aboutText: ABOUT_TEXT,
    aboutImage: true,
    featuresHeading: "Всё для спокойного отдыха",
    features: features(4),
    gallery: 5,
    infoHeading: "Полезно знать перед посещением",
    info: INFO_POOL,
    cta: "contact",
    promoLabel: "SPA & WELLNESS",
    promoTitle: "Пространство для отдыха и восстановления",
    promoTeaser: "Бассейн, сауна, массажные программы и зона отдыха в одном пространстве.",
  },
  {
    name: "Конференц-зал",
    slug: "konferents-zal",
    label: "КОНФЕРЕНЦ-ЗАЛ",
    title: "Идеальное пространство для ваших мероприятий",
    intro: "Проведите конференцию, деловую встречу или праздничное мероприятие в комфортной и современной обстановке.",
    facts: [["capacity", "До 40 гостей"], ["hours", "По предварительной заявке"], ["price", "от 5000 ₽ в час"]],
    aboutHeading: "О конференц-зале",
    aboutText: "Светлый зал с большими окнами, переговорным столом и всем необходимым для встреч: экран, звук, Wi-Fi.\n\nМожно заказать кофе-брейк и обед в ресторане отеля.",
    aboutImage: false,
    featuresHeading: "Что входит",
    features: [
      { title: "Оборудование", description: "Экран, проектор, звук и микрофоны; технический специалист поможет с подключением." },
      { title: "Кофе-брейк", description: "Чай, кофе, выпечка и фрукты по расписанию мероприятия.", fact: "От 2 часов" },
      { title: "Рассадка", description: "Театр, круглые столы или переговорная — подберём под ваш формат." },
    ],
    gallery: 3,
    infoHeading: "Полезно знать",
    info: [["booking", "Бронирование за 3 дня"], ["capacity", "До 40 гостей"], ["availability", "Ежедневно, 8:00–22:00"]],
    cta: "none",
    promoLabel: "КОНФЕРЕНЦ-ЗАЛ",
    promoTitle: "Идеальное пространство для ваших мероприятий",
    promoTeaser: "Проведите конференцию, деловую встречу или праздничное мероприятие в комфортной и современной обстановке.",
  },
  {
    name: "Банный комплекс",
    slug: "bannyy-kompleks",
    label: "БАННЫЙ КОМПЛЕКС",
    title: "Тепло, которое объединяет",
    intro: "Русская баня, финская сауна и зона отдыха для полного расслабления в любое время года.",
    facts: [["hours", "Ежедневно, 12:00–23:00"], ["capacity", "До 10 гостей"]],
    aboutHeading: "О банном комплексе",
    aboutText: "Три парные разной температуры, купель и тихая зона отдыха с чаем. Можно прийти компанией или забронировать комплекс целиком.",
    aboutImage: true,
    featuresHeading: "Что вас ждёт",
    features: features(6, 1),
    gallery: 8,
    infoHeading: "Полезно знать",
    info: INFO_POOL.slice(0, 2),
    cta: "contact",
    promoLabel: "БАННЫЙ КОМПЛЕКС",
    promoTeaser: "Русская баня, финская сауна и зона отдыха для полного расслабления в любое время года.",
    promoImage: true,
  },
];

/** Варианты раскладок: число пунктов и фото галереи — все значения от 2 до 6 и от 3 до 8 */
const variant = (features_: number, gallery: number): Spec => ({
  name: `Вариант: пункты ${features_}, галерея ${gallery}`,
  slug: `demo-f${features_}-g${gallery}`,
  label: "ВАРИАНТ РАСКЛАДКИ",
  intro: `Пунктов ${features_}, фото в галерее ${gallery}.`,
  facts: [["hours", "Ежедневно"], ["duration", "1–2 часа"]],
  aboutHeading: "Об услуге",
  aboutText: ABOUT_TEXT,
  aboutImage: gallery % 2 === 0,
  featuresHeading: `Пункты: ${features_}`,
  features: features(features_),
  gallery,
  infoHeading: "Полезно знать",
  info: INFO_POOL.slice(0, Math.min(6, gallery - 1)),
  cta: gallery % 2 === 0 ? "contact" : "none",
  promoTeaser: `Вариант раскладки: пунктов ${features_}, галерея ${gallery}.`,
});

const LONG = (text: string, times: number) => Array.from({ length: times }, () => text).join(" ");

const VARIANT_SPECS: Spec[] = [
  variant(2, 3),
  variant(4, 4),
  variant(5, 5),
  variant(6, 6),
  variant(3, 7),
  variant(6, 8),
  {
    name: "Вариант: очень длинные тексты",
    slug: "demo-long-texts",
    label: "ОЧЕНЬ ДЛИННЫЙ НАДЗАГОЛОВОК ПЕРВОГО ЭКРАНА ДЛЯ ПРОВЕРКИ ПЕРЕНОСА",
    title: "Исключительно просторное и очень длинное название услуги, которое занимает несколько строк первого экрана",
    intro: LONG("Вводный текст первого экрана намеренно длинный: он проверяет, что содержимое не обрезается и не ломает композицию.", 5),
    // Значение факта — до 80 символов (предел поля), берём почти предельные
    facts: [["hours", "Ежедневно, с десяти утра до одиннадцати вечера, включая праздники"], ["price", "от 3000 ₽ за посещение, детям до шести лет — бесплатно"], ["duration", "от двух часов, можно продлить на месте при наличии времени"], ["booking", "Запись обязательна: по телефону, в мессенджере или на стойке отеля"]],
    aboutHeading: "Очень подробный рассказ об услуге с длинным заголовком раздела",
    aboutText: [1, 2, 3].map(() => LONG("Описание раздела «Об услуге» тоже длинное — несколько абзацев, чтобы увидеть ритм и ограничение длины строки.", 6)).join("\n\n"),
    aboutImage: true,
    featuresHeading: "Длинный заголовок раздела с пунктами для проверки переноса строк в нём",
    features: features(5).map((f) => ({ ...f, title: `${f.title} с длинным названием для проверки переноса`, description: LONG(f.description, 3), fact: "Очень длинный короткий факт пункта" })),
    gallery: 6,
    infoHeading: "Полезно знать перед посещением, особенно если вы приходите впервые",
    info: INFO_POOL.map(([key, value]) => [key, LONG(value, 4)] as [FactKey, string]),
    cta: "contact",
    promoLabel: "ОЧЕНЬ ДЛИННЫЙ НАДЗАГОЛОВОК ПРОМО",
    promoTitle: "Очень длинный заголовок промо, который занимает несколько строк и проверяет блок",
    promoTeaser: LONG("Текст промо намеренно длинный, чтобы проверить блок на странице услуг.", 5),
  },
  {
    name: "Вариант: минимум",
    slug: "demo-minimal",
    intro: "Только обязательное: без галереи, «Полезно знать», кнопки, фактов, надзаголовка и фото раздела.",
    facts: [],
    aboutHeading: "Об услуге",
    aboutText: "Короткое описание услуги.",
    aboutImage: false,
    featuresHeading: "Что входит",
    features: features(2),
    gallery: 0,
    info: [],
    cta: "none",
    promoTeaser: "Только обязательное.",
  },
];

// ── Запуск ──────────────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-expanded-demo-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "demo@example.com", password: randomBytes(9).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.demo.invalid",
    SMTP_USER: "demo",
    SMTP_PASS: "demo",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  const { db } = await import("@/lib/db");
  const svc = await import("@/lib/db/services");
  type Patch = Parameters<typeof svc.updateService>[1];
  fs.mkdirSync(MEDIA, { recursive: true });

  // Демо-фото — строки media из /public (источник static_demo), как у демо-контента сайта
  const insertMedia = db.prepare("INSERT INTO media (source, path) VALUES ('static_demo', ?) ON CONFLICT (source, path) DO NOTHING");
  const mediaId = (index: number): number => {
    const file = PHOTOS[index % PHOTOS.length]!;
    insertMedia.run(file);
    return (db.prepare("SELECT id FROM media WHERE source = 'static_demo' AND path = ?").get(file) as { id: number }).id;
  };
  let cursor = 0;
  const next = () => mediaId(cursor++);

  const publish = (spec: Spec, show: "real" | "raw" | "no"): string => {
    const id = svc.createService({ name: spec.name, description: "", price: 0, unit: "once" }).id;
    const place = (alt: string | null = null) => ({ items: [{ mediaId: next(), alt }], expected: [] });
    const patch: Patch = {
      public: { representation: "expanded" },
      facts: spec.facts.map(([key, value]) => ({ key, value })),
      expanded: {
        slug: spec.slug,
        label: spec.label ?? null,
        title: spec.title ?? null,
        intro: spec.intro,
        aboutHeading: spec.aboutHeading,
        aboutText: spec.aboutText,
        featuresHeading: spec.featuresHeading,
        infoHeading: spec.infoHeading ?? null,
        cta: spec.cta,
        promoLabel: spec.promoLabel ?? null,
        promoTitle: spec.promoTitle ?? null,
        promoTeaser: spec.promoTeaser,
      },
      pageMedia: {
        hero: place(`${spec.name}: главное фото`),
        ...(spec.aboutImage ? { about: place() } : {}),
        ...(spec.promoImage ? { promo: place() } : {}),
        ...(spec.gallery > 0
          ? { gallery: { items: Array.from({ length: spec.gallery }, (_, i) => ({ mediaId: next(), alt: `${spec.name}: фото ${i + 1}` })), expected: [] } }
          : {}),
      },
      features: { items: spec.features.map((f) => ({ title: f.title, description: f.description, fact: f.fact ?? null, mediaId: next(), alt: null })), expected: [] },
      infoFacts: spec.info.map(([key, value]) => ({ key, value })),
    };
    const saved = svc.updateService(id, patch);
    if (!saved.ok) throw new Error(`${spec.name}: ${JSON.stringify(saved)}`);
    if (show === "real") {
      const shown = svc.updateService(id, { public: { visible: true } });
      if (!shown.ok) throw new Error(`${spec.name}: показ — ${JSON.stringify(shown)}`);
    } else if (show === "raw") {
      // Мимо лимита 3 — только во временной базе, чтобы открыть страницу варианта
      db.prepare(
        "UPDATE services SET public_visible = 1, expanded_published_at = datetime('now'), expanded_sort_order = (SELECT COALESCE(MAX(expanded_sort_order), -1) + 1 FROM services) WHERE id = ?"
      ).run(id);
    }
    return id;
  };

  LEADS.forEach((spec, index) => publish(spec, index < PROMOS ? "real" : "no"));
  if (VARIANTS) VARIANT_SPECS.forEach((spec) => publish(spec, "raw"));

  const port = Number(arg("port")) || (await freePort());
  const distDir = path.join("tmp", "expanded-demo", "next");
  const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
  const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir };
  delete serverEnv.NODE_OPTIONS;
  const server: ChildProcess = spawn(bin, ["dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout?.on("data", (chunk) => (log += chunk));
  server.stderr?.on("data", (chunk) => (log += chunk));

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (server.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // уже завершился
      }
    }
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) fs.writeFileSync("tsconfig.json", tsconfigBefore);
    if (!KEEP) fs.rmSync(workDir, { recursive: true, force: true });
    console.log(`\nОстановлено.${KEEP ? ` Временная папка оставлена: ${workDir}` : ""}`);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("exit", () => {
    if (!stopped) {
      console.error(`Сервер завершился сам:\n${log.slice(-1500)}`);
      stop();
    }
  });

  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && !/Ready in/.test(log) && server.exitCode === null) await new Promise((r) => setTimeout(r, 300));
  if (!/Ready in/.test(log)) {
    console.error(`Сервер не поднялся:\n${log.slice(-1500)}`);
    stop();
  }

  const base = `http://127.0.0.1:${port}`;
  console.log(`\nДемо расширенных услуг — временная база (рабочая не тронута): ${workDir}`);
  console.log(`  страница услуг:  ${base}/services   (промо: ${PROMOS}${VARIANTS ? ", плюс варианты — их блоков на /services больше трёх, это только для просмотра" : ""})`);
  console.log("  страницы услуг:");
  LEADS.forEach((spec, index) => console.log(`    ${index < PROMOS ? "показана " : "скрыта (404) "} ${base}/services/${spec.slug}   — ${spec.name}`));
  if (VARIANTS) VARIANT_SPECS.forEach((spec) => console.log(`    показана  ${base}/services/${spec.slug}   — ${spec.name}`));
  console.log(`  админка:         ${base}/admin   вход: ${ADMIN.email} / ${ADMIN.password}`);
  console.log("\nCtrl+C — остановить сервер и удалить временную базу.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
