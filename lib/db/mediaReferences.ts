import type Database from "better-sqlite3";

/**
 * Реестр мест, которые ссылаются на строку media (задача C7, M1). Единственный источник ответа на
 * вопрос «используется ли изображение»: из него строятся владельцы изображений у
 * прежней командой `content:bootstrap` (удалена), пользователи изображения у перехода витрины
 * (lib/db/serviceShowcaseHandoff.ts), проверка «не используется» у очистки
 * (lib/db/mediaLifecycle.ts) и защитные триггеры ниже. Новое место показа (таблица или колонка
 * с внешним ключом на media(id)) добавляется сюда — иначе `npm run check:media-lifecycle` упадёт: он
 * сверяет реестр с внешними ключами базы.
 *
 * Порядок — порядок перечисления владельцев в сообщениях: тот, что был до реестра.
 *
 * Модуль не импортирует `@/lib/db`: соединение — параметр (правило задачи 19).
 */
export const MEDIA_REFERENCES = [
  { key: "room_gallery", table: "room_category_media", column: "media_id" },
  { key: "room_feature", table: "room_categories", column: "feature_media_id" },
  { key: "service", table: "service_media", column: "media_id" },
  { key: "hotel_amenity", table: "hotel_amenities", column: "media_id" },
  // Расширенная услуга (C8): фото страницы и промо по местам и фото пунктов «Что входит»
  { key: "service_page", table: "service_page_media", column: "media_id" },
  { key: "service_feature", table: "service_features", column: "media_id" },
  // Общее фото блока «Сервис и забота» на главной: подпись — media_alt этой же строки
  { key: "home_care", table: "home_care_block", column: "media_id" },
  // Фото объектов каталога «Чем заняться»: одно фото — одна строка media, карточка, окно и главная берут те же связи
  { key: "leisure_place", table: "leisure_place_media", column: "media_id" },
] as const;

export type MediaReferenceKey = (typeof MEDIA_REFERENCES)[number]["key"];

/** Текст ошибки SQLite, когда кто-то привязывает изображение из корзины (триггер ниже) */
export const MEDIA_TRASHED_ERROR = "media_trashed";

/**
 * Какие места ссылаются на изображение — в порядке реестра.
 *
 * `skipMissingTables` — только для чтения копий и баз, созданных кодом старше некоторых мест показа (проверка копии,
 * восстановление, классификация файлов в копии): таблицы места ещё нет — ссылаться оттуда некому. Изменяющие пути
 * (очистка, корзина, переходы) его не передают: на непереведённой базе они по-прежнему падают, а не решают по неполному реестру.
 */
export function mediaReferenceKeys(
  database: Database.Database,
  mediaId: number,
  options: { skipMissingTables?: boolean } = {}
): MediaReferenceKey[] {
  const exists = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
  return MEDIA_REFERENCES.filter(({ table, column }) => {
    if (options.skipMissingTables && exists.get(table) === undefined) return false;
    return database.prepare(`SELECT 1 FROM "${table}" WHERE "${column}" = ? LIMIT 1`).get(mediaId) !== undefined;
  }).map(({ key }) => key);
}

/** SQL-условие «на строку media с этим выражением id никто не ссылается» — для запросов очистки */
export function unreferencedMediaSql(idExpression: string): string {
  return MEDIA_REFERENCES.map(
    ({ table, column }) => `NOT EXISTS (SELECT 1 FROM "${table}" WHERE "${column}" = ${idExpression})`
  ).join(" AND ");
}

/** Имя защитного триггера места показа */
export function mediaLinkGuardName(table: string, column: string, event: "insert" | "update"): string {
  return `trg_media_link_${table}_${column}_${event}`;
}

/**
 * Защита привязки на уровне базы — для любого писателя, в том числе переходов, сценариев и
 * соседнего процесса: привязать изображение из корзины (trashed_at) нельзя — отказ
 * `media_trashed`, ничего не записано; привязка снимает пометку «не используется» (orphaned_at)
 * тем же оператором, поэтому пауза перед очисткой отсчитывается заново, когда изображение снова
 * отвяжут.
 *
 * Триггеры строятся из реестра при каждой инициализации и сверяются по тексту: нет — создаётся,
 * текст расходится с кодом (тело поменяли, или базу открывал другой код — например, `next dev`
 * во время правки) — пересоздаётся. Совпадает — ничего не пишется, повторный запуск базу не меняет.
 * Сверка и пересоздание — под одной блокировкой записи: несколько процессов, открывших базу разом,
 * не столкнутся.
 */
export function ensureMediaLinkGuards(database: Database.Database): void {
  const expected = expectedMediaLinkGuards();
  const stored = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?");
  const stale = () => expected.filter(({ name, sql }) => (stored.get(name) as { sql: string } | undefined)?.sql !== sql);
  if (stale().length === 0) return;
  database
    .transaction(() => {
      for (const { name, sql } of stale()) {
        database.exec(`DROP TRIGGER IF EXISTS ${name}`);
        database.exec(sql);
      }
    })
    .immediate();
}

/** Определения защитных триггеров — точно в том виде, в каком SQLite хранит их в sqlite_master */
export function expectedMediaLinkGuards(): { name: string; sql: string }[] {
  return MEDIA_REFERENCES.flatMap(({ table, column }) => {
    const body = `
BEGIN
  SELECT RAISE(ABORT, '${MEDIA_TRASHED_ERROR}')
    WHERE EXISTS (SELECT 1 FROM media WHERE id = NEW."${column}" AND trashed_at IS NOT NULL);
  UPDATE media SET orphaned_at = NULL WHERE id = NEW."${column}" AND orphaned_at IS NOT NULL;
END`;
    const insert = mediaLinkGuardName(table, column, "insert");
    const update = mediaLinkGuardName(table, column, "update");
    return [
      { name: insert, sql: `CREATE TRIGGER ${insert}\nBEFORE INSERT ON "${table}"\nWHEN NEW."${column}" IS NOT NULL${body}` },
      {
        name: update,
        sql: `CREATE TRIGGER ${update}\nBEFORE UPDATE OF "${column}" ON "${table}"\nWHEN NEW."${column}" IS NOT NULL AND NEW."${column}" IS NOT OLD."${column}"${body}`,
      },
    ];
  });
}
