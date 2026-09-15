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
  status            TEXT NOT NULL CHECK (status IN ('confirmed','pending','cancelled')),
  notified_telegram INTEGER NOT NULL DEFAULT 0,
  notified_email    INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_room ON bookings(room_id, status);

-- Единственный админ-аккаунт сегодня; role закладывает будущие роли (ресепшен и т.д.),
-- сами роли пока не реализуются.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','reception')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
