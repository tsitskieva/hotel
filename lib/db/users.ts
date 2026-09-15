import type Database from "better-sqlite3";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";

export interface UserRecord {
  id: number;
  email: string;
  passwordHash: string;
  role: "admin" | "reception";
  createdAt: string;
}

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  role: "admin" | "reception";
  created_at: string;
}

function rowToRecord(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function findUserByEmail(email: string): UserRecord | undefined {
  const row = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
  return row ? rowToRecord(row) : undefined;
}

/**
 * Сидирует единственный админ-аккаунт из ADMIN_EMAIL/ADMIN_PASSWORD, но только если
 * таблица users ещё пустая — идемпотентно, тот же паттерн, что и scripts/seed.ts для броней.
 * Без обеих переменных не сидирует ничего — это fail-closed: вход остаётся невозможен, а не
 * молча открыт с дефолтным паролем.
 *
 * Принимает соединение параметром (а не через singleton-импорт `db`), потому что вызывается
 * из lib/db.ts во время инициализации самого singleton'а — импорт `db` здесь создал бы
 * циклическую зависимость модулей.
 */
export function ensureAdminSeeded(database: Database.Database): void {
  const { count } = database.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number };
  if (count > 0) return;

  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.warn(
      "ADMIN_EMAIL/ADMIN_PASSWORD не заданы в .env — вход в /admin невозможен, пока учётные данные не сконфигурированы."
    );
    return;
  }

  database
    .prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')")
    .run(email, hashPassword(password));
}
