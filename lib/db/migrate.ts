import type Database from "better-sqlite3";
import { fromSqliteTimestamp, toSqliteTimestamp } from "@/lib/dates";
import { upsertGuest } from "@/lib/db/guests";
import { computeRequestHold } from "@/lib/roomHold";
import type { ContactType } from "@/types";

interface ColumnMigration {
  table: string;
  column: string;
  ddl: string;
}

/**
 * lib/db.ts выполняет schema.sql (CREATE TABLE IF NOT EXISTS) до вызова runMigrations —
 * здесь только то, что декларативно не выразить: новые колонки в существующих таблицах
 * (SQLite не знает "ADD COLUMN IF NOT EXISTS") и пересборки таблиц. Список пополняется по мере
 * появления новых фаз, ничего отсюда не удаляется задним числом.
 */
const COLUMN_MIGRATIONS: ColumnMigration[] = [
  // Срок удержания номера по заявке (раздел 9.1). Заполнение старых строк — в backfillRequestHolds
  { table: "bookings", column: "hold_until", ddl: "ALTER TABLE bookings ADD COLUMN hold_until TEXT" },
];

/** Колонки bookings до фазы B — всё, что переносится из старой таблицы как есть */
const LEGACY_BOOKING_COLUMNS = [
  "id",
  "room_id",
  "check_in",
  "check_out",
  "guests",
  "upsell_ids",
  "guest_name",
  "contact_type",
  "contact",
  "total_price",
  "status",
  "notified_telegram",
  "notified_email",
  "created_at",
];

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((c) => c.name === column);
}

/**
 * Фаза B: у старой таблицы bookings CHECK разрешал только confirmed/pending/cancelled, а SQLite
 * не умеет менять CHECK на месте. Таблица переименовывается, schema.sql создаёт новую, данные
 * переносятся (id сохраняются), старая удаляется. Всё — одной транзакцией: при сбое база
 * остаётся прежней. IMMEDIATE сразу берёт блокировку записи, поэтому второе соединение
 * (hot-reload, воркеры сборки) дождётся первого и увидит уже пересобранную таблицу.
 */
function rebuildBookingsForLifecycle(db: Database.Database, schemaSql: string): void {
  if (hasColumn(db, "bookings", "internal_note")) return;

  db.transaction(() => {
    if (hasColumn(db, "bookings", "internal_note")) return;

    // Индексы при переименовании уходят вместе со старой таблицей, и CREATE INDEX IF NOT EXISTS
    // из schema.sql пропустил бы их для новой — поэтому сначала удаляем.
    const indexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'bookings' AND sql IS NOT NULL"
      )
      .all() as { name: string }[];
    for (const { name } of indexes) db.exec(`DROP INDEX "${name}"`);

    db.exec("ALTER TABLE bookings RENAME TO bookings_legacy");
    db.exec(schemaSql);

    const columns = LEGACY_BOOKING_COLUMNS.join(", ");
    db.exec(`INSERT INTO bookings (${columns}) SELECT ${columns} FROM bookings_legacy`);
    db.exec("DROP TABLE bookings_legacy");
  }).immediate();
}

/**
 * Фаза D: у броней, созданных до появления гостей, guest_id пустой — находим или создаём гостя
 * по контакту (в порядке создания броней, так что имя берётся из самой поздней). Новые брони
 * привязываются сразу в createBooking, поэтому после первого запуска здесь ничего не делается.
 * Индекс по guest_id — тоже здесь: в schema.sql его нельзя, на старой базе колонки ещё нет.
 */
function linkBookingsToGuests(db: Database.Database): void {
  db.exec("CREATE INDEX IF NOT EXISTS idx_bookings_guest ON bookings(guest_id)");

  const unlinked = () =>
    (db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE guest_id IS NULL").get() as { n: number }).n;
  if (unlinked() === 0) return;

  db.transaction(() => {
    const rows = db
      .prepare(
        "SELECT id, guest_name, contact_type, contact FROM bookings WHERE guest_id IS NULL ORDER BY created_at, id"
      )
      .all() as { id: number; guest_name: string; contact_type: ContactType; contact: string }[];
    const link = db.prepare("UPDATE bookings SET guest_id = ? WHERE id = ?");
    for (const row of rows) {
      const guestId = upsertGuest(db, { fullName: row.guest_name, contactType: row.contact_type, contact: row.contact });
      link.run(guestId, row.id);
    }
  }).immediate();
}

/**
 * Раздел 9.1: у заявок, принятых до появления колонки, срок удержания пуст. Заполняем его
 * тем же правилом, применённым к моменту приёма, — ровно то, что записалось бы, существуй
 * колонка раньше. Часть старых заявок окажется просроченной, и это правильный ответ:
 * они действительно лежат дольше обещанного срока.
 *
 * Пустой срок у заявки означает «не держит номер», поэтому заполнение обязано случиться
 * до того, как кто-нибудь спросит про занятость, — и оно идёт здесь, при подготовке базы.
 */
function backfillRequestHolds(db: Database.Database): void {
  const rows = db
    .prepare("SELECT id, created_at FROM bookings WHERE status = 'pending' AND hold_until IS NULL")
    .all() as { id: number; created_at: string }[];
  if (rows.length === 0) return;

  db.transaction(() => {
    const setHold = db.prepare("UPDATE bookings SET hold_until = ? WHERE id = ?");
    for (const row of rows) {
      const hold = computeRequestHold(fromSqliteTimestamp(row.created_at));
      setHold.run(toSqliteTimestamp(hold.until), row.id);
    }
  }).immediate();
}

export function runMigrations(db: Database.Database, schemaSql: string): void {
  rebuildBookingsForLifecycle(db, schemaSql);
  linkBookingsToGuests(db);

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

  // После COLUMN_MIGRATIONS: заполнять колонку можно только когда она уже есть
  backfillRequestHolds(db);
}
