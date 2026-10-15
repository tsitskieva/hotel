import type Database from "better-sqlite3";
import { servicePublicMigration, type ServicePublicMigration } from "@/config/service-public-migration";
import { siteConfig } from "@/config/site.config";
import { contentDecisions } from "@/config/content-bootstrap";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { HOME_CARE_BLOCK, HOME_CARE_LIMITS } from "@/lib/homeCareFields";
import type { ContentDecisions } from "@/lib/contentBootstrap/types";
import type { CareSection } from "@/types";

/**
 * Переключение «Сервиса и заботы» на главной на базу. Вызывается из lib/db.ts при каждом открытии
 * базы, после переносов услуг (пункты — услуги), и по той же причине НЕ ИМПОРТИРУЕТ `@/lib/db`:
 * соединение — параметр.
 *
 * Метка — строка 'home_care' в legacy_handoff. Она одна решает, сделан ли переход:
 * - метка есть — функция выходит, конфиг блока (`siteConfig.care`) не читается никогда. Выключенный,
 *   переписанный, переставленный или опустевший владельцем блок переход не трогает; убранное с главной
 *   не вернётся. Пустые таблицы признаком не служат;
 * - метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (метка проверяется повторно под
 *   блокировкой: базу разом открывают воркеры сборки и `db:ensure-admin`) строится блок из конфига:
 *   строка настроек (показ включён, надзаголовок, заголовок, вводный текст, общее фото) и места
 *   пунктов — по одному на услугу, в порядке конфига, не больше четырёх (столько показывал сайт).
 *   Свой текст пункта (`teaser`) — дословно описание пункта из конфига: у части услуг такого текста нет
 *   ни в одном публичном поле («Каждое утро с 7:30 до 11:00.»), и без него блок изменился бы.
 *
 * Пункт → услуга: решение владельца (config/content-bootstrap.ts), иначе возможность отеля по
 * сведённому названию и её услуга из карты (config/service-public-migration.ts) — тот же вывод, что
 * прежде давал защиту этих услуг от удаления. Заголовок пункта на сайте — публичный заголовок услуги
 * (отдельного нет), поэтому он может отличаться от заголовка в конфиге — это решение владельца.
 *
 * Уже существующие строки блока без метки не перезаписываются, пока их происхождение не доказано:
 * - строка настроек есть без метки — отказ;
 * - строки размещений блока есть без метки — они должны в точности совпасть с выводом из конфига
 *   (те же услуги в том же порядке, только `service_id`, свой текст пуст); совпали — к ним дописывается
 *   свой текст пунктов, ничего не удаляется; не совпали — отказ с перечнем расхождений.
 * Прочие блоки showcase_placements не читаются и не меняются.
 *
 * Фото — строка media по ключу ('static_demo', путь из конфига): есть — та же, нет — создаётся с
 * пустыми alt и focal; подпись фото блока — своя, пустая (на сайте заголовок блока), как у конфига.
 *
 * Отказ (противоречие в конфиге, нет услуги пункта в базе, расхождение с существующими строками) —
 * исключение: транзакция откатывается целиком (ни строк, ни метки), открытие базы падает. На
 * сервере это остановит сборку до перезапуска — продолжит работать старый релиз.
 */

const MARKER_KEY = "home_care";
const STATIC = "static_demo";

export class HomeCareHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[home-care] переключение «Сервиса и заботы» на базу остановлено, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

/** Пункт конфига и услуга, которой он стал */
export interface HomeCareConfigItem {
  title: string;
  description: string;
  serviceId: string;
}

/**
 * Пункты «Сервиса и заботы» из конфига с их услугами — в порядке конфига, не больше itemsMax. Пункт без
 * услуги — отказ: показывать его без услуги новая модель не умеет.
 */
export function deriveHomeCareItems(
  care: Pick<CareSection, "items"> = siteConfig.care,
  decisions: ContentDecisions = contentDecisions,
  map: ServicePublicMigration = servicePublicMigration
): HomeCareConfigItem[] {
  const canonical = new Map<string, string>();
  for (const merge of decisions.hotelAmenityMerges) {
    canonical.set(merge.name, merge.name);
    for (const variant of merge.variants) canonical.set(variant.text, merge.name);
  }
  const serviceOfAmenity = new Map(map.amenityServices.map((entry) => [entry.amenity, entry.serviceId]));
  const reasons: string[] = [];
  const items: HomeCareConfigItem[] = [];
  const seen = new Set<string>();
  for (const item of care.items.slice(0, HOME_CARE_LIMITS.itemsMax)) {
    const link = decisions.serviceLinks.find((l) => l.block === HOME_CARE_BLOCK && l.text === item.title);
    const serviceId = link ? link.serviceId : serviceOfAmenity.get(canonical.get(item.title) ?? item.title);
    if (!serviceId) {
      reasons.push(`пункт «${item.title}» не связан ни с услугой (решения config/content-bootstrap.ts), ни с возможностью отеля из карты`);
      continue;
    }
    if (seen.has(serviceId)) reasons.push(`две записи конфига ведут к услуге ${serviceId}`);
    seen.add(serviceId);
    if (item.description.length > HOME_CARE_LIMITS.teaser) {
      reasons.push(`описание пункта «${item.title}» длиннее ${HOME_CARE_LIMITS.teaser} символов`);
    }
    items.push({ title: item.title, description: item.description, serviceId });
  }
  if (reasons.length > 0) throw new HomeCareHandoffRefusal(reasons);
  return items;
}

