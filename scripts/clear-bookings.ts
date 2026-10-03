import Database from "better-sqlite3";
import { DB_PATH } from "@/lib/db/path";

/**
 * Полная очистка живых данных заявок: гости, брони и история писем им (guest_emails).
 *
 * Номера и их цены/настройки (room_categories, room_overrides), услуги (services) и учётную запись
 * администратора (users) не трогает — это конфигурация клиента, а не демо-данные.
 *
 * Демо-данные заново не генерирует: после запуска список заявок в админке пуст.
 * Перед показом отелю — отдельная команда: npm run db:seed -- --reset.
 *
 * Идемпотентна: повторный запуск на уже пустых таблицах ничего не ломает и не падает.
 *
 *   npm run db:clear
 *
 * Соединение своё, а не общее из lib/db.ts, и это важно: lib/db.ts при загрузке гоняет
 * миграции, а миграция останавливается на базе с Telegram-контактами гостей и предлагает
 * как раз эту команду. Через общее соединение команда падала бы ровно на том, что чинит.
 * Для DELETE ни схема, ни миграции не нужны — нужны только сами таблицы.
 */

function main() {
  const db = new Database(DB_PATH);
  // Строки удаляются от детей к родителям, поэтому внешние ключи здесь ничего не стерегут.
  // Зато они мешают: у баз, переживших старые пересборки таблиц, ссылка guest_emails могла
  // уехать на давно удалённую bookings_legacy (lib/db/migrate.ts), и тогда обычный DELETE
  // падает с «no such table». Команда очистки обязана срабатывать и на такой базе — иначе
  // чинить нечем: миграция сама предлагает её запустить.
  db.pragma("foreign_keys = OFF");
  const { count } = db.prepare("SELECT COUNT(*) as count FROM bookings").get() as { count: number };
  const { count: guestCount } = db.prepare("SELECT COUNT(*) as count FROM guests").get() as {
    count: number;
  };

  const run = db.transaction(() => {
    // guest_emails первой: у неё FOREIGN KEY на bookings(id), и удалить брони, пока на
    // них есть ссылки, не даст SQLite. Тот же порядок, что в scripts/seed.ts --reset.
    db.prepare("DELETE FROM guest_emails").run();
    db.prepare("DELETE FROM bookings").run();
    db.prepare("DELETE FROM guests").run();
    db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('bookings', 'guests', 'guest_emails')").run();
  });

  run();

  console.log(`Очищено: ${count} заявок/броней, ${guestCount} гостей и вся история писем.`);
  console.log("Номера, услуги и вход администратора не тронуты. Список заявок теперь пуст.");
  console.log("Демо-данные для показа: npm run db:seed -- --reset");
  db.close();
}

main();
