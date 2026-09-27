import { db } from "@/lib/db";

/**
 * Первый запуск нового отеля: создаёт базу (файл, схема, услуги из конфига) и учётную запись
 * администратора из ADMIN_EMAIL/ADMIN_PASSWORD до того, как сайт начнёт принимать запросы.
 *
 *   npm run db:ensure-admin
 *
 * Всю работу делает импорт `@/lib/db` — тот же код, что у сайта (lib/db/firstRun.ts); здесь
 * только итог для журнала выкладки. Сайт создаёт то же самое сам при первом обращении к базе,
 * отдельный шаг нужен, чтобы первый запуск был явным: результат виден сразу, а не в журнале
 * службы после первого посетителя.
 *
 * Идемпотентно: на непустой таблице users ничего не меняет, в том числе если ADMIN_EMAIL и
 * ADMIN_PASSWORD с тех пор поменялись (смена пароля — scripts/set-admin-password.sh).
 * Безопасно рядом с работающим сайтом и при нескольких запусках сразу: проверка и вставка идут
 * под блокировкой записи.
 */
function main() {
  const { count } = db.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number };

  if (count > 0) {
    console.log(`Учётных записей в базе: ${count}. Вход в /admin — по ним.`);
    return;
  }

  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
    console.warn("ADMIN_EMAIL/ADMIN_PASSWORD не заданы — учётная запись не создана, вход в /admin невозможен.");
    return;
  }

  console.error("Учётная запись не создалась, хотя логин и пароль заданы.");
  process.exit(1);
}

main();
