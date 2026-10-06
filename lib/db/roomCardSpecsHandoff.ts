import type Database from "better-sqlite3";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { ROOM_CARD_SPEC_VALUE_MAX, ROOM_CARD_SPECS_MAX, formatArea } from "@/lib/roomCardSpecs";

/**
 * Характеристики первого уровня для существующих категорий (единая карточка номера, задача 11).
 * Вызывается из lib/db.ts при каждом открытии базы, после переключения категорий, и поэтому НЕ
 * ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'room_card_specs' в legacy_handoff, она одна решает, сделан ли переход. Пустая
 * таблица признаком не служит: владелец вправе оставить категории 0 характеристик, и удалённое им
 * при следующем запуске не вернётся.
 *
 * Метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (с повторной проверкой метки под
 * блокировкой: базу разом открывают воркеры сборки и `db:ensure-admin`) каждой категории без
 * характеристик включаются то, что её карточка в каталоге показывала и что однозначно следует из
 * полей, — там, где поле заполнено:
 * - Площадь — ручное значение, один раз скопированное из поля площади («31 м²»); дальше это
 *   обычная ручная характеристика, правка поля площади её не меняет;
 * - Вместимость — автоматическая, значение не хранится.
 *
 * Второй шаг, своя метка 'room_card_layout' (поля кровати / планировки убраны из редактора, и
 * сайт их больше не читает): кровать или планировка категории переносится в характеристику, если
 * её смысл задан стандартной подписью — «Кровать» → «Спальные места», «Планировка» → «Количество
 * комнат»; значение — layout_detail как есть. Своя подпись, пустое значение, значение длиннее
 * предела, уже выбранный такой тип или 4 выбранных характеристики — не переносится. Шаг отдельный,
 * потому что первый на части баз уже прошёл.
 *
 * Не переносятся: signature (свободная пара значения и подписи — на фиксированные типы не
 * ложится), key_features (оснащение, то есть удобства второго уровня). Их колонки остаются.
 */

const MARKER_KEY = "room_card_specs";
const LAYOUT_MARKER_KEY = "room_card_layout";

/** Стандартные подписи старого поля «Кровать / планировка» и куда они переносятся */
const LAYOUT_SPECS: Record<string, "beds" | "rooms"> = { кровать: "beds", планировка: "rooms" };

export function cardSpecsSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

export function handoffRoomCardSpecs(database: Database.Database): void {
  handoffAreaAndCapacity(database);
  handoffLayout(database);
}

function handoffAreaAndCapacity(database: Database.Database): void {
  if (cardSpecsSwitched(database)) return;

  const added = database
    .transaction(() => {
      if (cardSpecsSwitched(database)) return null;
      const rows = database
        .prepare(
          `SELECT id, area, capacity FROM room_categories c
           WHERE NOT EXISTS (SELECT 1 FROM room_category_specs s WHERE s.category_id = c.id)
           ORDER BY sort_order, id`
        )
        .all() as { id: string; area: number | null; capacity: number | null }[];
      const insert = database.prepare(
        "INSERT INTO room_category_specs (category_id, spec_key, value, sort_order) VALUES (?, ?, ?, ?)"
      );
      let count = 0;
      for (const row of rows) {
        const specs: [string, string | null][] = [
          ...(row.area !== null ? [["area", formatArea(row.area)] as [string, string]] : []),
          ...(row.capacity !== null ? [["capacity", null] as [string, null]] : []),
        ];
        specs.forEach(([key, value], index) => insert.run(row.id, key, value, index));
        if (specs.length > 0) count += 1;
      }
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString() });
      return count;
    })
    .immediate();

  if (added !== null) console.info(`[card-specs] характеристики карточки: Площадь и Вместимость у категорий: ${added}`);
}

function handoffLayout(database: Database.Database): void {
  if (readHandoff(database, LAYOUT_MARKER_KEY) !== undefined) return;

  const moved = database
    .transaction(() => {
      if (readHandoff(database, LAYOUT_MARKER_KEY) !== undefined) return null;
      const rows = database
        .prepare("SELECT id, layout_label AS label, layout_detail AS detail FROM room_categories ORDER BY sort_order, id")
        .all() as { id: string; label: string | null; detail: string | null }[];
      const specsOf = database.prepare("SELECT spec_key AS key, sort_order AS sortOrder FROM room_category_specs WHERE category_id = ?");
      const insert = database.prepare(
        "INSERT INTO room_category_specs (category_id, spec_key, value, sort_order) VALUES (?, ?, ?, ?)"
      );
      let count = 0;
      for (const row of rows) {
        const key = LAYOUT_SPECS[(row.label ?? "").trim().toLocaleLowerCase("ru-RU")];
        const value = row.detail?.trim() ?? "";
        if (!key || value === "" || value.length > ROOM_CARD_SPEC_VALUE_MAX) continue;
        const specs = specsOf.all(row.id) as { key: string; sortOrder: number }[];
        if (specs.length >= ROOM_CARD_SPECS_MAX || specs.some((spec) => spec.key === key)) continue;
        insert.run(row.id, key, value, Math.max(-1, ...specs.map((spec) => spec.sortOrder)) + 1);
        count += 1;
      }
      writeHandoff(database, LAYOUT_MARKER_KEY, { switchedAt: new Date().toISOString() });
      return count;
    })
    .immediate();

  if (moved !== null) console.info(`[card-specs] кровать / планировка → характеристики карточки у категорий: ${moved}`);
}
