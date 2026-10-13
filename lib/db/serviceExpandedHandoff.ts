import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { servicePublicMigration } from "@/config/service-public-migration";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";

/**
 * Прежний фиксированный тизер на странице «Услуги» (servicesPage.teaser, «SPA и wellness») — в
 * модель расширенной услуги (C8). С C8 сайт тизер из конфига не читает: промо на странице «Услуги»
 * строится только из расширенных услуг (lib/expandedServices.ts), второго источника нет.
 *
 * Вызывается из lib/db.ts при каждом открытии базы и НЕ ИМПОРТИРУЕТ `@/lib/db` (соединение —
 * параметр). Метка — строка 'service_expanded_legacy' в legacy_handoff, единственный признак
 * перехода: есть — функция выходит, ничего не читая; нет — один раз, одной транзакцией BEGIN
 * IMMEDIATE (метка проверяется повторно под блокировкой):
 * - услуге из карты (config/service-public-migration.ts, legacyTeaserService) — заголовок тизера
 *   в заголовок промо, текст — в текст промо, фото — в фото первого экрана (строка media по ключу
 *   ('static_demo', путь): есть — та же, нет — создаётся; подпись — на связи). Пишется только в
 *   пустое: заполненное владельцем не затирается;
 * - представление, показ на сайте, заявка, updated_at не меняются: это черновик. Чтобы промо и
 *   страница появились, владелец выбирает «Расширенную», дописывает обязательное и показывает;
 * - тизера нет, услуги нет в карте или в базе — переносить некуда: только метка с причиной (текст
 *   остаётся в конфиге и в git, ничего не теряется), открытие базы не падает.
 *
 * Повторный запуск ничего не пишет; правки владельца после перехода не возвращаются.
 */

const MARKER_KEY = "service_expanded_legacy";
const STATIC = "static_demo";

export function handoffServiceExpanded(database: Database.Database): void {
  if (readHandoff(database, MARKER_KEY) !== undefined) return;
  database
    .transaction(() => {
      if (readHandoff(database, MARKER_KEY) !== undefined) return;
      const teaser = siteConfig.servicesPage?.teaser;
      const serviceId = servicePublicMigration.legacyTeaserService;
      if (!teaser || !serviceId) {
        writeHandoff(database, MARKER_KEY, { skipped: "нет тизера или услуги для него" });
        return;
      }
      const row = database.prepare("SELECT promo_title, promo_teaser FROM services WHERE id = ?").get(serviceId) as
        | { promo_title: string | null; promo_teaser: string | null }
        | undefined;
      if (!row) {
        writeHandoff(database, MARKER_KEY, { skipped: `услуги ${serviceId} нет в базе` });
        return;
      }

      const filled: string[] = [];
      if (row.promo_title === null && teaser.heading.trim()) {
        database.prepare("UPDATE services SET promo_title = ? WHERE id = ?").run(teaser.heading.trim(), serviceId);
        filled.push("promo_title");
      }
      if (row.promo_teaser === null && teaser.text?.trim()) {
        database.prepare("UPDATE services SET promo_teaser = ? WHERE id = ?").run(teaser.text.trim(), serviceId);
        filled.push("promo_teaser");
      }
      const hasHero = database.prepare("SELECT 1 FROM service_page_media WHERE service_id = ? AND slot = 'hero'").get(serviceId) !== undefined;
      if (!hasHero && teaser.image?.src) {
        database.prepare("INSERT INTO media (source, path) VALUES (?, ?) ON CONFLICT (source, path) DO NOTHING").run(STATIC, teaser.image.src);
        const media = database.prepare("SELECT id FROM media WHERE source = ? AND path = ?").get(STATIC, teaser.image.src) as { id: number };
        const alt = teaser.image.alt?.trim() ? teaser.image.alt.trim() : null;
        database.prepare("INSERT INTO service_page_media (service_id, slot, media_id, sort_order, alt) VALUES (?, 'hero', ?, 0, ?)").run(serviceId, media.id, alt);
        filled.push("hero");
      }
      writeHandoff(database, MARKER_KEY, { serviceId, filled });
    })
    .immediate();
}
