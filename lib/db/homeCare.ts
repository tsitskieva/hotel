import { db } from "@/lib/db";
import { HOME_CARE_BLOCK, HOME_CARE_LIMITS, normalizeText, type HomeCareInput } from "@/lib/homeCareFields";
import { getPublicServiceIndex } from "@/lib/homeCareVisibility";
import { normalizeAlt } from "@/lib/serviceMedia";

/**
 * «Сервис и забота» на главной: хранение и запись (экран «Услуги → На главной»). Настройки блока —
 * строка home_care_block, состав, порядок и свой текст пунктов — строки showcase_placements
 * (block = 'home_care'); модель — комментарии в lib/db/schema.sql. Первое наполнение — переход из
 * конфига (lib/db/homeCareHandoff.ts), дальше пишет только saveHomeCare.
 *
 * Читатель сайта — lib/homeCare.ts. Контекст /services и форму заявки запись не трогает: таблицу
 * services она не пишет вовсе.
 */

export interface HomeCareRow {
  version: string;
  enabled: boolean;
  eyebrow: string | null;
  heading: string | null;
  intro: string | null;
  mediaId: number | null;
  mediaPath: string | null;
  mediaFocal: string | null;
  mediaAlt: string | null;
}

export interface HomeCarePlacement {
  serviceId: string;
  teaser: string | null;
  /** Скрыто с главной временно: размещение хранится, сайт карточку не рисует */
  hidden: boolean;
}

interface BlockSql {
  enabled: number;
  eyebrow: string | null;
  heading: string | null;
  intro: string | null;
  media_id: number | null;
  media_alt: string | null;
  revision: number;
  path: string | null;
  focal: string | null;
}

/** Настройки блока; строки нет — null (до перехода из конфига) */
export function readHomeCareRow(): HomeCareRow | null {
  const row = db
    .prepare(
      `SELECT b.enabled, b.eyebrow, b.heading, b.intro, b.media_id, b.media_alt, b.revision, m.path, m.focal
       FROM home_care_block b LEFT JOIN media m ON m.id = b.media_id WHERE b.id = 1`
    )
    .get() as BlockSql | undefined;
  if (!row) return null;
  return {
    version: String(row.revision),
    enabled: row.enabled === 1,
    eyebrow: row.eyebrow,
    heading: row.heading,
    intro: row.intro,
    mediaId: row.media_id,
    mediaPath: row.path,
    mediaFocal: row.focal,
    mediaAlt: row.media_alt,
  };
}

/** Размещения блока по порядку — все сохранённые, включая недоступные гостю услуги */
export function listHomeCarePlacements(): HomeCarePlacement[] {
  return (
    db
      .prepare("SELECT service_id, teaser, hidden FROM showcase_placements WHERE block = ? AND service_id IS NOT NULL ORDER BY sort_order, id")
      .all(HOME_CARE_BLOCK) as { service_id: string; teaser: string | null; hidden: number }[]
  ).map((row) => ({ serviceId: row.service_id, teaser: row.teaser, hidden: row.hidden === 1 }));
}

export type HomeCareSaveResult =
  | { ok: true; version: string }
  /** Блок изменили после открытия страницы (другая вкладка) */
  | { ok: false; error: "stale" }
  | { ok: false; error: "too_many"; count: number }
  | { ok: false; error: "duplicate"; id: string }
  | { ok: false; error: "not_found"; id: string }
  /** Новую услугу гость сейчас не видит — добавить на главную можно только видимую; reason — слова владельца */
  | { ok: false; error: "unavailable"; id: string }
  | { ok: false; error: "media_missing" | "media_trashed"; mediaId: number }
  | { ok: false; error: "text_too_long"; field: "eyebrow" | "heading" | "intro" | "teaser" | "alt"; id?: string };

/**
 * Весь черновик экрана — одна операция под BEGIN IMMEDIATE: версия строки сверяется с той, что видела
 * вкладка (`expectedVersion`; строки ещё нет — пустая), затем проверяется состав (не больше 4, без
 * повторов, услуги есть; НОВАЯ услуга должна быть видна гостю — уже стоящая на месте недоступная
 * остаётся и возвращается на сайт, когда её вернут), фото (есть и не в корзине), длины текстов; затем
 * пишутся настройки, места 0..N−1 и свой текст пунктов. Любой отказ не пишет ничего. Показ без
 * заголовка или фото — не отказ: неполный блок хранится, на сайт не попадает (причина — на экране).
 * Скрытие карточки (`hidden`) — часть той же записи: скрытая остаётся на своём месте со своим текстом и занимает место в
 * лимите; признак, который не прислали, сохраняется прежним. Услуги (public_visible, места в блоках, is_active) запись не меняет.
 */
