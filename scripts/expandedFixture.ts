import type Database from "better-sqlite3";

/**
 * Фикстура сценариев (C8): у услуги — всё обязательное содержимое расширенной страницы и промо
 * (тексты, фото первого экрана — первая строка media, два пункта с фото). Представление и показ не меняет:
 * сценарии C3–C6, которые показывают услугу расширенной ради лимита, гонки или смены представлений,
 * с C8 показывают готовую — неготовую запись не пропускает (lib/serviceExpanded.ts).
 * Повторный вызов ничего не дублирует.
 */
export function fillExpandedContent(db: Database.Database, id: string): void {
  db.prepare(
    `UPDATE services SET page_intro = 'Вводный текст', about_heading = 'Об услуге', about_text = 'Описание',
       features_heading = 'Что входит', promo_teaser = 'Текст промо' WHERE id = ?`
  ).run(id);
  const media = db.prepare("SELECT id FROM media ORDER BY id LIMIT 1").get() as { id: number };
  db.prepare("INSERT OR IGNORE INTO service_page_media (service_id, slot, media_id, sort_order) VALUES (?, 'hero', ?, 0)").run(id, media.id);
  // Фото пункта обязательно для показа (C8, доработка вида): каждому пункту — то же фото
  const insert = db.prepare("INSERT OR IGNORE INTO service_features (service_id, sort_order, title, description, media_id) VALUES (?, ?, ?, ?, ?)");
  insert.run(id, 0, "Пункт 1", "Описание пункта 1", media.id);
  insert.run(id, 1, "Пункт 2", "Описание пункта 2", media.id);
}
