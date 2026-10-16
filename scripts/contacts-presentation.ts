import "./presentation/scratchEnv"; // ПЕРВЫМ: путь базы и папки фото — во временную папку до любого импорта
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { checkDepartmentContact } from "@/lib/departmentContactFields";
import { createDepartmentContact, readDepartmentContacts } from "@/lib/db/hotelDepartmentContacts";
import { readSocialLinks, replaceSocialLinks } from "@/lib/db/hotelSocialLinks";
import { checkSocialLinks } from "@/lib/socialLinkFields";

/**
 * Презентационный стенд страницы «Контакты» и админки контактов — на ВРЕМЕННОЙ базе, рабочая не открывается:
 *
 *   npm run presentation:contacts                          # 4 контакта подразделений (как в референсе)
 *   npm run presentation:contacts -- --variant=empty       # подразделений нет — секции на странице нет
 *   npm run presentation:contacts -- --variant=email-only  # два контакта: только почта и только телефон
 *   npm run presentation:contacts -- --variant=max5        # пять контактов — предел, кнопка «Добавить» заблокирована
 *   npm run presentation:contacts -- --variant=long        # самые длинные название, часы и почта — перенос строк
 *   npm run presentation:contacts -- --variant=no-point    # у отеля нет точки на карте и ссылки на карточку — карты нет
 *   npm run presentation:contacts -- --variant=socials-many # все шесть соцсетей (демо-ссылки) — перенос строк, порядок
 *   npm run presentation:contacts -- --variant=socials-none # соцсетей нет (VK удалён) — секции «Мы в соцсетях» нет
 *   npm run presentation:contacts -- --port=3100           # свой порт (по умолчанию — свободный)
 *   npm run presentation:contacts -- --tiles-key=КЛЮЧ      # ключ API Тайлов Яндекса для карты (или переменная YANDEX_TILES_API_KEY)
 *   npm run presentation:contacts -- --keep                # не удалять временную папку при выходе
 *
 * Без ключа тайлов карты на странице нет (это состояние «нет ключа» — тоже можно смотреть). Ключ из .env рабочей папки
 * стенд сам не берёт: передайте его командой выше. Набор — вымышленные контакты подразделений (адреса на panorama-hotel.ru — тот же демонстрационный домен, что у основной почты отеля; письма не отправляются),
 * применяется только здесь: миграции, первый запуск и сборка его не применяют. Публичных плашек «демо» нет.
 *
 * Поднимается свой `next dev` на свободном порту со своей папкой сборки (tmp/contacts-presentation/next) — он не мешает
 * обычному `npm run dev` и ничего не останавливает. Ctrl+C останавливает только этот сервер. Писем нет.
 */

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const VARIANT = arg("variant") ?? "full";
const KEEP = process.argv.includes("--keep");
const BIN = path.join(process.cwd(), "node_modules", ".bin");
const TILES_KEY = (arg("tiles-key") ?? process.env.YANDEX_TILES_API_KEY ?? "").trim();

const VARIANTS = ["full", "empty", "email-only", "max5", "long", "no-point", "socials-many", "socials-none"];
if (!VARIANTS.includes(VARIANT)) {
  console.error(`Неизвестный --variant=${VARIANT}. Допустимо: ${VARIANTS.join(", ")}`);
  process.exit(2);
}

interface Dataset {
  name: string;
  phone?: string;
  email?: string;
  hours?: string;
}

const FULL: Dataset[] = [
  { name: "Отдел бронирования", phone: "+7 900 100-00-01", email: "booking@panorama-hotel.ru", hours: "Ежедневно 08:00 – 22:00" },
  { name: "Ресторан", phone: "+7 900 100-00-02", email: "restaurant@panorama-hotel.ru", hours: "Ежедневно 12:00 – 23:00" },
  { name: "SPA и wellness", phone: "+7 900 100-00-03", email: "spa@panorama-hotel.ru", hours: "Ежедневно 09:00 – 21:00" },
  { name: "Организация мероприятий", phone: "+7 900 100-00-04", email: "events@panorama-hotel.ru", hours: "Пн – Пт 09:00 – 19:00" },
];

/**
 * Демонстрационные страницы в соцсетях — ТОЛЬКО для этого стенда (временная база). Единственная соцсеть по умолчанию — ВКонтакте:
 * её переносит из прежнего поля тот же одноразовый перенос, что и на настоящей базе; остальное владелец вводит сам.
 */
const MANY_SOCIALS = [
  { platform: "vk", url: "https://vk.com/panorama_hotel" },
  { platform: "telegram", url: "https://t.me/panorama_hotel_news" },
  { platform: "max", url: "https://max.ru/panorama_hotel" },
  { platform: "ok", url: "https://ok.ru/group/100000000000000" },
  { platform: "youtube", url: "https://www.youtube.com/@panorama_hotel" },
  { platform: "rutube", url: "https://rutube.ru/channel/1234567" },
];

