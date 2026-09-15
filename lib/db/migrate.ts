import type Database from "better-sqlite3";

interface ColumnMigration {
  table: string;
  column: string;
  ddl: string;
}

/**
 * lib/db.ts выполняет schema.sql (CREATE TABLE IF NOT EXISTS) до вызова этой функции —
 * её задача только добавлять новые колонки к уже существующим таблицам, для которых
 * SQLite не даёт декларативного "IF NOT EXISTS ADD COLUMN". Список пополняется по мере
 * появления новых фаз, ничего отсюда не удаляется задним числом.
 */
const COLUMN_MIGRATIONS: ColumnMigration[] = [];

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((c) => c.name === column);
}

export function runMigrations(db: Database.Database): void {
  for (const migration of COLUMN_MIGRATIONS) {
    try {
      if (!hasColumn(db, migration.table, migration.column)) {
        db.exec(migration.ddl);
      }
    } catch (error) {
      // Защита от гонки при hot-reload в dev (несколько соединений пытаются добавить
      // одну и ту же колонку одновременно) — не критично, не должно ронять сервер.
      console.warn(`[db migrate] не удалось применить ${migration.table}.${migration.column}:`, error);
    }
  }
}
