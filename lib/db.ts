import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { runMigrations } from "@/lib/db/migrate";
import { ensureServicesSeeded } from "@/lib/db/services";
import { ensureAdminSeeded } from "@/lib/db/users";

const DB_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");

declare global {
  var __hotelDb: Database.Database | undefined;
}

function createConnection() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const database = new Database(DB_PATH);
  database.pragma("journal_mode = WAL");
  return database;
}

/**
 * SQL-функции для поиска броней. Встроенные LOWER() и LIKE регистр не игнорируют для
 * кириллицы («анна» не нашла бы «Анна»), а телефон гость и администратор пишут по-разному
 * («+7 900 000-00-05» и «9000000005») — сравниваем только цифры.
 */
function registerSqlFunctions(database: Database.Database) {
  database.function("casefold", { deterministic: true }, (value: unknown) =>
    typeof value === "string" ? value.toLocaleLowerCase("ru-RU") : value
  );
  database.function("digits", { deterministic: true }, (value: unknown) =>
    typeof value === "string" ? value.replace(/\D/g, "") : value
  );
}

/**
 * Всё идемпотентно и выполняется при каждой загрузке модуля, а не только при открытии
 * соединения: соединение переживает hot-reload в dev, а новые миграции и функции из
 * изменённого кода должны примениться без перезапуска сервера.
 */
function prepareDatabase(database: Database.Database) {
  const schema = fs.readFileSync(path.join(process.cwd(), "lib/db/schema.sql"), "utf-8");
  database.exec(schema);
  runMigrations(database, schema);
  registerSqlFunctions(database);
  ensureAdminSeeded(database);
  ensureServicesSeeded(database);
}

// Синглтон через globalThis: без него hot-reload в dev открывал бы новый
// файловый дескриптор на каждую правку и мог словить "database is locked".
export const db = globalThis.__hotelDb ?? (globalThis.__hotelDb = createConnection());
prepareDatabase(db);
