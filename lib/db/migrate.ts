import type Database from "better-sqlite3";
import { fromSqliteTimestamp, toSqliteTimestamp } from "@/lib/dates";
import { DB_PATH } from "@/lib/db/path";
import { ensureMediaLinkGuards } from "@/lib/db/mediaReferences";
import { repairRequestIntegrity } from "@/lib/db/requestIntegrity";
import { upsertGuest } from "@/lib/db/upsertGuest";
import { createGuestToken } from "@/lib/guestLink";
import { computeRequestHold } from "@/lib/roomHold";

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
  // Токен страницы заявки для гостя (раздел 9). Уникальный индекс и заполнение старых
  // строк — в backfillGuestTokens: ALTER TABLE ADD COLUMN с UNIQUE SQLite не принимает.
  { table: "bookings", column: "guest_token", ddl: "ALTER TABLE bookings ADD COLUMN guest_token TEXT" },
  // Необязательная почта гостя (раздел 9). Старые заявки остаются без неё: писем по ним
  // не было и задним числом не появится.
  { table: "bookings", column: "contact_email", ddl: "ALTER TABLE bookings ADD COLUMN contact_email TEXT" },
  // История продлений удержания администратором (задача 6). У старых строк — пустой список:
  // до задачи 6 продлить срок было нечем. Колонка, а не отдельная таблица, ради отката:
  // старые db:clear и db:seed -- --reset о новой таблице не знают (подробности — schema.sql).
  {
    table: "bookings",
    column: "hold_extensions",
    ddl: "ALTER TABLE bookings ADD COLUMN hold_extensions TEXT NOT NULL DEFAULT '[]'",
  },
  // Моменты подтверждения и закрытия (задача 10). Старые строки остаются пустыми: когда их
  // подтверждали и закрывали, база не знает, и выдумывать момент нельзя.
  { table: "bookings", column: "confirmed_at", ddl: "ALTER TABLE bookings ADD COLUMN confirmed_at TEXT" },
  { table: "bookings", column: "closed_at", ddl: "ALTER TABLE bookings ADD COLUMN closed_at TEXT" },
  // Из какого статуса закрыли (задача 10). У старых строк пусто: откуда их закрыли, неизвестно
  { table: "bookings", column: "closed_from", ddl: "ALTER TABLE bookings ADD COLUMN closed_from TEXT" },
  // Витрина услуги (задача 20, этап 3). Существующие услуги получают пустые значения: наполнение
  // — отдельный этап, и до него эти колонки никто не читает. Порядок и определения — как в
  // schema.sql, иначе новая и обновлённая базы разойдутся (npm run check:schema).
  { table: "services", column: "display_name", ddl: "ALTER TABLE services ADD COLUMN display_name TEXT" },
  {
    table: "services",
    column: "detail_description",
    ddl: "ALTER TABLE services ADD COLUMN detail_description TEXT",
  },
  { table: "services", column: "card_status", ddl: "ALTER TABLE services ADD COLUMN card_status TEXT" },
  { table: "services", column: "schedule", ddl: "ALTER TABLE services ADD COLUMN schedule TEXT" },
  {
    table: "services",
    column: "details",
    ddl: "ALTER TABLE services ADD COLUMN details TEXT NOT NULL DEFAULT '[]'",
  },
  { table: "services", column: "note", ddl: "ALTER TABLE services ADD COLUMN note TEXT" },
  // Порядок категорий (задача 20, этап 5). Значение у существующих строк выставляет переключение
  // (lib/db/roomCategoriesHandoff.ts) из порядка в конфиге; код до этапа 5 колонку не знает.
  {
    table: "room_categories",
    column: "sort_order",
    ddl: "ALTER TABLE room_categories ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
  },
  // Подпись фото в карточке услуги (этап 9) — на связи, а не на файле. У существующих связей
  // пусто: её ставит переход витрины (lib/db/serviceShowcaseHandoff.ts) из конфига; код до
  // этапа 9 колонку не знает и вставляет связи без неё.
  { table: "service_media", column: "alt", ddl: "ALTER TABLE service_media ADD COLUMN alt TEXT" },
  // Подпись фото в категории номера (C7) — тоже на связи. У существующих связей пусто (сайт берёт
  // название номера); код до этой колонки её не знает и вставляет связи без неё.
  { table: "room_category_media", column: "alt", ddl: "ALTER TABLE room_category_media ADD COLUMN alt TEXT" },
  // Номер заявки и дети по номерам (задача 11). Заполнение request_id, индекс и триггер — в
  // ensureRequestIds; children у старых строк пусто: сколько там было детей, база не знает.
  { table: "bookings", column: "request_id", ddl: "ALTER TABLE bookings ADD COLUMN request_id INTEGER" },
  { table: "bookings", column: "children", ddl: "ALTER TABLE bookings ADD COLUMN children INTEGER" },
  // С какими редакциями документов согласился гость. У старых строк пусто: этого никто не записывал, выдумывать нельзя
  { table: "bookings", column: "document_acceptance", ddl: "ALTER TABLE bookings ADD COLUMN document_acceptance TEXT" },
  // Порядок удобств в категории (карточка номера). У существующих связей пусто — чтение ставит их
  // в прежнем порядке каталога; код до этой колонки её не знает и вставляет связи без неё.
  {
    table: "room_category_amenities",
    column: "sort_order",
    ddl: "ALTER TABLE room_category_amenities ADD COLUMN sort_order INTEGER",
  },
  // Публичная модель услуги (шаг C1): у существующих услуг — умолчания (на сайте не показана,
  // представление и категория не выбраны, pop-up выключен). Наполнение — отдельный переход, до
  // него колонки никто не читает. Порядок и определения — как в schema.sql (npm run check:schema)
  {
    table: "services",
    column: "public_visible",
    ddl: "ALTER TABLE services ADD COLUMN public_visible INTEGER NOT NULL DEFAULT 0",
  },
  { table: "services", column: "representation", ddl: "ALTER TABLE services ADD COLUMN representation TEXT" },
  { table: "services", column: "category_key", ddl: "ALTER TABLE services ADD COLUMN category_key TEXT" },
  {
    table: "services",
    column: "category_sort_order",
    ddl: "ALTER TABLE services ADD COLUMN category_sort_order INTEGER",
  },
  { table: "services", column: "key_sort_order", ddl: "ALTER TABLE services ADD COLUMN key_sort_order INTEGER" },
  {
    table: "services",
    column: "popup_enabled",
    ddl: "ALTER TABLE services ADD COLUMN popup_enabled INTEGER NOT NULL DEFAULT 0",
  },
  { table: "services", column: "popup_description", ddl: "ALTER TABLE services ADD COLUMN popup_description TEXT" },
  {
    table: "services",
    column: "popup_action",
    ddl: "ALTER TABLE services ADD COLUMN popup_action TEXT NOT NULL DEFAULT 'none'",
  },
  // Жизненный цикл загрузок (C7, M1). У существующих строк пусто — «в обороте»: демо-изображения
  // очистка не трогает, загрузок до C7 нет. Порядок — как в schema.sql (npm run check:schema)
  { table: "media", column: "orphaned_at", ddl: "ALTER TABLE media ADD COLUMN orphaned_at TEXT" },
  { table: "media", column: "trashed_at", ddl: "ALTER TABLE media ADD COLUMN trashed_at TEXT" },
  // Мастер загрузки (C7, M2): размеры и размер файла. У существующих строк пусто — демо-файлы не
  // переписываются; порядок — как в schema.sql (npm run check:schema)
  { table: "media", column: "width", ddl: "ALTER TABLE media ADD COLUMN width INTEGER" },
  { table: "media", column: "height", ddl: "ALTER TABLE media ADD COLUMN height INTEGER" },
  { table: "media", column: "bytes", ddl: "ALTER TABLE media ADD COLUMN bytes INTEGER" },
  { table: "media", column: "mime", ddl: "ALTER TABLE media ADD COLUMN mime TEXT" },
  // Расширенная услуга (C8): адрес, место в промо, момент первой публикации, тексты страницы и
  // промо. У существующих услуг пусто (кнопка — none): их наполняет владелец, legacy-тизер SPA —
  // переход lib/db/serviceExpandedHandoff.ts. Код до C8 их не знает и вставляет услуги без них.
  // Порядок и определения — как в schema.sql (npm run check:schema)
  // Свой текст места показа (блок «Сервис и забота» на главной). У существующих строк NULL; порядок
  // и определение — как в schema.sql (npm run check:schema)
  { table: "showcase_placements", column: "teaser", ddl: "ALTER TABLE showcase_placements ADD COLUMN teaser TEXT" },
  // Временное скрытие размещения на главной; у существующих строк 0 — всё показывается, как прежде
  { table: "showcase_placements", column: "hidden", ddl: "ALTER TABLE showcase_placements ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0" },
  ...[
    "slug",
    "expanded_sort_order INTEGER",
    "expanded_published_at",
    "page_label",
    "page_title",
    "page_intro",
    "about_heading",
    "about_text",
    "features_heading",
    "info_heading",
    "page_cta TEXT NOT NULL DEFAULT 'none'",
    "promo_label",
    "promo_title",
    "promo_teaser",
    // Признак «на номер / на всю заявку» (бронирование, этап 2). NULL у существующих услуг — действует правило
    // effectiveBookingScope: данные не переписываются, код до этого шага колонку не читает
    "booking_scope",
  ].map((definition): ColumnMigration => {
    const [column, ...rest] = definition.split(" ");
    return { table: "services", column: column!, ddl: `ALTER TABLE services ADD COLUMN ${column} ${rest.length > 0 ? rest.join(" ") : "TEXT"}` };
  }),
  // Банковские реквизиты организации (legal_details, добавлены после первого переноса реквизитов). У существующей
  // строки NULL: перенос не повторяется (метка), правки владельца не затрагиваются. Порядок и определения — как в
  // schema.sql (npm run check:schema)
  { table: "legal_details", column: "account", ddl: "ALTER TABLE legal_details ADD COLUMN account TEXT CHECK (account IS NULL OR trim(account) <> '')" },
  { table: "legal_details", column: "bank_name", ddl: "ALTER TABLE legal_details ADD COLUMN bank_name TEXT CHECK (bank_name IS NULL OR trim(bank_name) <> '')" },
  { table: "legal_details", column: "bik", ddl: "ALTER TABLE legal_details ADD COLUMN bik TEXT CHECK (bik IS NULL OR trim(bik) <> '')" },
  {
    table: "legal_details",
    column: "corr_account",
    ddl: "ALTER TABLE legal_details ADD COLUMN corr_account TEXT CHECK (corr_account IS NULL OR trim(corr_account) <> '')",
  },
];

