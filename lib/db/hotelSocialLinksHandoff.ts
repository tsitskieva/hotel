import type Database from "better-sqlite3";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { parseSocialUrl } from "@/lib/socialLinkFields";

/**
 * Одноразовый перенос прежнего поля «страница ВКонтакте» (hotel_contacts.vk_url) в список соцсетей (hotel_social_links).
 * Вызывается из lib/db.ts при каждом открытии базы и, как соседние переносы, НЕ ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'social_links' в legacy_handoff:
 * - метка есть — функция выходит, прежнее поле не читается НИКОГДА: удалил владелец соцсеть — она не вернётся при
 *   следующем открытии базы, даже если колонка vk_url ещё хранит ссылку;
 * - метки нет — одной транзакцией BEGIN IMMEDIATE (метка перепроверяется под блокировкой: базу разом открывают воркеры
 *   сборки): непустое vk_url, проходящее проверку для ВКонтакте, становится первой записью списка («ВКонтакте»), затем
 *   ставится метка. Если список уже не пуст (его завели до переноса) — он не трогается, метка просто ставится. Ссылка, не
 *   прошедшая проверку, не переносится и не удаляется: остаётся в колонке, в журнал уходит ошибка, метка ставится.
 *
 * Колонка vk_url НЕ УДАЛЯЕТСЯ и не обнуляется (не разрушительный перенос), но после метки её не читает ничто на сайте.
 * Telegram и WhatsApp для связи в соцсети НЕ переносятся: Telegram отеля для личной связи может отличаться от канала.
 */

const MARKER_KEY = "social_links";

export function socialLinksSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

export function handoffSocialLinks(database: Database.Database): void {
  if (socialLinksSwitched(database)) return;

  const outcome = database
    .transaction((): { moved: boolean; problem?: string } | null => {
      if (socialLinksSwitched(database)) return null;
      const hasContacts = !!database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hotel_contacts'").get();
      const legacy = hasContacts
        ? ((database.prepare("SELECT vk_url FROM hotel_contacts WHERE id = 1").pluck().get() as string | null | undefined) ?? null)
        : null;
      const existing = (database.prepare("SELECT COUNT(*) FROM hotel_social_links").pluck().get() as number) > 0;
      let moved = false;
      let problem: string | undefined;
      if (legacy && legacy.trim() !== "" && !existing) {
        const parsed = parseSocialUrl("vk", legacy);
        if (parsed.ok) {
          database.prepare("INSERT INTO hotel_social_links (platform, url, sort_order) VALUES ('vk', ?, 0)").run(parsed.value);
          database
            .prepare("INSERT INTO hotel_social_links_state (id, revision) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET revision = revision + 1")
            .run();
          moved = true;
        } else {
          problem = `прежняя ссылка ВКонтакте «${legacy}» не прошла проверку: ${parsed.error}`;
        }
      }
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString(), moved, ...(problem ? { problem } : {}) });
      return { moved, problem };
    })
    .immediate();

  if (!outcome) return;
  if (outcome.problem) {
    console.error(`[social] ${outcome.problem}. Ссылка осталась в hotel_contacts.vk_url, в список не перенесена — добавьте её в админке.`);
  } else if (outcome.moved) {
    console.info("[social] страница ВКонтакте перенесена из hotel_contacts.vk_url в список соцсетей");
  }
}
