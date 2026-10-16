import type Database from "better-sqlite3";
import { leisureConfig } from "@/config/things-to-do.config";
import { leisureSeed } from "@/config/things-to-do.seed";
import { insertSeedCatalog } from "@/lib/db/leisurePlaces";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { validateLeisureStudio } from "@/lib/leisureFields";
import type { LeisureConfig, LeisureSeed } from "@/types/leisure";

/**
 * Одноразовый переход «Чем заняться» на каталог в базе. Вызывается из lib/db.ts при каждом открытии базы и по той же причине,
 * что соседние переходы, НЕ ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'leisure_catalog' в legacy_handoff. Она одна решает, сделан ли переход:
 * - метка есть — функция выходит, студийный набор (`leisureSeed`) не читается никогда. Что владелец изменил, скрыл или удалил,
 *   переход не вернёт, пустой каталог и пустой выбор главной признаком не служат;
 * - метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (метка перепроверяется под блокировкой: базу разом открывают
 *   воркеры сборки и `db:ensure-admin`):
 *   1. студийный набор проверяется (`validateLeisureStudio`) — ошибка в нём отказ без записи;
 *   2. таблицы каталога должны быть пусты, иначе отказ (каталог без метки — чужое или потерянное состояние, перезаписывать нельзя);
 *   3. набор переносится в таблицы: 12 объектов презентационного набора и прежние демо-объекты (скрытыми, с id, текстами, фото,
 *      координатами и авторством), строки `media` — по ключу ('static_demo', путь);
 *   4. выбор главной (`home_leisure_places`, версия `home_leisure_block`, метка 'home_leisure'):
 *      - новая база (нет ни метки 'home_leisure', ни строк) — пишется выбор по умолчанию (`homeDefault`), версия 0;
 *      - выбор есть, версия 0 и состав с порядком ТОЧНО совпадают с прежним первоначальным набором (`legacyHomeSelection`) —
 *        значит, владелец ничего не менял: выбор заменяется на `homeDefault`, версия растёт на единицу;
 *      - выбор есть, но версия > 0 или состав/порядок другие — не трогается ни при каких условиях; объекты, ставшие скрытыми,
 *        остаются в выборе (админка предупреждает, сайт их не показывает);
 *      - метки 'home_leisure' нет, а строки выбора есть и не совпадают с прежним набором — отказ без записи;
 *   5. ставятся метки. Замена выбора, рост его версии и метка перехода — одна транзакция.
 *
 * Отказ — исключение: транзакция откатывается целиком (ни строк, ни метки, ни медиа), открытие базы падает с перечнем причин.
 * На сервере это остановит сборку до перезапуска — продолжит работать прежний релиз.
 */

const CATALOG_MARK = "leisure_catalog";
const HOME_MARK = "home_leisure";

export class LeisureHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[leisure] переход «Чем заняться» на каталог в базе остановлен, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

const switched = (database: Database.Database) => readHandoff(database, CATALOG_MARK) !== undefined;

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

export type LeisureHandoffOutcome = "imported" | "replaced" | "kept";

export function handoffLeisureCatalog(
  database: Database.Database,
  seed: LeisureSeed = leisureSeed,
  studio: Pick<LeisureConfig, "page" | "guide"> = leisureConfig
): LeisureHandoffOutcome | null {
  if (switched(database)) return null;

  const outcome = database
    .transaction((): LeisureHandoffOutcome | null => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (switched(database)) return null;

      const reasons = validateLeisureStudio(studio, seed);
      if (reasons.length > 0) throw new LeisureHandoffRefusal(reasons);

      const places = (database.prepare("SELECT COUNT(*) AS n FROM leisure_places").get() as { n: number }).n;
      const catalogRow = database.prepare("SELECT 1 FROM leisure_catalog WHERE id = 1").get() !== undefined;
      if (places > 0 || catalogRow) {
        throw new LeisureHandoffRefusal([
          `метки нет, а в базе уже есть каталог (объектов: ${places}). Его нельзя ни перезаписать, ни принять за результат перехода; сверьте таблицы leisure_* и при необходимости поставьте метку '${CATALOG_MARK}' в legacy_handoff вручную`,
        ]);
      }

      const homeMark = readHandoff(database, HOME_MARK) !== undefined;
      const block = database.prepare("SELECT revision FROM home_leisure_block WHERE id = 1").get() as { revision: number } | undefined;
      const stored = (database.prepare("SELECT place_id FROM home_leisure_places ORDER BY sort_order, place_id").all() as { place_id: string }[]).map((row) => row.place_id);
      const untouched = block !== undefined && block.revision === 0 && sameList(stored, seed.legacyHomeSelection);

      let result: LeisureHandoffOutcome;
      const writeSelection = () => {
        database.prepare("DELETE FROM home_leisure_places").run();
        const insert = database.prepare("INSERT INTO home_leisure_places (place_id, sort_order) VALUES (?, ?)");
        seed.homeDefault.forEach((id, index) => insert.run(id, index));
      };

      if (!homeMark && !block && stored.length === 0) {
        // Новая база
        database.prepare("INSERT INTO home_leisure_block (id, revision) VALUES (1, 0)").run();
        writeSelection();
        result = "imported";
      } else if (untouched) {
        writeSelection();
        database.prepare("UPDATE home_leisure_block SET revision = revision + 1 WHERE id = 1").run();
        result = "replaced";
      } else if (!homeMark) {
        throw new LeisureHandoffRefusal([
          `метки '${HOME_MARK}' нет, а в базе уже есть выбор для главной: [${stored.join(", ") || "пусто"}], версия ${block ? block.revision : "—"}; прежний первоначальный набор: [${seed.legacyHomeSelection.join(", ")}]`,
          "такой выбор нельзя ни перезаписать, ни принять за результат перехода; сверьте таблицы home_leisure_* и при необходимости поставьте метку вручную",
        ]);
      } else {
        result = "kept";
      }

      insertSeedCatalog(database, seed);
      if (!homeMark) writeHandoff(database, HOME_MARK, { switchedAt: new Date().toISOString(), by: CATALOG_MARK });
      writeHandoff(database, CATALOG_MARK, { switchedAt: new Date().toISOString(), selection: result });
      return result;
    })
    .immediate();

  if (outcome === "imported") console.info(`[leisure] каталог «Чем заняться» перенесён в базу; выбор главной по умолчанию: ${seed.homeDefault.join(", ")}`);
  else if (outcome === "replaced") console.info(`[leisure] каталог перенесён; исходный выбор главной (владелец его не менял) заменён на: ${seed.homeDefault.join(", ")}`);
  else if (outcome === "kept") console.info("[leisure] каталог перенесён; выбор главной владельца не менялся");
  return outcome;
}