/**
 * Колонки bookings до фазы B — всё, что переносится из старой таблицы как есть.
 * `contact_type` здесь нет намеренно: в целевой схеме колонки не существует, а к моменту
 * переливки guardTelegramContacts уже доказал, что все контакты — телефоны.
 */
const LEGACY_BOOKING_COLUMNS = [
  "id",
  "room_id",
  "check_in",
  "check_out",
  "guests",
  "upsell_ids",
  "guest_name",
  "contact",
  "total_price",
  "status",
  "notified_telegram",
  "notified_email",
  "created_at",
];

function addMissingColumns(db: Database.Database): void {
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

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((c) => c.name === column);
}

/**
 * Пересобрать таблицу по нынешней schema.sql: SQLite не умеет менять CHECK и UNIQUE на месте
 * и не даёт удалить колонку, участвующую в них. Приём один: переименовать старую, создать
 * новую по схеме, перелить перечисленные колонки (id сохраняются), старую удалить.
 *
 * `shouldRun` проверяется дважды — до транзакции и внутри неё: соединений может быть
 * несколько (hot-reload, воркеры сборки), и второе не должно пересобирать уже пересобранное.
 * IMMEDIATE сразу берёт блокировку записи, поэтому второе дождётся первого. При сбое внутри
 * транзакции база остаётся прежней.
 *
 * Колонки перечисляются поимённо, а не через `*`: порядок колонок в старой и новой таблице
 * совпадать не обязан, а молча перепутать местами контакт и имя — ровно та тихая потеря
 * данных, которой здесь быть не должно.
 */
