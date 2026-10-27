import type Database from "better-sqlite3";
import {
  LEISURE_FACTS_MAX,
  LEISURE_PLACES_MAX,
  creditIsEmpty,
  creditProblems,
  isLeisureCategory,
  leisureDraftOf,
  leisureInvalid,
  leisureMissing,
  seedFactToRecord,
  type LeisureDraft,
} from "@/lib/leisureFields";
import type {
  LeisureCardLink,
  LeisureCategoryKey,
  LeisureCredit,
  LeisureCtaKind,
  LeisureFactRecord,
  LeisureKind,
  LeisureOrigin,
  LeisurePlaceRecord,
  LeisureSeed,
} from "@/types/leisure";

/**
 * Каталог «Чем заняться»: чтение и запись (таблицы — lib/db/schema.sql). Соединение — параметр: модуль не импортирует
 * `@/lib/db`, им пользуется и переход при открытии базы (lib/db/leisureCatalogHandoff.ts), и серверная обёртка
 * (lib/leisurePlaces.ts), и проверки на временных базах. Единственный писатель каталога; сайт читает через lib/leisure.ts.
 *
 * Каждая запись — одна операция под BEGIN IMMEDIATE: версия сверяется с той, что видела вкладка (`expectedRevision` у объекта,
 * `expectedCatalogVersion` у состава и порядка), затем проверяется итоговое состояние; любой отказ не пишет ничего. Версии —
 * монотонные счётчики: вернувшийся к прежнему виду объект или порядок не делает устаревшую вкладку актуальной.
 */

type Db = Database.Database;

/** Разделы сайта, на страницы которых может вести карточка (проверка — на сайте: страница должна существовать и быть доступной) */
export const LEISURE_LINK_SECTIONS = ["restaurant", "services", "rooms", "about", "guests", "contacts"] as const;

// ── Чтение ────────────────────────────────────────────────────────────────────────────────

interface PlaceRow {
  id: string;
  kind: LeisureKind;
  origin: LeisureOrigin;
  title: string;
  summary: string;
  description: string;
  note: string;
  primary_category: LeisureCategoryKey;
  lat: number | null;
  lng: number | null;
  card_link_kind: "section" | "service" | null;
  card_link_ref: string | null;
  cta_kind: LeisureCtaKind;
  is_published: number;
  sort_order: number;
  revision: number;
}

interface FactRow {
  place_id: string;
  type: LeisureFactRecord["type"];
  placement: LeisureFactRecord["placement"];
  text: string;
  minutes: number | null;
  minutes_max: number | null;
  mode: LeisureFactRecord["mode"];
  approx: number;
}

interface PhotoRow {
  place_id: string;
  media_id: number;
  alt: string | null;
  path: string;
  focal: string | null;
  author: string | null;
  license: string | null;
  license_url: string | null;
  source_url: string | null;
  changes: string | null;
}

export function readCatalogVersion(database: Db): string {
  const row = database.prepare("SELECT revision FROM leisure_catalog WHERE id = 1").get() as { revision: number } | undefined;
  return row ? String(row.revision) : "";
}

function cardLinkOf(row: PlaceRow): LeisureCardLink | null {
  if (row.card_link_kind === "section" && row.card_link_ref) return { kind: "section", key: row.card_link_ref as never };
  if (row.card_link_kind === "service" && row.card_link_ref) return { kind: "service", id: row.card_link_ref };
  return null;
}

