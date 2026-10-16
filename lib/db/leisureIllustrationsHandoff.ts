import type Database from "better-sqlite3";
import { leisureIllustrationReplacements, leisureSeed } from "@/config/things-to-do.seed";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { staticMediaId, writeCredit } from "@/lib/db/leisurePlaces";

/**
 * Одноразовая замена трёх фото CC BY-SA (Матлас, Сарыкум, Тарки-Тау) на сгенерированные иллюстрации в базах, где каталог «Чем
 * заняться» уже создан. НЕ импортирует `@/lib/db`: соединение — параметр. Метка 'leisure_illustrations' в legacy_handoff.
 *
 * Объект получает новое фото только если его список фото в базе — ровно одно прежнее (static_demo, прежний путь): фото, которые
 * владелец менял, не трогаются. Подпись и «точка интереса» берутся из набора; авторство нового файла — пометка «сгенерированная
 * иллюстрация», сведения о прежнем файле ему не приписываются (прежняя строка media и её авторство остаются у прежнего файла).
 * Версия объекта растёт на 1. Нет объекта (удалён владельцем) — пропуск. Новая база: каталог уже создан с новыми фото, прежних
 * путей нет — только метка. Любая ошибка откатывает всё.
 */
const MARK = "leisure_illustrations";

export function handoffLeisureIllustrations(database: Database.Database): number | null {
  if (readHandoff(database, MARK) !== undefined) return null;
  // Без каталога переходить нечему (метку не ставим: её поставит открытие после создания каталога)
  if (readHandoff(database, "leisure_catalog") === undefined) return null;

  return database
    .transaction((): number => {
      if (readHandoff(database, MARK) !== undefined) return 0;
      let replaced = 0;
      for (const { placeId, from } of leisureIllustrationReplacements) {
        const target = leisureSeed.places.find((place) => place.id === placeId)?.photos[0];
        if (!target) continue;
        const rows = database
          .prepare("SELECT lm.media_id AS id, m.path AS path, m.source AS source FROM leisure_place_media lm JOIN media m ON m.id = lm.media_id WHERE lm.place_id = ?")
          .all(placeId) as { id: number; path: string; source: string }[];
        if (rows.length !== 1 || rows[0]!.source !== "static_demo" || rows[0]!.path !== from) continue;
        const mediaId = staticMediaId(database, target.src, target.focal);
        database.prepare("UPDATE leisure_place_media SET media_id = ?, alt = ? WHERE place_id = ? AND media_id = ?").run(mediaId, target.alt, placeId, rows[0]!.id);
        if (target.credit) writeCredit(database, mediaId, target.credit);
        database.prepare("UPDATE leisure_places SET revision = revision + 1, updated_at = datetime('now') WHERE id = ?").run(placeId);
        replaced++;
      }
      writeHandoff(database, MARK, { switchedAt: new Date().toISOString(), replaced });
      return replaced;
    })
    .immediate();
}