/** Переход сделан: метка есть */
export function homeCareSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

interface ExistingPlacement {
  id: number;
  service_id: string | null;
  hotel_amenity_id: number | null;
  group_key: string;
  sort_order: number;
  teaser: string | null;
}

function apply(database: Database.Database, care: CareSection, items: HomeCareConfigItem[]): string[] {
  const reasons: string[] = [];
  if (!care.heading.trim()) reasons.push("у блока в конфиге пустой заголовок");
  if (!care.image.trim()) reasons.push("у блока в конфиге нет фото");
  if (database.prepare("SELECT 1 FROM home_care_block WHERE id = 1").get()) {
    reasons.push("строка настроек блока уже есть, а метки перехода нет — происхождение не доказано, строку не перезаписываю");
  }
  for (const item of items) {
    if (!database.prepare("SELECT 1 FROM services WHERE id = ?").get(item.serviceId)) {
      reasons.push(`пункт «${item.title}»: услуги ${item.serviceId} нет в базе`);
    }
  }

  const existing = database
    .prepare("SELECT id, service_id, hotel_amenity_id, group_key, sort_order, teaser FROM showcase_placements WHERE block = ? ORDER BY sort_order, id")
    .all(HOME_CARE_BLOCK) as ExistingPlacement[];
  if (existing.length > 0) {
    const wanted = items.map((item) => item.serviceId);
    const got = existing.map((row) => (row.service_id !== null && row.group_key === "" && row.teaser === null ? row.service_id : `?${row.id}`));
    const same = got.length === wanted.length && got.every((id, index) => id === wanted[index]) && existing.every((row, index) => row.sort_order === index);
    if (!same) {
      reasons.push(
        `в showcase_placements уже есть размещения блока, а метки перехода нет, и они не совпадают с выводом из конфига: ` +
          `в базе ${JSON.stringify(existing.map((row) => row.service_id ?? `возможность ${row.hotel_amenity_id}`))}, ` +
          `по конфигу ${JSON.stringify(wanted)} — происхождение не доказано, строки не перезаписываю`
      );
    }
  }
  if (reasons.length > 0) throw new HomeCareHandoffRefusal(reasons);

  const log: string[] = [];
  const media = database.prepare("SELECT id FROM media WHERE source = ? AND path = ?").get(STATIC, care.image) as { id: number } | undefined;
  const mediaId = media ? media.id : Number(database.prepare("INSERT INTO media (source, path, alt, focal) VALUES (?, ?, NULL, NULL)").run(STATIC, care.image).lastInsertRowid);

  database
    .prepare("INSERT INTO home_care_block (id, enabled, eyebrow, heading, intro, media_id, media_alt) VALUES (1, 1, ?, ?, ?, ?, NULL)")
    .run(care.eyebrow.trim() || null, care.heading, care.intro.trim() || null, mediaId);

  if (existing.length > 0) {
    const update = database.prepare("UPDATE showcase_placements SET teaser = ? WHERE id = ?");
    items.forEach((item, index) => update.run(item.description, existing[index]!.id));
    log.push(`размещения блока уже были и совпали с конфигом — дописан свой текст пунктов: ${items.length}`);
  } else {
    const insert = database.prepare("INSERT INTO showcase_placements (block, group_key, service_id, sort_order, teaser) VALUES (?, '', ?, ?, ?)");
    items.forEach((item, index) => insert.run(HOME_CARE_BLOCK, item.serviceId, index, item.description));
    log.push(`размещений создано: ${items.length}`);
  }
  log.push(media ? "фото — существующая строка media" : "фото — новая строка media");

  const broken = database.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new HomeCareHandoffRefusal([`нарушены внешние ключи (${broken.length})`]);
  return log;
}

/**
 * Переключить «Сервис и забота» на базу, если это ещё не сделано. `care` и источники пунктов — для
 * первого переключения; по умолчанию конфиг этого отеля (параметры — для `npm run check:home-care`).
 */
export function handoffHomeCare(
  database: Database.Database,
  care: CareSection = siteConfig.care,
  decisions: ContentDecisions = contentDecisions,
  map: ServicePublicMigration = servicePublicMigration
): void {
  if (homeCareSwitched(database)) return;

  const log = database
    .transaction(() => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (homeCareSwitched(database)) return [];
      const items = deriveHomeCareItems(care, decisions, map);
      const lines = apply(database, care, items);
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString(), services: items.map((item) => item.serviceId) });
      return ["переключение «Сервиса и заботы» на базу", ...lines];
    })
    .immediate();

  if (log.length > 0) console.info(`[home-care] ${log.join("; ")}`);
}