/** Все объекты по порядку каталога (опубликованные и скрытые), с фактами, фото и авторством */
export function readPlaceRecords(database: Db): LeisurePlaceRecord[] {
  const places = database.prepare("SELECT * FROM leisure_places ORDER BY sort_order, id").all() as PlaceRow[];
  if (places.length === 0) return [];
  const extras = new Map<string, LeisureCategoryKey[]>();
  for (const row of database.prepare("SELECT place_id, category_key FROM leisure_place_categories ORDER BY rowid").all() as { place_id: string; category_key: string }[]) {
    if (isLeisureCategory(row.category_key)) extras.set(row.place_id, [...(extras.get(row.place_id) ?? []), row.category_key]);
  }
  const facts = new Map<string, LeisureFactRecord[]>();
  for (const row of database.prepare("SELECT * FROM leisure_place_facts ORDER BY place_id, position").all() as FactRow[]) {
    const list = facts.get(row.place_id) ?? [];
    list.push({
      type: row.type,
      placement: row.placement,
      text: row.text,
      minutes: row.minutes,
      minutesMax: row.minutes_max,
      mode: row.mode,
      approx: row.approx === 1,
    });
    facts.set(row.place_id, list);
  }
  const photos = new Map<string, LeisurePlaceRecord["photos"]>();
  for (const row of database
    .prepare(
      `SELECT p.place_id, p.media_id, p.alt, m.path, m.focal, c.author, c.license, c.license_url, c.source_url, c.changes
       FROM leisure_place_media p
       JOIN media m ON m.id = p.media_id
       LEFT JOIN media_credits c ON c.media_id = p.media_id
       ORDER BY p.place_id, p.position`
    )
    .all() as PhotoRow[]) {
    const list = photos.get(row.place_id) ?? [];
    list.push({
      mediaId: row.media_id,
      path: row.path,
      alt: row.alt,
      focal: row.focal,
      credit: row.author
        ? { author: row.author, license: row.license ?? "", licenseUrl: row.license_url ?? "", sourceUrl: row.source_url ?? "", changes: row.changes ?? "" }
        : null,
    });
    photos.set(row.place_id, list);
  }
  return places.map((row) => ({
    id: row.id,
    kind: row.kind,
    origin: row.origin,
    title: row.title,
    summary: row.summary,
    description: row.description,
    note: row.note,
    primaryCategory: row.primary_category,
    extraCategories: extras.get(row.id) ?? [],
    coordinates: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
    cardLink: cardLinkOf(row),
    cta: row.cta_kind,
    facts: facts.get(row.id) ?? [],
    photos: photos.get(row.id) ?? [],
    published: row.is_published === 1,
    sortOrder: row.sort_order,
    revision: row.revision,
  }));
}

export function readPlaceRecord(database: Db, id: string): LeisurePlaceRecord | null {
  return readPlaceRecords(database).find((place) => place.id === id) ?? null;
}

// ── Запись ────────────────────────────────────────────────────────────────────────────────

/** Что владелец сохраняет за один раз: весь черновик объекта, фото — списком связей, авторство — по файлам */
export interface LeisurePlacePatch {
  kind: LeisureKind;
  title: string;
  summary: string;
  description: string;
  note: string;
  primaryCategory: LeisureCategoryKey;
  extraCategories: LeisureCategoryKey[];
  coordinates: { lat: number; lng: number } | null;
  cardLink: LeisureCardLink | null;
  cta: LeisureCtaKind;
  facts: LeisureFactRecord[];
  photos: { mediaId: number; alt: string | null }[];
  /** Авторство файлов из `photos`; null/пусто — убрать. Файла нет в списке — запись игнорируется */
  credits: { mediaId: number; credit: LeisureCredit | null }[];
  published: boolean;
}

export type LeisureWriteError =
  | { ok: false; error: "stale" }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "invalid"; problems: string[] }
  /** Публикация неполного объекта: ничего не записано; `missing` — что дописать */
  | { ok: false; error: "incomplete"; missing: string[] }
  /** Массовая публикация: хотя бы один объект неполон — ничего не записано; `places` — каждый неполный с недостающим */
  | { ok: false; error: "incomplete_places"; places: { id: string; title: string; missing: string[] }[] }
  | { ok: false; error: "media_missing" | "media_trashed" | "media_duplicate"; mediaId: number }
  | { ok: false; error: "link_invalid" }
  | { ok: false; error: "too_many_places" }
  | { ok: false; error: "order_mismatch" };

