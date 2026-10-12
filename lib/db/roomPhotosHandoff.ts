import type Database from "better-sqlite3";
import { BootstrapRefusal, deriveModel, readLegacy, type ContentSources } from "@/lib/contentBootstrap/derive";
import { configSources } from "@/lib/contentBootstrap/sources";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";

/**
 * Переключение фото категорий номеров на базу (C7, «Фото категорий номеров»). Вызывается из
 * lib/db.ts при каждом открытии базы, после переключения категорий (связи — к их строкам), и по
 * той же причине НЕ ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'room_photos' в legacy_handoff. Она одна решает, сделан ли переход:
 * - метка есть — функция выходит, конфиг (`photo` и `gallery` категорий) не читается никогда. Фото,
 *   убранные, добавленные или переставленные владельцем, переход не трогает: убранное из конфига
 *   фото назад не возвращается. Пустая таблица связей признаком не служит: у категории без фото она
 *   пуста и после перехода;
 * - метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (с повторной проверкой метки под
 *   блокировкой: базу разом открывают воркеры сборки и `db:ensure-admin`) каждой категории из
 *   конфига, у которой ещё нет связей, записывается её список `[photo, ...gallery]` по порядку;
 *   затем ставится метка. Это финальный прогон части `room_photos` переноса этапа 4: тот же вывод
 *   модели (lib/contentBootstrap/derive.ts), сама часть из команды удалена.
 *
 * Категория, у которой связи уже есть (их мог записать прогон `room_photos` до этого перехода), не
 * переписывается: перенос ничего, что уже лежит в базе, не затирает. Категории не из конфига
 * (созданные в админке) и категории конфига, которых нет в базе (удалены), не трогаются.
 *
 * Изображение — строка media по ключу ('static_demo', путь из конфига): есть — та же (её может
 * держать блок «Главное в номере»), нет — создаётся без подписи и кадрирования. Существующая строка
 * не меняется. Подпись — на связи (`room_category_media.alt`), у перенесённых фото пусто: сайт
 * подставляет название номера, как и раньше.
 *
 * Отказ (противоречие в конфиге, например одно фото в галерее дважды) — исключение: транзакция
 * откатывается целиком (ни связей, ни метки), открытие базы падает. На сервере это остановит
 * сборку до перезапуска — продолжит работать старый релиз.
 */

const MARKER_KEY = "room_photos";
const STATIC = "static_demo";

export class RoomPhotosHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[room-photos] переключение фото категорий на базу остановлено, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

/** Желаемые списки фото из конфига; отказ — исключение без записи */
function derive(database: Database.Database, sources: ContentSources) {
  try {
    return deriveModel(sources, readLegacy(database), ["room_photos"]).photos;
  } catch (error) {
    if (error instanceof BootstrapRefusal) throw new RoomPhotosHandoffRefusal(error.reasons);
    throw error;
  }
}

/** Фото из конфига — в связи категорий, у которых их ещё нет. Вызывать в транзакции записи */
function applyPhotos(database: Database.Database, photos: ReturnType<typeof derive>): string[] {
  const exists = database.prepare("SELECT 1 FROM room_categories WHERE id = ?");
  const hasLinks = database.prepare("SELECT 1 FROM room_category_media WHERE category_id = ? LIMIT 1");
  const findMedia = database.prepare("SELECT id FROM media WHERE source = ? AND path = ?");
  const insertMedia = database.prepare("INSERT INTO media (source, path, alt, focal) VALUES (?, ?, NULL, NULL)");
  const insertLink = database.prepare("INSERT INTO room_category_media (category_id, media_id, sort_order, alt) VALUES (?, ?, ?, NULL)");
  const log: string[] = [];
  let filled = 0;
  let links = 0;
  let mediaCreated = 0;

  for (const { categoryId, paths } of photos) {
    if (exists.get(categoryId) === undefined) {
      if (paths.length > 0) log.push(`категории ${categoryId} нет в базе (удалена) — её фото не переносятся`);
      continue;
    }
    if (hasLinks.get(categoryId) !== undefined) {
      log.push(`у категории ${categoryId} фото уже есть — не переписываю`);
      continue;
    }
    if (paths.length === 0) continue;
    paths.forEach((path, index) => {
      let mediaId = (findMedia.get(STATIC, path) as { id: number } | undefined)?.id;
      if (mediaId === undefined) {
        mediaId = Number(insertMedia.run(STATIC, path).lastInsertRowid);
        mediaCreated += 1;
      }
      insertLink.run(categoryId, mediaId, index);
      links += 1;
    });
    filled += 1;
  }

  const broken = database.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new RoomPhotosHandoffRefusal([`нарушены внешние ключи (${broken.length})`]);

  log.unshift(`категорий с фото: ${filled}, связей: ${links}, новых изображений: ${mediaCreated}`);
  return log;
}

/** Переход сделан: метка есть */
export function roomPhotosSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

/**
 * Переключить фото категорий на базу, если это ещё не сделано. `sources` — источник для первого
 * переключения; по умолчанию конфиг этого отеля (параметр — для проверок).
 */
export function handoffRoomPhotos(database: Database.Database, sources: ContentSources = configSources): void {
  if (roomPhotosSwitched(database)) return;

  const log = database
    .transaction(() => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (roomPhotosSwitched(database)) return [];
      const lines = applyPhotos(database, derive(database, sources));
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString() });
      return ["переключение фото категорий на базу", ...lines];
    })
    .immediate();

  if (log.length > 0) console.info(`[room-photos] ${log.join("; ")}`);
}
