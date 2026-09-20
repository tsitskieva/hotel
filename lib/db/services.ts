import type Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { siteConfig } from "@/config/site.config";
import { db } from "@/lib/db";
import type { ServiceRecord, ServiceUnit } from "@/types";

interface ServiceRow {
  id: string;
  name: string;
  description: string;
  price: number;
  unit: ServiceUnit;
  photo: string;
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string | null;
}

function rowToService(row: ServiceRow): ServiceRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: row.price,
    unit: row.unit,
    photo: row.photo,
    isActive: Boolean(row.is_active),
  };
}

/**
 * Первое наполнение таблицы услуг из config/site.config.ts — тем же приёмом, что и учётка
 * администратора: только если таблица пуста. Дальше конфиг в рантайме не читается, и услуги
 * меняются в админке. Для реskin под другой отель конфиг остаётся стартовой точкой на чистой базе.
 *
 * Соединение параметром: вызывается из lib/db.ts при инициализации singleton'а.
 */
export function ensureServicesSeeded(database: Database.Database): void {
  const { count } = database.prepare("SELECT COUNT(*) as count FROM services").get() as { count: number };
  if (count > 0) return;

  const insert = database.prepare(
    `INSERT INTO services (id, name, description, price, unit, photo, sort_order)
     VALUES (@id, @name, @description, @price, @unit, @photo, @sortOrder)`
  );
  const seed = database.transaction(() => {
    siteConfig.services.forEach((service, index) => {
      insert.run({ ...service, photo: service.photo ?? "", sortOrder: index });
    });
  });
  seed();
}

/** Порядок стабильный: как в конфиге при наполнении, новые услуги — в конец */
const ORDER = "ORDER BY sort_order, created_at, id";

export function listServices(): ServiceRecord[] {
  const rows = db.prepare(`SELECT * FROM services ${ORDER}`).all() as ServiceRow[];
  return rows.map(rowToService);
}

/** Услуги, которые сейчас предлагаются гостю */
export function listActiveServices(): ServiceRecord[] {
  const rows = db.prepare(`SELECT * FROM services WHERE is_active = 1 ${ORDER}`).all() as ServiceRow[];
  return rows.map(rowToService);
}

export function getServiceById(id: string): ServiceRecord | undefined {
  const row = db.prepare("SELECT * FROM services WHERE id = ?").get(id) as ServiceRow | undefined;
  return row ? rowToService(row) : undefined;
}

export interface ServiceInput {
  name: string;
  description: string;
  price: number;
  unit: ServiceUnit;
}

export function createService(input: ServiceInput): ServiceRecord {
  // id не показывается людям, но попадает в upsell_ids броней — он должен быть уникальным навсегда
  const id = `svc_${randomBytes(4).toString("hex")}`;
  const { next } = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM services").get() as {
    next: number;
  };
  db.prepare(
    `INSERT INTO services (id, name, description, price, unit, sort_order)
     VALUES (@id, @name, @description, @price, @unit, @sortOrder)`
  ).run({ ...input, id, sortOrder: next });
  return getServiceById(id)!;
}

export function updateService(id: string, input: ServiceInput): ServiceRecord | undefined {
  db.prepare(
    `UPDATE services SET name = @name, description = @description, price = @price, unit = @unit,
       updated_at = datetime('now') WHERE id = @id`
  ).run({ ...input, id });
  return getServiceById(id);
}

/**
 * «Удаление» услуги — снятие с предложения: строка остаётся, потому что на неё ссылаются
 * upsell_ids уже созданных броней, и их суммы должны оставаться объяснимыми.
 */
export function setServiceActive(id: string, isActive: boolean): ServiceRecord | undefined {
  db.prepare("UPDATE services SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(
    isActive ? 1 : 0,
    id
  );
  return getServiceById(id);
}
