import type Database from "better-sqlite3";
import { SOCIAL_LINKS_MAX, isSocialPlatform, type SocialLinkItem } from "@/lib/socialPlatforms";

/**
 * Страницы отеля в соцсетях (таблица hotel_social_links): единственный писатель. Соединение — параметр, модуль НЕ ИМПОРТИРУЕТ
 * `@/lib/db` (как остальные модули записи и переносы при открытии базы). Сайт и админка читают через lib/hotelSocialLinks.ts.
 *
 * Список сохраняется ЦЕЛИКОМ: владелец правит общий черновик (добавляет, меняет ссылки, удаляет, переставляет), и одна явная
 * запись заменяет сохранённый список. Одна транзакция BEGIN IMMEDIATE: версия сверяется с той, с которой открыт экран
 * (`stale` — ничего не пишется, ответ несёт актуальный список), состав проверяется заново (платформа системная, без
 * повторов, не больше числа платформ), порядок — по месту в присланном списке. Тот же список — успех без роста версии.
 * Ссылки сюда приходят уже проверенными (lib/socialLinkFields.ts); запись держит только состав, версию и порядок.
 */

export interface SocialLinksSnapshot {
  items: SocialLinkItem[];
  /** Версия списка; растёт при каждой изменившей записи */
  version: string;
}

export function readSocialLinks(database: Database.Database): SocialLinksSnapshot {
  const rows = database.prepare("SELECT platform, url FROM hotel_social_links ORDER BY sort_order").all() as { platform: string; url: string }[];
  const revision = database.prepare("SELECT revision FROM hotel_social_links_state WHERE id = 1").pluck().get() as number | undefined;
  // Платформы, которых нет в каталоге (запись руками, откат кода), на сайт не попадают
  return {
    items: rows.filter((row) => isSocialPlatform(row.platform)).map((row) => ({ platform: row.platform as SocialLinkItem["platform"], url: row.url })),
    version: String(revision ?? 0),
  };
}

export type SocialLinksWrite =
  | ({ ok: true } & SocialLinksSnapshot)
  | ({ ok: false; error: "stale" | "invalid_items" } & SocialLinksSnapshot);

export function replaceSocialLinks(database: Database.Database, items: readonly SocialLinkItem[], expectedVersion: string): SocialLinksWrite {
  return database
    .transaction((): SocialLinksWrite => {
      const current = readSocialLinks(database);
      if (current.version !== expectedVersion) return { ok: false, error: "stale", ...current };
      const platforms = items.map((item) => item.platform);
      const valid =
        items.length <= SOCIAL_LINKS_MAX &&
        new Set(platforms).size === platforms.length &&
        items.every((item) => isSocialPlatform(item.platform) && item.url.trim() !== "");
      if (!valid) return { ok: false, error: "invalid_items", ...current };
      if (JSON.stringify(items.map((i) => [i.platform, i.url])) === JSON.stringify(current.items.map((i) => [i.platform, i.url]))) {
        return { ok: true, ...current };
      }
      database.prepare("DELETE FROM hotel_social_links").run();
      const insert = database.prepare("INSERT INTO hotel_social_links (platform, url, sort_order) VALUES (?, ?, ?)");
      items.forEach((item, index) => insert.run(item.platform, item.url, index));
      database
        .prepare("INSERT INTO hotel_social_links_state (id, revision) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET revision = revision + 1")
        .run();
      return { ok: true, ...readSocialLinks(database) };
    })
    .immediate();
}