export function saveHomeCare(input: HomeCareInput, expectedVersion: string): HomeCareSaveResult {
  return db
    .transaction((): HomeCareSaveResult => {
      const current = db.prepare("SELECT revision, media_id FROM home_care_block WHERE id = 1").get() as
        | { revision: number; media_id: number | null }
        | undefined;
      if ((current ? String(current.revision) : "") !== expectedVersion) return { ok: false, error: "stale" };

      const eyebrow = normalizeText(input.eyebrow);
      const heading = normalizeText(input.heading);
      const intro = normalizeText(input.intro);
      if (eyebrow && eyebrow.length > HOME_CARE_LIMITS.eyebrow) return { ok: false, error: "text_too_long", field: "eyebrow" };
      if (heading && heading.length > HOME_CARE_LIMITS.heading) return { ok: false, error: "text_too_long", field: "heading" };
      if (intro && intro.length > HOME_CARE_LIMITS.intro) return { ok: false, error: "text_too_long", field: "intro" };

      if (input.items.length > HOME_CARE_LIMITS.itemsMax) return { ok: false, error: "too_many", count: input.items.length };
      const stored = listHomeCarePlacements();
      const placed = new Set(stored.map((placement) => placement.serviceId));
      const storedHidden = new Map(stored.map((placement) => [placement.serviceId, placement.hidden]));
      const seen = new Set<string>();
      let visible: ReturnType<typeof getPublicServiceIndex> | null = null;
      for (const item of input.items) {
        if (seen.has(item.serviceId)) return { ok: false, error: "duplicate", id: item.serviceId };
        seen.add(item.serviceId);
        if (!db.prepare("SELECT 1 FROM services WHERE id = ?").get(item.serviceId)) return { ok: false, error: "not_found", id: item.serviceId };
        const teaser = normalizeText(item.teaser);
        if (teaser && teaser.length > HOME_CARE_LIMITS.teaser) return { ok: false, error: "text_too_long", field: "teaser", id: item.serviceId };
        if (!placed.has(item.serviceId)) {
          visible ??= getPublicServiceIndex();
          if (!visible.has(item.serviceId)) return { ok: false, error: "unavailable", id: item.serviceId };
        }
      }

      const photo = input.photo;
      const alt = normalizeAlt(photo?.alt);
      if (alt && alt.length > HOME_CARE_LIMITS.alt) return { ok: false, error: "text_too_long", field: "alt" };
      if (photo && photo.mediaId !== current?.media_id) {
        const media = db.prepare("SELECT trashed_at FROM media WHERE id = ?").get(photo.mediaId) as { trashed_at: string | null } | undefined;
        if (!media) return { ok: false, error: "media_missing", mediaId: photo.mediaId };
        if (media.trashed_at !== null) return { ok: false, error: "media_trashed", mediaId: photo.mediaId };
      }

      if (!current) db.prepare("INSERT INTO home_care_block (id) VALUES (1)").run();
      db.prepare(
        `UPDATE home_care_block SET enabled = ?, eyebrow = ?, heading = ?, intro = ?, media_id = ?, media_alt = ?,
           revision = revision + 1 WHERE id = 1`
      ).run(input.enabled ? 1 : 0, eyebrow, heading, intro, photo?.mediaId ?? null, photo ? alt : null);

      db.prepare("DELETE FROM showcase_placements WHERE block = ?").run(HOME_CARE_BLOCK);
      const insert = db.prepare("INSERT INTO showcase_placements (block, group_key, service_id, sort_order, teaser, hidden) VALUES (?, '', ?, ?, ?, ?)");
      input.items.forEach((item, index) => {
        const hidden = item.hidden ?? storedHidden.get(item.serviceId) ?? false;
        insert.run(HOME_CARE_BLOCK, item.serviceId, index, normalizeText(item.teaser), hidden ? 1 : 0);
      });

      const version = String((db.prepare("SELECT revision FROM home_care_block WHERE id = 1").get() as { revision: number }).revision);
      return { ok: true, version };
    })
    .immediate();
}