function recreateTable(
  db: Database.Database,
  schemaSql: string,
  table: string,
  columns: string,
  shouldRun: () => boolean
): void {
  if (!shouldRun()) return;

  db.transaction(() => {
    if (!shouldRun()) return;

    // Индексы при переименовании уходят вместе со старой таблицей, и CREATE INDEX IF NOT EXISTS
    // из schema.sql пропустил бы их для новой — поэтому сначала удаляем.
    const indexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL"
      )
      .all(table) as { name: string }[];
    for (const { name } of indexes) db.exec(`DROP INDEX "${name}"`);

    db.exec(`ALTER TABLE ${table} RENAME TO ${table}_legacy`);
    db.exec(schemaSql);
    db.exec(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${table}_legacy`);
    db.exec(`DROP TABLE ${table}_legacy`);
  }).immediate();
}

/**
 * Фаза B: у старой таблицы bookings CHECK разрешал только confirmed/pending/cancelled.
 */
function rebuildBookingsForLifecycle(db: Database.Database, schemaSql: string): void {
  recreateTable(db, schemaSql, "bookings", LEGACY_BOOKING_COLUMNS.join(", "), () =>
    !hasColumn(db, "bookings", "internal_note")
  );
}

/**
 * Есть ли уже исход `demo` в CHECK на guest_emails.outcome. Колонки здесь не меняются —
 * добавить нечего, поэтому меткой служит сам текст CREATE TABLE, а не PRAGMA table_info.
 */
function guestEmailsAllowsDemoOutcome(db: Database.Database): boolean {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'guest_emails'")
    .get() as { sql: string } | undefined;
  return Boolean(row?.sql.includes("'demo'"));
}

const GUEST_EMAILS_COLUMNS = "id, booking_id, kind, outcome, address, created_at";

/** Исход `demo` у писем гостю (раздел 9, рубильник demoStubs.enabled) */
function rebuildGuestEmailsForDemoOutcome(db: Database.Database, schemaSql: string): void {
  recreateTable(db, schemaSql, "guest_emails", GUEST_EMAILS_COLUMNS, () =>
    !guestEmailsAllowsDemoOutcome(db)
  );
}

/**
 * Починить внешний ключ guest_emails после пересборки bookings.
 *
 * ALTER TABLE RENAME переписывает ссылки на переименованную таблицу в ЧУЖИХ определениях:
 * после «bookings → bookings_legacy» guest_emails начинает ссылаться на bookings_legacy,
 * а её мы тут же удаляем — и ключ повисает в пустоту. Отключение foreign_keys на время
 * пересборки нужно, чтобы удаление вообще прошло, но саму перезапись оно не отменяет.
 *
 * Поэтому определение guest_emails пересоздаётся из schema.sql, где ссылка записана верно.
 * Проверка — по тексту определения: чинить нужно ровно тогда, когда ссылка уехала.
 */
function repairGuestEmailsReference(db: Database.Database, schemaSql: string): void {
  const referencesBookings = () => {
    const row = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'guest_emails'")
      .get() as { sql: string } | undefined;
    return Boolean(row?.sql.includes("REFERENCES bookings(id)"));
  };

  recreateTable(db, schemaSql, "guest_emails", GUEST_EMAILS_COLUMNS, () => !referencesBookings());
}

/**
 * Фаза D: у броней, созданных до появления гостей, guest_id пустой — находим или создаём гостя
 * по контакту (в порядке создания броней, так что имя берётся из самой поздней). Новые брони
 * привязываются сразу в createBooking, поэтому после первого запуска здесь ничего не делается.
 * Индекс по guest_id — тоже здесь: в schema.sql его нельзя, на старой базе колонки ещё нет.
 */
/**
 * Контакт гостя — только телефон (задача 2). Колонки contact_type больше нет, но база на
 * сервере переживает релизы, и в ней могли остаться записи с контактом Telegram.
 *
 * Такие записи миграция НЕ удаляет и НЕ переписывает: телефона у них нет, выдумать его
 * нечем, а молча потерять единственный способ связи с гостем — хуже, чем не подняться.
 * Поэтому она останавливается и говорит, что сделать. Проверка идёт до всех пересборок:
 * после них старых значений уже не увидеть.
 */
function guardTelegramContacts(db: Database.Database): void {
  const count = (table: string) =>
    hasColumn(db, table, "contact_type")
      ? (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE contact_type <> 'phone'`).get() as {
          n: number;
        }).n
      : 0;

  const bookings = count("bookings");
  const guests = count("guests");
  if (bookings === 0 && guests === 0) return;

  throw new Error(
    `В базе есть записи с контактом Telegram: заявок — ${bookings}, гостей — ${guests}. ` +
      "Поддержка Telegram-контакта гостя удалена, и миграция не переписывает такие записи сама: " +
      "телефона у них нет.\n" +
      "Что сделать:\n" +
      "  локальная или демо-база — npm run db:clear, затем npm run db:seed -- --reset;\n" +
      "  боевая база — очистить заявки и гостей ДО выкладки новой версии.\n" +
      `База: ${DB_PATH}`
  );
}

