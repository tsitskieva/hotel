import { db } from "@/lib/db";
import {
  SERVICE_CATEGORY_NAME_MAX,
  SERVICE_CATEGORY_TYPES,
  isServiceCategoryKey,
  type ServiceCategoryKey,
} from "@/lib/serviceCategories";
import type { ServiceCategoryIcon } from "@/types";

/**
 * Настройки владельца для системных категорий обычных услуг (задача «Страница услуг», шаг C5):
 * показ на сайте, название и порядок. Сами категории и их иконки — справочник разработчика
 * (lib/serviceCategories.ts). Пишет таблицу service_categories только этот модуль; принадлежность
 * услуг к категориям и их порядок внутри категории — lib/db/services.ts.
 *
 * Строк нет — у всех категорий умолчания (включена, название и порядок справочника). Первая же
 * запись заводит строки сразу всем категориям справочника, поэтому порядок либо целиком из
 * справочника, либо целиком из таблицы. Категория, которую разработчик добавит в справочник
 * позже, без строки встаёт в конец в порядке справочника.
 *
 * Выключение категории не трогает услуги: их категория, показ и места сохраняются, и при
 * включении список возвращается как был.
 */

export interface ServiceCategorySetting {
  key: ServiceCategoryKey;
  /** Название на сайте: своё, если задано, иначе по умолчанию */
  name: string;
  /** Название по умолчанию из справочника */
  defaultName: string;
  /** Своё название владельца; null — по умолчанию */
  customName: string | null;
  enabled: boolean;
  icon: ServiceCategoryIcon;
}

interface Row {
  key: string;
  display_name: string | null;
  is_enabled: number;
  sort_order: number;
}

/** Все категории справочника в порядке владельца, с его названиями и показом */
export function listServiceCategories(): ServiceCategorySetting[] {
  const rows = new Map(
    (db.prepare("SELECT key, display_name, is_enabled, sort_order FROM service_categories").all() as Row[]).map((row) => [row.key, row])
  );
  return SERVICE_CATEGORY_TYPES.map((type, index) => ({ type, index, row: rows.get(type.key) }))
    .sort((a, b) => Number(!a.row) - Number(!b.row) || (a.row?.sort_order ?? a.index) - (b.row?.sort_order ?? b.index) || a.index - b.index)
    .map(({ type, row }) => {
      const customName = row?.display_name?.trim() ? row.display_name : null;
      return {
        key: type.key,
        name: customName ?? type.defaultName,
        defaultName: type.defaultName,
        customName,
        enabled: row ? Boolean(row.is_enabled) : true,
        icon: type.icon,
      };
    });
}

/** Строки всем категориям справочника — в нынешнем порядке. Вызывать внутри транзакции записи */
function materialize(): void {
  const insert = db.prepare("INSERT OR IGNORE INTO service_categories (key, display_name, is_enabled, sort_order) VALUES (?, NULL, 1, ?)");
  const update = db.prepare("UPDATE service_categories SET sort_order = ? WHERE key = ? AND sort_order IS NOT ?");
  listServiceCategories().forEach((category, index) => {
    insert.run(category.key, index);
    update.run(index, category.key, index);
  });
}

export interface ServiceCategoryPatch {
  /** Своё название; null или пусто — по умолчанию */
  name?: string | null;
  enabled?: boolean;
}

export type ServiceCategoryPatchResult =
  | { ok: true }
  | { ok: false; error: "not_found" | "name_too_long" }
  /** Так на сайте уже называется другая категория */
  | { ok: false; error: "name_taken"; key: ServiceCategoryKey };

/** Сравнение названий: регистр и пробелы по краям не различают категории на сайте */
function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("ru-RU") === b.trim().toLocaleLowerCase("ru-RU");
}

/**
 * Название и показ категории. Название обрезается по краям; пустое или совпадающее с названием по
 * умолчанию хранится как «по умолчанию». Две категории с одним названием на сайте — отказ: гость
 * не различит их. Одна транзакция BEGIN IMMEDIATE, отказ ничего не пишет.
 */
export function updateServiceCategory(key: string, patch: ServiceCategoryPatch): ServiceCategoryPatchResult {
  if (!isServiceCategoryKey(key)) return { ok: false, error: "not_found" };
  return db
    .transaction((): ServiceCategoryPatchResult => {
      const categories = listServiceCategories();
      const current = categories.find((category) => category.key === key)!;
      if (patch.name !== undefined) {
        const name = patch.name?.trim() ?? "";
        if (name.length > SERVICE_CATEGORY_NAME_MAX) return { ok: false, error: "name_too_long" };
        const effective = name === "" ? current.defaultName : name;
        const clash = categories.find((category) => category.key !== key && sameName(category.name, effective));
        if (clash) return { ok: false, error: "name_taken", key: clash.key };
      }
      materialize();
      if (patch.name !== undefined) {
        const name = patch.name?.trim() ?? "";
        const stored = name === "" || name === current.defaultName ? null : name;
        db.prepare("UPDATE service_categories SET display_name = ?, updated_at = datetime('now') WHERE key = ? AND display_name IS NOT ?").run(
          stored,
          key,
          stored
        );
      }
      if (patch.enabled !== undefined) {
        const enabled = patch.enabled ? 1 : 0;
        db.prepare("UPDATE service_categories SET is_enabled = ?, updated_at = datetime('now') WHERE key = ? AND is_enabled IS NOT ?").run(
          enabled,
          key,
          enabled
        );
      }
      return { ok: true };
    })
    .immediate();
}

/**
 * Порядок категорий на сайте — весь список ключей. Набор не совпадает со справочником (повтор,
 * пропуск, чужой ключ) — отказ без записи.
 */
export function reorderServiceCategories(keys: string[]): "ok" | "invalid" {
  const known = new Set<string>(SERVICE_CATEGORY_TYPES.map((type) => type.key));
  if (keys.length !== known.size || new Set(keys).size !== keys.length || !keys.every((key) => known.has(key))) return "invalid";
  return db
    .transaction(() => {
      materialize();
      const update = db.prepare("UPDATE service_categories SET sort_order = ?, updated_at = datetime('now') WHERE key = ? AND sort_order IS NOT ?");
      keys.forEach((key, index) => update.run(index, key, index));
      return "ok" as const;
    })
    .immediate();
}