const DATASETS: Record<string, Dataset[]> = {
  full: FULL,
  "socials-many": FULL,
  "socials-none": FULL,
  empty: [],
  "no-point": FULL,
  "email-only": [
    { name: "Отдел бронирования", email: "booking@panorama-hotel.ru" },
    { name: "Ресторан", phone: "+7 900 100-00-02" },
  ],
  max5: [...FULL, { name: "Служба приёма", phone: "+7 900 100-00-05", hours: "Круглосуточно" }],
  long: [
    { name: "Отдел организации мероприятий, конференций и частных праздников", phone: "+7 900 100-00-04", email: "very.long.address.for.the.events.department.of.the.hotel@panorama-hotel.ru", hours: "Пн – Пт 09:00 – 19:00, Сб – Вс по предварительной записи" },
    { name: "Ресторан", email: "restaurant@panorama-hotel.ru" },
  ],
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

async function main(): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-contacts-presentation-"));
  const dbPath = path.join(work, "data", "hotel.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const admin = { email: "presentation@example.com", password: randomBytes(9).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: dbPath,
    MEDIA_DIR: path.join(work, "data", "media"),
    ADMIN_EMAIL: admin.email,
    ADMIN_PASSWORD: admin.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: admin.email,
    MAIL_PREVIEW_DIR: path.join(work, "mail"),
    SMTP_HOST: "smtp.presentation.invalid",
    SMTP_USER: "presentation",
    SMTP_PASS: "presentation",
    BOOKING_MODE: "pending",
    YANDEX_TILES_API_KEY: TILES_KEY,
    PANORAMA_CHECK_DIST_DIR: process.env.PRESENTATION_DIST_DIR ?? path.join("tmp", "contacts-presentation", "next"),
  };

  const init = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env, encoding: "utf-8" });
  if (init.status !== 0) throw new Error(`ensure-admin упал:\n${init.stdout}${init.stderr}`);

  const db = new Database(dbPath, { timeout: 20_000 });
  try {
    let version = readDepartmentContacts(db).version;
    for (const item of DATASETS[VARIANT]!) {
      const checked = checkDepartmentContact({ name: item.name, phone: item.phone ?? "", email: item.email ?? "", hours: item.hours ?? "" });
      if (!checked.ok) throw new Error(`набор «${item.name}»: ${JSON.stringify(checked.errors)}`);
      const result = createDepartmentContact(db, checked.value, version);
      if (!result.ok) throw new Error(`набор «${item.name}»: ${result.error}`);
      version = result.version;
    }
    if (VARIANT === "socials-many" || VARIANT === "socials-none") {
      const items = VARIANT === "socials-many" ? MANY_SOCIALS : [];
      const checked = checkSocialLinks(items);
      if (!checked.ok) throw new Error(`набор соцсетей: ${JSON.stringify(checked.errors)}`);
      const written = replaceSocialLinks(db, checked.items, readSocialLinks(db).version);
      if (!written.ok) throw new Error(`набор соцсетей: ${written.error}`);
    }
    if (VARIANT === "no-point") db.prepare("UPDATE hotel_contacts SET latitude = NULL, longitude = NULL, yandex_place_url = NULL WHERE id = 1").run();
  } finally {
    db.close();
  }

  const port = Number(arg("port")) || (await freePort());
  const base = `http://127.0.0.1:${port}`;
  const server: ChildProcess = spawn(path.join(BIN, "next"), ["dev", "-p", String(port), "-H", "127.0.0.1"], {
    env: { ...env, PUBLIC_SITE_URL: base, NEXT_TELEMETRY_DISABLED: "1" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout?.on("data", (d) => (log += d));
  server.stderr?.on("data", (d) => (log += d));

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
    if (!KEEP) fs.rmSync(work, { recursive: true, force: true });
    console.log(KEEP ? `\nСервер остановлен. Временная папка оставлена: ${work}` : "\nСервер остановлен, временная папка удалена.");
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("exit", () => {
    if (!stopped) {
      console.error(`\nСервер завершился сам.\n${log.slice(-1500)}`);
      stop();
    }
  });

  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && !/Ready in/.test(log)) await new Promise((r) => setTimeout(r, 400));
  if (!/Ready in/.test(log)) {
    console.error(`Сервер не поднялся.\n${log.slice(-1500)}`);
    stop();
    return;
  }

  const states: Record<string, string> = {
    full: "четыре контакта подразделений (бронирование, ресторан, SPA, мероприятия), есть точка и ссылка на карточку",
    empty: "подразделений нет — секции «Дополнительные контакты» на странице нет",
    "email-only": "два контакта: только почта и только телефон — в карточках только свой канал",
    max5: "пять контактов — предел: в админке «Добавить контакт» заблокирована с объяснением",
    long: "длинные название, часы и почта — переносятся, сетка не ломается",
    "socials-many": "все шесть соцсетей в порядке списка (демо-ссылки только в стенде)",
    "socials-none": "соцсетей нет — секции «Мы в соцсетях» на странице и значков соцсетей в подвале нет",
    "no-point": "у отеля нет точки на карте и ссылки на карточку — карты и кнопки «Построить маршрут» нет, остаются адрес и текст",
  };
  console.log(`\nПрезентационный стенд «Контакты» (состояние: ${VARIANT})`);
  console.log(`  ${states[VARIANT]}`);
  console.log(`  ключ тайлов:     ${TILES_KEY ? "задан — карта грузится" : "НЕ задан — карты на странице нет (передайте --tiles-key=… или YANDEX_TILES_API_KEY)"}`);
  console.log(`  страница:        ${base}/contacts`);
  console.log(`  «Об отеле»:      ${base}/about  (ссылка «Все контакты и как добраться» в блоке расположения)`);
  console.log(`  «Гостям»:        ${base}/guests  (ссылка «Перейти в контакты» в FAQ)`);
  console.log(`  админка:         ${base}/admin/contacts   вход: ${admin.email} / ${admin.password}`);
  console.log(`  база:            ${dbPath} (временная; рабочая не открывается)`);
  console.log("\nПервое открытие страницы медленнее (dev-сборка). Остановить стенд: Ctrl+C.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