/** Снять колонку contact_type: метка — сама колонка, нет её — делать нечего */
function dropContactType(
  db: Database.Database,
  schemaSql: string,
  table: "bookings" | "guests",
  columns: string
): void {
  recreateTable(db, schemaSql, table, columns, () => hasColumn(db, table, "contact_type"));
}

/** Колонки, переносимые при снятии contact_type */
const BOOKINGS_WITHOUT_CONTACT_TYPE = [
  "id",
  "room_id",
  "check_in",
  "check_out",
  "guests",
  "upsell_ids",
  "guest_name",
  "contact",
  "contact_email",
  "total_price",
  "status",
  "source",
  "internal_note",
  "guest_id",
  "notified_telegram",
  "notified_email",
  "created_at",
  "guest_token",
  "hold_until",
  // Добавляется в COLUMN_MIGRATIONS раньше этой пересборки (см. rebuildTables), поэтому
  // к моменту переливки уже есть — и терять её молча нельзя
  "hold_extensions",
  "updated_at",
  "confirmed_at",
  "checked_in_at",
  "checked_out_at",
  "closed_at",
  "closed_from",
  "request_id",
  "children",
  "document_acceptance",
].join(", ");

const GUESTS_WITHOUT_CONTACT_TYPE =
  "id, full_name, contact, contact_key, notes, created_at, updated_at";

