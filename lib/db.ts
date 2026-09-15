import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { runMigrations } from "@/lib/db/migrate";
import { ensureAdminSeeded } from "@/lib/db/users";

const DB_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");

declare global {
  var __hotelDb: Database.Database | undefined;
}

function createConnection() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const database = new Database(DB_PATH);
  database.pragma("journal_mode = WAL");
  const schema = fs.readFileSync(path.join(process.cwd(), "lib/db/schema.sql"), "utf-8");
  database.exec(schema);
  runMigrations(database);
  ensureAdminSeeded(database);
  return database;
}

// Синглтон через globalThis: без него hot-reload в dev открывал бы новый
// файловый дескриптор на каждую правку и мог словить "database is locked".
export const db = globalThis.__hotelDb ?? (globalThis.__hotelDb = createConnection());
