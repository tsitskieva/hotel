import { db } from "@/lib/db";
import { HOME_LEISURE_MAX } from "@/lib/leisureFields";

/**
 * Блок «Идеи для вашего отдыха» на главной: хранение выбора владельца и запись (экран «Чем заняться → На главной»). Модель —
 * комментарий к home_leisure_block / home_leisure_places в lib/db/schema.sql. Первое наполнение — переход
 * (lib/db/leisureCatalogHandoff.ts), дальше пишет только saveHomeLeisure (и удаление объекта каталога — в своей транзакции,
 * lib/db/leisurePlaces.ts). Читатель сайта — lib/homeLeisure.ts.
 */

export interface HomeLeisureRaw {
  /** Версия блока для проверки устаревшей вкладки; строки блока ещё нет — пустая */
  version: string;
  /** Все сохранённые объекты по порядку, включая скрытые */
  placeIds: string[];
}

export function readHomeLeisureRaw(): HomeLeisureRaw {
  const block = db.prepare("SELECT revision FROM home_leisure_block WHERE id = 1").get() as { revision: number } | undefined;
  const rows = db.prepare("SELECT place_id FROM home_leisure_places ORDER BY sort_order, place_id").all() as { place_id: string }[];
  return { version: block ? String(block.revision) : "", placeIds: rows.map((row) => row.place_id) };
}

export type HomeLeisureSaveResult =
  | { ok: true; version: string }
  /** Выбор изменили после открытия страницы (другая вкладка, в том числе вернув прежний состав) */
  | { ok: false; error: "stale" }
  | { ok: false; error: "too_many"; count: number }
  | { ok: false; error: "duplicate"; id: string }
  /** Такого объекта нет в каталоге (удалён) */
  | { ok: false; error: "not_found"; id: string }
  /** Новый объект гость сейчас не видит (скрыт) — добавить на главную можно только опубликованный */
  | { ok: false; error: "unavailable"; id: string };

/**
 * Весь выбор — одна операция под BEGIN IMMEDIATE: версия сверяется с той, что видела вкладка, затем проверяются состав (не
 * больше трёх, без повторов, объекты есть в каталоге; НОВЫЙ объект должен быть опубликован, уже выбранный скрытый остаётся на
 * своём месте и вернётся на сайт вместе с публикацией) и записывается новый порядок 0..N−1; версия растёт на единицу.
 * Любой отказ не пишет ничего. Пустой список — допустимый выбор: блок на главной скрыт.
 */
export function saveHomeLeisure(ids: string[], expectedVersion: string): HomeLeisureSaveResult {
  return db
    .transaction((): HomeLeisureSaveResult => {
      const current = db.prepare("SELECT revision FROM home_leisure_block WHERE id = 1").get() as { revision: number } | undefined;
      if ((current ? String(current.revision) : "") !== expectedVersion) return { ok: false, error: "stale" };

      if (ids.length > HOME_LEISURE_MAX) return { ok: false, error: "too_many", count: ids.length };
      const placed = new Set((db.prepare("SELECT place_id FROM home_leisure_places").all() as { place_id: string }[]).map((row) => row.place_id));
      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) return { ok: false, error: "duplicate", id };
        seen.add(id);
        const place = db.prepare("SELECT is_published FROM leisure_places WHERE id = ?").get(id) as { is_published: number } | undefined;
        if (!place) return { ok: false, error: "not_found", id };
        if (!placed.has(id) && place.is_published !== 1) return { ok: false, error: "unavailable", id };
      }

      if (current) db.prepare("UPDATE home_leisure_block SET revision = revision + 1 WHERE id = 1").run();
      else db.prepare("INSERT INTO home_leisure_block (id, revision) VALUES (1, 1)").run();

      db.prepare("DELETE FROM home_leisure_places").run();
      const insert = db.prepare("INSERT INTO home_leisure_places (place_id, sort_order) VALUES (?, ?)");
      ids.forEach((id, index) => insert.run(id, index));

      const version = String((db.prepare("SELECT revision FROM home_leisure_block WHERE id = 1").get() as { revision: number }).revision);
      return { ok: true, version };
    })
    .immediate();
}