function linkBookingsToGuests(db: Database.Database): void {
  db.exec("CREATE INDEX IF NOT EXISTS idx_bookings_guest ON bookings(guest_id)");

  const unlinked = () =>
    (db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE guest_id IS NULL").get() as { n: number }).n;
  if (unlinked() === 0) return;

  db.transaction(() => {
    const rows = db
      .prepare(
        "SELECT id, guest_name, contact FROM bookings WHERE guest_id IS NULL ORDER BY created_at, id"
      )
      .all() as { id: number; guest_name: string; contact: string }[];
    const link = db.prepare("UPDATE bookings SET guest_id = ? WHERE id = ?");
    for (const row of rows) {
      const guestId = upsertGuest(db, { fullName: row.guest_name, contact: row.contact });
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

/**
 * Раздел 9: у заявок и броней, принятых до появления страницы заявки, токена нет. Выдаём
 * каждой свой — ровно то, что записалось бы, существуй колонка раньше. Ссылка на такую
 * заявку начинает работать сразу после миграции, и администратор может её скопировать.
 *
 * Уникальный индекс создаётся здесь же, а не в schema.sql: там он выполнялся бы на старой
 * базе до добавления колонки. Частичный (`WHERE guest_token IS NOT NULL`) — чтобы индекс
 * можно было создать до заполнения, когда все значения ещё пусты, и чтобы пустые строки
 * не считались дубликатами друг друга.
 */
function backfillGuestTokens(db: Database.Database): void {
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_guest_token ON bookings(guest_token) WHERE guest_token IS NOT NULL"
  );

  const rows = db
    .prepare("SELECT id FROM bookings WHERE guest_token IS NULL")
    .all() as { id: number }[];
  if (rows.length === 0) return;

  db.transaction(() => {
    const setToken = db.prepare("UPDATE bookings SET guest_token = ? WHERE id = ?");
    for (const row of rows) setToken.run(createGuestToken(), row.id);
  }).immediate();
}

/**
 * Задача 11: у каждой строки есть номер заявки. Три страховки от пустого request_id, потому что
 * пустой номер выбросил бы строку из списков «по заявкам»:
 * - бэкфилл при каждом запуске — старые записи становятся заявками из одного номера;
 * - триггер на вставку — строки, вставленные старым кодом после отката (он колонки не знает)
 *   или сырым INSERT проверочного скрипта, сразу получают request_id = id. Старый код таблицу
 *   на мигрированной базе не пересобирает, поэтому триггер переживает откат;
 * - исключение своей заявки из занятости — `request_id IS NOT ?`, а не `!=`.
 *
 * Идёт после rebuildTables: пересборка удаляет таблицу вместе с её индексами и триггерами.
 */
/**
 * Адрес страницы расширенной услуги (C8) уникален. Индекс здесь, а не в schema.sql: на старой базе
 * schema.sql выполняется до добавления колонки. Частичный — у услуг без адреса NULL не повторы.
 * Есть — ничего не пишется; нет — создаётся под блокировкой записи с повторной проверкой: базу
 * разом открывают воркеры сборки
 */
function ensureServiceSlugIndex(db: Database.Database): void {
  const exists = () => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_services_slug'").get() !== undefined;
  if (exists()) return;
  db.transaction(() => {
    if (!exists()) db.exec("CREATE UNIQUE INDEX idx_services_slug ON services(slug) WHERE slug IS NOT NULL");
  }).immediate();
}

function ensureRequestIds(db: Database.Database): void {
  db.exec("CREATE INDEX IF NOT EXISTS idx_bookings_request ON bookings(request_id)");
  db.exec(
    `CREATE TRIGGER IF NOT EXISTS trg_bookings_request_id AFTER INSERT ON bookings
     FOR EACH ROW WHEN NEW.request_id IS NULL
     BEGIN
       UPDATE bookings SET request_id = NEW.id WHERE id = NEW.id;
     END`
  );

  const empty = () =>
    (db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE request_id IS NULL").get() as { n: number }).n;
  if (empty() === 0) return;

  db.transaction(() => {
    db.prepare("UPDATE bookings SET request_id = id WHERE request_id IS NULL").run();
  }).immediate();
}

export function runMigrations(db: Database.Database, schemaSql: string): void {
  // До стража: испорченная ссылка guest_emails (см. repairGuestEmailsReference) ломает
  // и запись истории писем, и удаление заявок. Если сначала остановиться на Telegram-записях,
  // получится тупик: миграция не идёт, а очистка, которую она предлагает, на такой базе
  // не проходит. Починка ссылки Telegram-записей не касается, поэтому её можно делать раньше.
  repairGuestEmailsReference(db, schemaSql);

  // Дальше — страж: остальные шаги переливают таблицы уже без contact_type, и после них
  // Telegram-записей было бы не отличить от телефонных.
  guardTelegramContacts(db);

  /**
   * Пересборка таблицы здесь делается так: переименовать старую, создать новую по schema.sql,
   * перелить, старую удалить. При включённых внешних ключах ALTER TABLE RENAME заодно
   * переписывает ссылки на таблицу в ЧУЖИХ определениях: внешний ключ guest_emails начинает
   * указывать на bookings_legacy, и удалить её уже нельзя — FOREIGN KEY constraint failed.
   *
   * Поэтому на время пересборки ключи выключаются — порядок из документации SQLite для
   * изменений схемы, которые ALTER TABLE не выражает. Так RENAME чужих определений не трогает,
   * и guest_emails продолжает ссылаться на bookings, которую schema.sql тут же создаёт заново.
   *
   * PRAGMA foreign_keys не действует внутри транзакции, поэтому переключается снаружи. Обратно
   * включается в любом случае, включая исключение, — иначе настройка пережила бы миграцию и
   * повлияла на обычную работу. После пересборки — foreign_key_check: раз проверку отключали,
   * надо доказать, что ничего не разъехалось, а не полагаться на это.
   */
  const foreignKeys = db.pragma("foreign_keys", { simple: true });
  db.pragma("foreign_keys = OFF");
  try {
    rebuildTables(db, schemaSql);
    const broken = db.pragma("foreign_key_check") as unknown[];
    if (broken.length > 0) {
      throw new Error(
        `[db migrate] после пересборки таблиц нарушены внешние ключи (${broken.length}). ` +
          "База не изменена дальше этого места; сообщите разработчику."
      );
    }
  } finally {
    db.pragma(`foreign_keys = ${foreignKeys ? "ON" : "OFF"}`);
  }

  linkBookingsToGuests(db);
  ensureServiceSlugIndex(db);

  // Защита привязки изображений (C7, M1): после addMissingColumns — триггеры читают
  // media.trashed_at и пишут media.orphaned_at
  ensureMediaLinkGuards(db);

  // После addMissingColumns: заполнять колонки можно только когда они уже есть
  backfillRequestHolds(db);
  backfillGuestTokens(db);

  ensureRequestIds(db);
  // Последним: разделение разошедшихся заявок опирается на заполненный request_id
  repairRequestIntegrity(db, (message) => console.warn(`[db migrate] ${message}`));
}

function rebuildTables(db: Database.Database, schemaSql: string): void {
  rebuildBookingsForLifecycle(db, schemaSql);
  rebuildGuestEmailsForDemoOutcome(db, schemaSql);

  // contact_email добавляется в COLUMN_MIGRATIONS, а переливка при снятии contact_type
  // перечисляет колонки поимённо — поэтому сначала колонка, потом пересборка.
  addMissingColumns(db);
  dropContactType(db, schemaSql, "bookings", BOOKINGS_WITHOUT_CONTACT_TYPE);
  dropContactType(db, schemaSql, "guests", GUESTS_WITHOUT_CONTACT_TYPE);

  // Ещё раз: пересборки bookings выше могли увести ссылку заново
  repairGuestEmailsReference(db, schemaSql);
}