export type UpdatePlaceResult = { ok: true; revision: number } | LeisureWriteError;
export type CreatePlaceResult = { ok: true; id: string; catalogVersion: string } | LeisureWriteError;
export type DeletePlaceResult = { ok: true; catalogVersion: string; removedFromHome: boolean } | LeisureWriteError;
export type ReorderResult = { ok: true; catalogVersion: string } | LeisureWriteError;
export type SetPublishedResult = { ok: true; changed: { id: string; revision: number }[]; unchanged: number } | LeisureWriteError;

const toDraft = (patch: LeisurePlacePatch): LeisureDraft => ({
  kind: patch.kind,
  title: patch.title.trim(),
  summary: patch.summary.trim(),
  description: patch.description.trim(),
  note: patch.note.trim(),
  primaryCategory: patch.primaryCategory,
  extraCategories: patch.extraCategories,
  coordinates: patch.coordinates,
  cardLink: patch.cardLink,
  cta: patch.cta,
  facts: patch.facts,
  photoCount: patch.photos.length,
  published: patch.published,
});

function bumpCatalog(database: Db): string {
  database.prepare("INSERT INTO leisure_catalog (id, revision) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET revision = revision + 1").run();
  return readCatalogVersion(database);
}

function writeChildren(database: Db, id: string, patch: LeisurePlacePatch): void {
  database.prepare("DELETE FROM leisure_place_categories WHERE place_id = ?").run(id);
  const category = database.prepare("INSERT INTO leisure_place_categories (place_id, category_key) VALUES (?, ?)");
  for (const key of patch.extraCategories) category.run(id, key);

  database.prepare("DELETE FROM leisure_place_facts WHERE place_id = ?").run(id);
  const fact = database.prepare(
    "INSERT INTO leisure_place_facts (place_id, position, type, placement, text, minutes, minutes_max, mode, approx) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  patch.facts.forEach((f, index) =>
    fact.run(id, index, f.type, f.placement, f.type === "travel" ? "" : f.text.trim(), f.type === "travel" ? f.minutes : null, f.type === "travel" ? f.minutesMax : null, f.type === "travel" ? f.mode : null, f.type === "travel" && f.approx ? 1 : 0)
  );

  database.prepare("DELETE FROM leisure_place_media WHERE place_id = ?").run(id);
  const photo = database.prepare("INSERT INTO leisure_place_media (place_id, media_id, position, alt) VALUES (?, ?, ?, ?)");
  patch.photos.forEach((p, index) => photo.run(id, p.mediaId, index, (p.alt ?? "").trim() || null));

  const inList = new Set(patch.photos.map((p) => p.mediaId));
  for (const { mediaId, credit } of patch.credits) {
    if (!inList.has(mediaId)) continue;
    if (!credit || creditIsEmpty(credit)) database.prepare("DELETE FROM media_credits WHERE media_id = ?").run(mediaId);
    else writeCredit(database, mediaId, credit);
  }
}

export function writeCredit(database: Db, mediaId: number, credit: LeisureCredit): void {
  database
    .prepare(
      `INSERT INTO media_credits (media_id, author, license, license_url, source_url, changes) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (media_id) DO UPDATE SET author = excluded.author, license = excluded.license, license_url = excluded.license_url,
         source_url = excluded.source_url, changes = excluded.changes`
    )
    .run(mediaId, credit.author.trim(), credit.license.trim(), credit.licenseUrl.trim(), credit.sourceUrl.trim(), credit.changes.trim());
}

/** Файлы фото: есть, не повторяются, не в корзине. Корзину ловит и защитный триггер базы — здесь отказ с понятной причиной */
function mediaProblem(database: Db, patch: LeisurePlacePatch): LeisureWriteError | null {
  const seen = new Set<number>();
  for (const { mediaId } of patch.photos) {
    if (seen.has(mediaId)) return { ok: false, error: "media_duplicate", mediaId };
    seen.add(mediaId);
    const row = database.prepare("SELECT trashed_at FROM media WHERE id = ?").get(mediaId) as { trashed_at: string | null } | undefined;
    if (!row) return { ok: false, error: "media_missing", mediaId };
    if (row.trashed_at !== null) return { ok: false, error: "media_trashed", mediaId };
  }
  return null;
}

