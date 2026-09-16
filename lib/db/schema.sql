-- Статус не ограничен CHECK намеренно: набор статусов живёт в lib/bookingLifecycle.ts и
-- проверяется zod на входе. Иначе каждое расширение жизненного цикла требовало бы пересборки
-- таблицы (SQLite не умеет менять CHECK на месте). Старые базы пересобирает lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS bookings (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id           TEXT NOT NULL,
  check_in          TEXT NOT NULL,
  check_out         TEXT NOT NULL,
  guests            INTEGER NOT NULL,
  upsell_ids        TEXT NOT NULL DEFAULT '[]',
  guest_name        TEXT NOT NULL,
  contact_type      TEXT NOT NULL CHECK (contact_type IN ('phone','telegram')),
  contact           TEXT NOT NULL,
  total_price       INTEGER NOT NULL,
  status            TEXT NOT NULL,
  source            TEXT NOT NULL DEFAULT 'guest' CHECK (source IN ('guest','admin')),
  -- Видна только персоналу
  internal_note     TEXT NOT NULL DEFAULT '',
  -- Карточка гостя появится в фазе D; до тех пор NULL
  guest_id          INTEGER,
  notified_telegram INTEGER NOT NULL DEFAULT 0,
  notified_email    INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT,
  checked_in_at     TEXT,
  checked_out_at    TEXT
);

-- Индексы только по колонкам, которые были и в старой таблице: schema.sql выполняется
-- до миграции, когда на старой базе новых колонок ещё нет.
CREATE INDEX IF NOT EXISTS idx_bookings_room ON bookings(room_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings(check_in, check_out);

-- Гость узнаётся по нормализованному контакту (lib/guests.ts): телефон — цифры, Telegram — ник
-- в нижнем регистре. Имя и контакт — как в последней записанной брони. Связь bookings.guest_id
-- проставляет lib/db/bookings.ts; индекс по ней и заполнение для старых броней — lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS guests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name    TEXT NOT NULL,
  contact_type TEXT NOT NULL CHECK (contact_type IN ('phone','telegram')),
  contact      TEXT NOT NULL,
  contact_key  TEXT NOT NULL,
  -- Заметка о госте, видна только персоналу
  notes        TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT,
  UNIQUE (contact_type, contact_key)
);

-- Единственный админ-аккаунт сегодня; role закладывает будущие роли (ресепшен и т.д.),
-- сами роли пока не реализуются.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','reception')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
