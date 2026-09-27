import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { hashPassword } from "@/lib/auth/password";

/**
 * Первое наполнение новой базы: учётная запись администратора и услуги из конфига. Вызывается
 * из lib/db.ts при каждой загрузке модуля и на заполненной базе ничего не делает.
 *
 * Отдельным модулем, а не в users.ts и services.ts, потому что ЭТОТ МОДУЛЬ НЕ ИМПОРТИРУЕТ
 * `@/lib/db`. Раньше функции лежали рядом с запросами, которые импортируют `db`, и получался
 * цикл lib/db.ts ⇄ lib/db/users.ts. Если первым модулем базы в процессе оказывался
 * lib/db/users.ts (маршрут входа в админку), lib/db.ts исполнялся посреди его импортов, и
 * `hashPassword` ещё не был подключён: TypeError при создании учётной записи. Упавшее
 * исполнение lib/db.ts Next запоминает на весь процесс, и все маршруты API отдавали 500
 * до перезапуска, а `next build` на пустой базе падал (задача 19).
 *
 * Проверка «пусто ли» и вставка идут одной транзакцией BEGIN IMMEDIATE, потому что базу
 * одновременно открывают несколько процессов: воркеры `next build`, `db:ensure-admin` рядом
 * с работающим сайтом. Без блокировки записи двое видели пустую таблицу, и второй падал на
 * UNIQUE. С блокировкой второй ждёт первого (busy timeout better-sqlite3 — 5 с) и видит, что
 * данные уже есть.
 */

function isEmpty(database: Database.Database, table: "users" | "services"): boolean {
  return database.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get() === undefined;
}

/**
 * Единственная учётная запись администратора из ADMIN_EMAIL/ADMIN_PASSWORD, только пока таблица
 * users пуста; позже смена переменных на существующую запись не влияет. Без обеих переменных не
 * создаёт ничего: вход остаётся невозможен, а не молча открыт с паролем по умолчанию.
 */
export function ensureAdminSeeded(database: Database.Database): void {
  if (!isEmpty(database, "users")) return;

  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.warn(
      "ADMIN_EMAIL/ADMIN_PASSWORD не заданы в .env — вход в /admin невозможен, пока учётные данные не сконфигурированы."
    );
    return;
  }

  // Хеш — до транзакции: scrypt занимает десятки миллисекунд, блокировку записи на это время не держим
  const passwordHash = hashPassword(password);
  const created = database
    .transaction(() => {
      if (!isEmpty(database, "users")) return false;
      database
        .prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')")
        .run(email, passwordHash);
      return true;
    })
    .immediate();

  if (created) console.info("Создана учётная запись администратора из ADMIN_EMAIL/ADMIN_PASSWORD.");
}

/**
 * Услуги из config/site.config.ts, только пока таблица services пуста. Дальше конфиг в рантайме
 * не читается, и услуги меняются в админке. Для reskin под другой отель конфиг остаётся
 * стартовой точкой на чистой базе.
 */
export function ensureServicesSeeded(database: Database.Database): void {
  if (!isEmpty(database, "services")) return;

  const insert = database.prepare(
    `INSERT INTO services (id, name, description, price, unit, photo, sort_order)
     VALUES (@id, @name, @description, @price, @unit, @photo, @sortOrder)`
  );
  database
    .transaction(() => {
      if (!isEmpty(database, "services")) return;
      siteConfig.services.forEach((service, index) => {
        insert.run({ ...service, photo: service.photo ?? "", sortOrder: index });
      });
    })
    .immediate();
}