function linkProblem(database: Db, link: LeisureCardLink | null): boolean {
  if (!link) return false;
  if (link.kind === "section") return !(LEISURE_LINK_SECTIONS as readonly string[]).includes(link.key);
  return database.prepare("SELECT 1 FROM services WHERE id = ?").get(link.id) === undefined;
}

/**
 * Весь черновик объекта одной записью. Неполный объект с `published = false` сохраняется (скрытый, с перечнем недостающего
 * на экране); `published = true` у неполного — отказ `incomplete` без записи, а прежнее состояние опубликованного объекта
 * не меняется. Фото, порядок фото, авторство, тексты, факты и показ — всё в одной транзакции.
 */
export function updatePlace(database: Db, id: string, patch: LeisurePlacePatch, expectedRevision: number): UpdatePlaceResult {
  return database
    .transaction((): UpdatePlaceResult => {
      const current = database.prepare("SELECT revision FROM leisure_places WHERE id = ?").get(id) as { revision: number } | undefined;
      if (!current) return { ok: false, error: "not_found" };
      if (current.revision !== expectedRevision) return { ok: false, error: "stale" };

      const draft = toDraft(patch);
      const problems = [...leisureInvalid(draft), ...patch.credits.flatMap((c) => creditProblems(c.credit))];
      if (patch.facts.length > LEISURE_FACTS_MAX) problems.push(`фактов не больше ${LEISURE_FACTS_MAX}`);
      if (problems.length > 0) return { ok: false, error: "invalid", problems };
      const media = mediaProblem(database, patch);
      if (media) return media;
      if (linkProblem(database, patch.cardLink)) return { ok: false, error: "link_invalid" };
      if (patch.published) {
        const missing = leisureMissing(draft);
        if (missing.length > 0) return { ok: false, error: "incomplete", missing };
      }

      database
        .prepare(
          `UPDATE leisure_places SET kind = ?, title = ?, summary = ?, description = ?, note = ?, primary_category = ?, lat = ?, lng = ?,
             card_link_kind = ?, card_link_ref = ?, cta_kind = ?, is_published = ?, revision = revision + 1, updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(
          patch.kind,
          draft.title,
          draft.summary,
          draft.description,
          draft.note,
          patch.primaryCategory,
          patch.coordinates?.lat ?? null,
          patch.coordinates?.lng ?? null,
          patch.cardLink ? patch.cardLink.kind : null,
          patch.cardLink ? (patch.cardLink.kind === "section" ? patch.cardLink.key : patch.cardLink.id) : null,
          patch.cta,
          patch.published ? 1 : 0,
          id
        );
      writeChildren(database, id, patch);
      return { ok: true, revision: expectedRevision + 1 };
    })
    .immediate();
}

/** Новый объект — скрытый черновик в конце каталога: название, тип и основная категория; остальное владелец допишет в редакторе */
export function createPlace(
  database: Db,
  input: { title: string; kind: LeisureKind; primaryCategory: LeisureCategoryKey },
  expectedCatalogVersion: string,
  newId: () => string
): CreatePlaceResult {
  return database
    .transaction((): CreatePlaceResult => {
      if (readCatalogVersion(database) !== expectedCatalogVersion) return { ok: false, error: "stale" };
      const title = input.title.trim();
      const problems = leisureInvalid({
        kind: input.kind,
        title,
        summary: "",
        description: "",
        note: "",
        primaryCategory: input.primaryCategory,
        extraCategories: [],
        coordinates: null,
        cardLink: null,
        cta: "none",
        facts: [],
        photoCount: 0,
        published: false,
      });
      if (!title) problems.push("название: нужно название объекта");
      if (problems.length > 0) return { ok: false, error: "invalid", problems };
      const total = (database.prepare("SELECT COUNT(*) AS n FROM leisure_places").get() as { n: number }).n;
      if (total >= LEISURE_PLACES_MAX) return { ok: false, error: "too_many_places" };
      let id = newId();
      while (database.prepare("SELECT 1 FROM leisure_places WHERE id = ?").get(id)) id = newId();
      const order = (database.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM leisure_places").get() as { n: number }).n;
      database
        .prepare("INSERT INTO leisure_places (id, kind, origin, title, primary_category, is_published, sort_order) VALUES (?, ?, 'owner', ?, ?, 0, ?)")
        .run(id, input.kind, title, input.primaryCategory, order);
      return { ok: true, id, catalogVersion: bumpCatalog(database) };
    })
    .immediate();
}

/**
 * Удаление объекта. Из выбора главной он убирается в той же транзакции (остальные сохраняют порядок, версия выбора растёт);
 * файлы фото остаются в `media` и уходят через обычную очистку неиспользуемого.
 */
export function deletePlace(database: Db, id: string, expectedRevision: number): DeletePlaceResult {
  return database
    .transaction((): DeletePlaceResult => {
      const current = database.prepare("SELECT revision FROM leisure_places WHERE id = ?").get(id) as { revision: number } | undefined;
      if (!current) return { ok: false, error: "not_found" };
      if (current.revision !== expectedRevision) return { ok: false, error: "stale" };

      const removed = database.prepare("DELETE FROM home_leisure_places WHERE place_id = ?").run(id).changes > 0;
      if (removed) {
        const rest = database.prepare("SELECT place_id FROM home_leisure_places ORDER BY sort_order, place_id").all() as { place_id: string }[];
        const update = database.prepare("UPDATE home_leisure_places SET sort_order = ? WHERE place_id = ?");
        rest.forEach((row, index) => update.run(index, row.place_id));
        database.prepare("UPDATE home_leisure_block SET revision = revision + 1 WHERE id = 1").run();
      }
      database.prepare("DELETE FROM leisure_places WHERE id = ?").run(id);
      return { ok: true, catalogVersion: bumpCatalog(database), removedFromHome: removed };
    })
    .immediate();
}

/** Порядок каталога: полный список id; состав изменился с тех пор, как вкладка его видела, — отказ */
export function reorderPlaces(database: Db, ids: string[], expectedCatalogVersion: string): ReorderResult {
  return database
    .transaction((): ReorderResult => {
      if (readCatalogVersion(database) !== expectedCatalogVersion) return { ok: false, error: "stale" };
      const all = (database.prepare("SELECT id FROM leisure_places").all() as { id: string }[]).map((row) => row.id);
      const same = ids.length === all.length && new Set(ids).size === ids.length && ids.every((id) => all.includes(id));
      if (!same) return { ok: false, error: "order_mismatch" };
      const update = database.prepare("UPDATE leisure_places SET sort_order = ? WHERE id = ?");
      ids.forEach((id, index) => update.run(index, id));
      return { ok: true, catalogVersion: bumpCatalog(database) };
    })
    .immediate();
}

/**
 * Показ объектов на сайте — только `is_published`, остальное не трогается: тексты, фото, порядок каталога, выбор главной и
 * настройки размещения остаются как были (скрытый объект из выбора главной не убирается — сайт просто не показывает его,
 * пока он скрыт). Одна транзакция на весь список: версии всех объектов сверяются (`stale` — ничего не записано);
 * публикуются только объекты, которые ещё не опубликованы, и каждый проходит ту же проверку готовности, что и редактор
 * (`leisureMissing`) — если неполон хотя бы один, не записывается никто (`incomplete_places`). Объекты, уже находящиеся в
 * нужном состоянии, не меняются и версию не растят. Лимитов на число показанных у каталога нет.
 */
export function setPlacesPublished(database: Db, entries: { id: string; expectedRevision: number }[], published: boolean): SetPublishedResult {
  return database
    .transaction((): SetPublishedResult => {
      if (new Set(entries.map((entry) => entry.id)).size !== entries.length) return { ok: false, error: "invalid", problems: ["объект указан дважды"] };
      const records = new Map(readPlaceRecords(database).map((record) => [record.id, record]));
      for (const entry of entries) {
        const record = records.get(entry.id);
        if (!record) return { ok: false, error: "not_found" };
        if (record.revision !== entry.expectedRevision) return { ok: false, error: "stale" };
      }
      const targets = entries.map((entry) => records.get(entry.id)!).filter((record) => record.published !== published);
      if (published) {
        const incomplete = targets.flatMap((record) => {
          const missing = leisureMissing(leisureDraftOf(record));
          return missing.length > 0 ? [{ id: record.id, title: record.title || "Без названия", missing }] : [];
        });
        if (incomplete.length > 0) return { ok: false, error: "incomplete_places", places: incomplete };
      }
      const update = database.prepare("UPDATE leisure_places SET is_published = ?, revision = revision + 1, updated_at = datetime('now') WHERE id = ?");
      for (const record of targets) update.run(published ? 1 : 0, record.id);
      return { ok: true, changed: targets.map((record) => ({ id: record.id, revision: record.revision + 1 })), unchanged: entries.length - targets.length };
    })
    .immediate();
}

// ── Перенос (первое наполнение) ─────────────────────────────────────────────────────────────

/** Строка media по ключу ('static_demo', путь): есть — та же, нет — создаётся; точка интереса фото ставится, если её не было */
export function staticMediaId(database: Db, path: string, focal: string | undefined): number {
  const found = database.prepare("SELECT id, focal FROM media WHERE source = 'static_demo' AND path = ?").get(path) as { id: number; focal: string | null } | undefined;
  if (found) {
    if (focal && !found.focal) database.prepare("UPDATE media SET focal = ? WHERE id = ?").run(focal, found.id);
    return found.id;
  }
  return Number(database.prepare("INSERT INTO media (source, path, focal) VALUES ('static_demo', ?, ?)").run(path, focal ?? null).lastInsertRowid);
}

/** Студийный набор — в таблицы каталога; вызывается переходом внутри его транзакции, таблицы к этому моменту пусты */
export function insertSeedCatalog(database: Db, seed: LeisureSeed): void {
  const insertPlace = database.prepare(
    `INSERT INTO leisure_places (id, kind, origin, title, summary, description, note, primary_category, lat, lng, card_link_kind, card_link_ref,
       cta_kind, is_published, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  seed.places.forEach((place, index) => {
    insertPlace.run(
      place.id,
      place.kind,
      place.origin,
      place.title,
      place.summary,
      place.description,
      place.note ?? "",
      place.primaryCategory,
      place.coordinates?.lat ?? null,
      place.coordinates?.lng ?? null,
      place.cardLink ? place.cardLink.kind : null,
      place.cardLink ? (place.cardLink.kind === "section" ? place.cardLink.key : place.cardLink.id) : null,
      place.cta,
      place.published ? 1 : 0,
      index
    );
    const photos: LeisurePlacePatch["photos"] = [];
    const credits: LeisurePlacePatch["credits"] = [];
    for (const photo of place.photos) {
      const mediaId = staticMediaId(database, photo.src, photo.focal);
      photos.push({ mediaId, alt: photo.alt });
      if (photo.credit && !creditIsEmpty(photo.credit)) credits.push({ mediaId, credit: photo.credit });
    }
    writeChildren(database, place.id, {
      kind: place.kind,
      title: place.title,
      summary: place.summary,
      description: place.description,
      note: place.note ?? "",
      primaryCategory: place.primaryCategory,
      extraCategories: place.extraCategories ?? [],
      coordinates: place.coordinates ?? null,
      cardLink: place.cardLink ?? null,
      cta: place.cta,
      facts: (place.facts ?? []).map(seedFactToRecord),
      photos,
      credits,
      published: place.published,
    });
  });
  database.prepare("INSERT INTO leisure_catalog (id, revision) VALUES (1, 0)").run();
}
