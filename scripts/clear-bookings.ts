import { db } from "@/lib/db";

/**
 * Полная очистка живых данных заявок: гости, брони и история писем им (guest_emails).
 *
 * Номера и их цены/настройки (room_overrides), услуги (services) и учётную запись
 * администратора (users) не трогает — это конфигурация клиента, а не демо-данные.
 *
 * Демо-данные заново не генерирует: после запуска список заявок в админке пуст.
 * Перед показом отелю — отдельная команда: npm run db:seed -- --reset.
 *
 * Идемпотентна: повторный запуск на уже пустых таблицах ничего не ломает и не падает.
 *
 *   npm run db:clear
 */

function main() {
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
}

main();
