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
  -- Телефон гостя в едином виде: приводит его lib/phone.ts на входе (zod), поэтому одно
  -- и то же написание с сайта и из админки попадает в базу одинаковым. Канал связи гостя
  -- больше не выбирается: контакт — только телефон, колонка contact_type убрана миграцией.
  contact           TEXT NOT NULL,
  -- Необязательная почта гостя (раздел 9). NULL — гость её не оставил, писем по заявке нет.
  contact_email     TEXT,
  total_price       INTEGER NOT NULL,
  status            TEXT NOT NULL,
  source            TEXT NOT NULL DEFAULT 'guest' CHECK (source IN ('guest','admin')),
  -- Видна только персоналу
  internal_note     TEXT NOT NULL DEFAULT '',
  -- Карточка гостя появится в фазе D; до тех пор NULL
  guest_id          INTEGER,
  -- Уведомление администратору в Telegram выключено 21 сентября 2026: канал один — почта.
  -- Колонка остаётся, чтобы по старым заявкам было видно, что сообщение уходило.
  notified_telegram INTEGER NOT NULL DEFAULT 0,
  notified_email    INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  -- Токен страницы заявки для гостя (раздел 9). Уникальность держит индекс из
  -- lib/db/migrate.ts, а не UNIQUE в колонке: на старой базе колонку добавляет ALTER TABLE,
  -- а добавить ALTER'ом колонку с UNIQUE SQLite не умеет — и объявление здесь разошлось бы
  -- с тем, что реально получается у мигрировавшей базы.
  guest_token       TEXT,
  -- До какого момента заявка держит номер (раздел 9.1). Формат как у created_at — UTC
  -- "ГГГГ-ММ-ДД ЧЧ:ММ:СС", поэтому сравнение сроков в SQL обычное строковое. Пусто у
  -- остальных статусов: они держат номер, пока не закроются. Правило — lib/roomHold.ts.
  hold_until        TEXT,
  -- Продления удержания администратором (задача 6): JSON-список {at, from, to} в том же
  -- формате моментов, по порядку. Колонкой, а не отдельной таблицей, намеренно: откат на
  -- версию до задачи 6 её просто не замечает, а её db:clear и db:seed -- --reset удаляют
  -- историю вместе с заявкой. Отдельная таблица со ссылкой на bookings уронила бы старый сид
  -- на внешнем ключе, а старая очистка оставила бы строки, которые прилипли бы к новым
  -- заявкам с теми же номерами.
  hold_extensions   TEXT NOT NULL DEFAULT '[]',
  updated_at        TEXT,
  -- Когда запись стала бронью: подтверждение заявки или создание сразу подтверждённой
  -- (задача 10). Только для истории: у подтверждённых до задачи 10 пусто — момент неизвестен.
  confirmed_at      TEXT,
  checked_in_at     TEXT,
  checked_out_at    TEXT,
  -- Когда запись закрыли отказом, отменой или неявкой (CLOSING_STATUSES,
  -- lib/bookingLifecycle.ts). Пусто у открытых записей и у закрытых до задачи 10.
  closed_at         TEXT,
  -- Из какого статуса закрыли (задача 10): отменённая из 'pending' — заявка, от которой
  -- отказался гость, а не бронь. Записанный факт, а не вывод из моментов: у броней,
  -- подтверждённых до задачи 10, confirmed_at пуст. Пусто у закрытых до задачи 10.
  closed_from       TEXT
);

-- Индексы только по колонкам, которые были и в старой таблице: schema.sql выполняется
-- до миграции, когда на старой базе новых колонок ещё нет.
CREATE INDEX IF NOT EXISTS idx_bookings_room ON bookings(room_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings(check_in, check_out);

-- История писем гостю по заявке (раздел 9): строка на каждую попытку отправки, включая
-- неудачную и пропущенную. Нужна администратору в карточке: он должен видеть, дошло ли до
-- гостя письмо, а не гадать. Отдельной таблицей, а не колонками в bookings: писем по одной
-- заявке несколько, и статус может меняться не один раз.
-- Адрес пишется тот, на который отправляли: гость мог позже его исправить.
CREATE TABLE IF NOT EXISTS guest_emails (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  kind       TEXT NOT NULL CHECK (kind IN ('received','confirmed','closed')),
  outcome    TEXT NOT NULL CHECK (outcome IN ('sent','failed','unconfigured','demo')),
  address    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_guest_emails_booking ON guest_emails(booking_id, id);

-- Что администратор поменял у типа номера. Структура номера (фото, галерея, удобства,
-- вместимость, количество номеров) остаётся в config/site.config.ts: её через админку не меняют.
-- Нет строки или NULL в колонке — берётся значение из конфига (см. lib/rooms.ts).
CREATE TABLE IF NOT EXISTS room_overrides (
  room_id         TEXT PRIMARY KEY,
  price_per_night INTEGER,
  description     TEXT,
  is_active       INTEGER NOT NULL DEFAULT 1,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Услуги, в отличие от номеров, полностью живут в БД: их нужно добавлять и убирать из админки,
-- а оверлеем поверх конфига добавить новую услугу нельзя. config.services — начальное наполнение
-- при первом запуске (lib/db/services.ts), дальше источник истины — эта таблица.
-- «Удаление» услуги — is_active = 0: старые брони ссылаются на неё в upsell_ids.
CREATE TABLE IF NOT EXISTS services (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL,
  unit        TEXT NOT NULL CHECK (unit IN ('once','per_night','per_person','per_person_per_night')),
  photo       TEXT NOT NULL DEFAULT '',
  is_active   INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT
);

-- Гость узнаётся по нормализованному телефону (lib/phone.ts): цифры E.164 без «+».
-- Имя и контакт — как в последней записанной брони. Связь bookings.guest_id
-- проставляет lib/db/bookings.ts; индекс по ней и заполнение для старых броней — lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS guests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name    TEXT NOT NULL,
  contact      TEXT NOT NULL,
  contact_key  TEXT NOT NULL,
  -- Заметка о госте, видна только персоналу
  notes        TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT,
  UNIQUE (contact_key)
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
