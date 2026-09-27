import { db } from "@/lib/db";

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
