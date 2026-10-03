import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import type { Room } from "@/types";

/**
 * Переключение «Главного в номере» на базу (задача 20, этап 8). Вызывается из lib/db.ts при
 * каждом открытии базы, после переключения категорий (блок — колонки строки категории), и по
 * той же причине НЕ ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'room_feature' в legacy_handoff. Она одна решает, сделан ли переход:
 * - метка есть — функция выходит, конфиг (`feature` категорий) не читается никогда. Скрытый,
 *   изменённый или очищенный владельцем блок переход не трогает. Пустые колонки признаком не
 *   служат: на сервере и на новой базе они пусты и до перехода;
 * - метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (с повторной проверкой метки под
 *   блокировкой: базу разом открывают воркеры сборки и `db:ensure-admin`), колонки feature_*
 *   категорий из конфига приводятся ровно к конфигу, затем ставится метка. Это финальный прогон
 *   части `room_feature` переноса этапа 4, которая удалена вместе с этим переходом.
 *
 * До метки колонки feature_* писала только та часть, и только значениями конфига (админки блока
 * не было, старый код их не пишет), поэтому приведение к конфигу ничего владельца не теряет.
 * Категории не из конфига (созданы в админке) не трогаются: их колонки до метки никто не писал.
 *
 * Фото блока — строка media по ключу ('static_demo', путь из конфига как есть): есть — та же
 * строка (после этапа 4 её же держит галерея категории), нет — создаётся с пустыми alt и focal,
 * как фото категорий создаёт перенос `room_photos`. Подпись и кадрирование существующей строки
 * не меняются. Дальше строкой, на которую ссылается блок, `content:bootstrap` не распоряжается
 * (lib/contentBootstrap/sync.ts, `mediaOwners`).
 *
 * Отказ (противоречие в конфиге) — исключение: транзакция откатывается целиком (ни строк, ни
 * метки), открытие базы падает. На сервере это остановит сборку до перезапуска.
 */

const MARKER_KEY = "room_feature";
const STATIC = "static_demo";

interface FeatureColumns {
  feature_enabled: number;
  feature_eyebrow: string | null;
  feature_heading: string | null;
  feature_text: string | null;
  feature_media_id: number | null;
}

/** Блок категории из конфига — как его показывал сайт до этапа 8 */
interface DesiredFeature {
  categoryId: string;
  enabled: 0 | 1;
  eyebrow: string | null;
  heading: string | null;
  text: string | null;
  imagePath: string | null;
}

export class FeatureHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[feature] переключение «Главного в номере» на базу остановлено, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

/**
 * Блоки из конфига. Показ на сайте теперь требует заголовок и текст: блок конфига без них сайт
 * раньше показывал бы пустым, а теперь не показал бы — страница изменилась бы сама, это отказ.
 * Пустой надзаголовок и пустой путь фото — «нет» (NULL), как их понимает редактор.
 */
export function deriveRoomFeatures(rooms: Room[]): DesiredFeature[] {
  const reasons: string[] = [];
  const seen = new Set<string>();
  const result: DesiredFeature[] = [];
  for (const room of rooms) {
    if (seen.has(room.id)) reasons.push(`категория ${room.id} указана в конфиге дважды`);
    seen.add(room.id);
    const feature = room.feature;
    if (!feature) {
      result.push({ categoryId: room.id, enabled: 0, eyebrow: null, heading: null, text: null, imagePath: null });
      continue;
    }
    for (const key of ["heading", "text"] as const) {
      if (!feature[key]?.trim()) reasons.push(`категория ${room.id}: у «Главного в номере» пустое поле ${key} — блок без него не показывается`);
    }
    result.push({
      categoryId: room.id,
      enabled: 1,
      eyebrow: feature.eyebrow?.trim() ? feature.eyebrow : null,
      heading: feature.heading,
      text: feature.text,
      imagePath: feature.image?.trim() ? feature.image : null,
    });
  }
  if (reasons.length > 0) throw new FeatureHandoffRefusal([...new Set(reasons)]);
  return result;
}

/** Колонки — ровно как в конфиге. Вызывать в транзакции записи */
function applyFeatures(database: Database.Database, features: DesiredFeature[]): string[] {
  const log: string[] = [];
  const read = database.prepare(
    "SELECT feature_enabled, feature_eyebrow, feature_heading, feature_text, feature_media_id FROM room_categories WHERE id = ?"
  );
  const findMedia = database.prepare("SELECT id FROM media WHERE source = ? AND path = ?");
  const insertMedia = database.prepare("INSERT INTO media (source, path, alt, focal) VALUES (?, ?, NULL, NULL)");
  let changed = 0;
  let mediaCreated = 0;

  for (const feature of features) {
    const row = read.get(feature.categoryId) as FeatureColumns | undefined;
    if (!row) {
      if (feature.enabled) log.push(`категории ${feature.categoryId} нет в базе (удалена) — её блок не переносится`);
      continue;
    }
    let mediaId: number | null = null;
    if (feature.imagePath !== null) {
      const media = findMedia.get(STATIC, feature.imagePath) as { id: number } | undefined;
      if (media) {
        mediaId = media.id;
      } else {
        mediaId = Number(insertMedia.run(STATIC, feature.imagePath).lastInsertRowid);
        mediaCreated += 1;
      }
    }
    const desired: FeatureColumns = {
      feature_enabled: feature.enabled,
      feature_eyebrow: feature.eyebrow,
      feature_heading: feature.heading,
      feature_text: feature.text,
      feature_media_id: mediaId,
    };
    const differ = (Object.keys(desired) as (keyof FeatureColumns)[]).filter((column) => row[column] !== desired[column]);
    if (differ.length === 0) continue;
    database
      .prepare(`UPDATE room_categories SET ${differ.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`)
      .run({ id: feature.categoryId, ...Object.fromEntries(differ.map((c) => [c, desired[c]])) });
    changed += 1;
  }

  const configIds = new Set(features.map((f) => f.categoryId));
  const foreign = (database.prepare("SELECT id FROM room_categories ORDER BY id").all() as { id: string }[])
    .map((row) => row.id)
    .filter((id) => !configIds.has(id));
  if (foreign.length > 0) log.push(`категории не из конфига оставлены как есть: ${foreign.join(", ")}`);

  const broken = database.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new FeatureHandoffRefusal([`нарушены внешние ключи (${broken.length})`]);

  const shown = features.filter((f) => f.enabled && configIds.has(f.categoryId)).length;
  log.unshift(`блоков в конфиге: ${shown}, изменено категорий: ${changed}, новых изображений: ${mediaCreated}`);
  return log;
}

/** Переход сделан: метка есть */
export function featuresSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

/**
 * Переключить «Главное в номере» на базу, если это ещё не сделано. `rooms` — источник для
 * первого переключения; по умолчанию конфиг этого отеля (параметр — для `npm run check:rooms`).
 */
export function handoffRoomFeatures(database: Database.Database, rooms: Room[] = siteConfig.rooms): void {
  if (featuresSwitched(database)) return;

  const log = database
    .transaction(() => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (featuresSwitched(database)) return [];
      const lines = applyFeatures(database, deriveRoomFeatures(rooms));
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString() });
      return ["переключение «Главного в номере» на базу", ...lines];
    })
    .immediate();

  if (log.length > 0) console.info(`[feature] ${log.join("; ")}`);
}
