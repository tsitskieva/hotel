import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Собирает все три письма гостю и кладёт их в папку просмотра — чтобы вид письма можно было
 * открыть в браузере, а не вообразить.
 *
 *   npm run check:mail
 *
 * ДЕМО-БАЗА НЕ ТРОГАЕТСЯ, как и в check:guest-page: скрипт делает копию и заводит записи
 * только там. Демо-данные готовят к показу клиенту, и подмешивать в них проверочные заявки
 * нельзя — а удалять их потом руками значит рано или поздно забыть.
 *
 * Ничего никуда не отправляется: MAIL_PREVIEW_DIR включает запись писем в файлы вместо SMTP.
 */

const SOURCE = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
const COPY = path.join(process.cwd(), "data", "mail-check.db");
const PREVIEW_DIR = process.env.MAIL_PREVIEW_DIR ?? path.join(process.cwd(), "tmp", "mail");
/** Адрес сайта для ссылок: в письме относительной ссылки не бывает (lib/siteUrl.ts) */
const SITE_URL = process.env.PUBLIC_SITE_URL ?? "http://localhost:3000";

/** Статус записи → какое письмо ей полагается. Заселение, выезд и неявка писем не шлют. */
const CASES = [
  { what: "заявка принята", status: "pending" as const },
  { what: "бронирование подтверждено", status: "confirmed" as const },
  { what: "заявка закрыта", status: "cancelled" as const },
  { what: "заявка отклонена — тема об отказе, в истории вид closed", status: "declined" as const },
  { what: "гость заехал — письма быть не должно", status: "checked_in" as const },
  { what: "гость выехал — письма быть не должно", status: "checked_out" as const },
  { what: "неявка — письма быть не должно", status: "no_show" as const },
];

async function main() {
  if (!fs.existsSync(SOURCE)) {
    throw new Error(`Нет базы ${SOURCE}. Запустите сначала «npm run db:seed».`);
  }

  const source = new Database(SOURCE, { readonly: true });
  await source.backup(COPY);
  source.close();

  // Модули базы и почты читают окружение при загрузке, поэтому импорт только теперь
  process.env.DATABASE_PATH = COPY;
  process.env.MAIL_PREVIEW_DIR = PREVIEW_DIR;

  const { createBooking, insertRequestRows } = await import("@/lib/db/bookings");
  const { findGuestEmails } = await import("@/lib/db/guestEmails");
  const { hotelToday, shiftDays } = await import("@/lib/dates");
  const { holdUntilForNewRecord } = await import("@/lib/roomHold");
  const { notifyGuestEmail } = await import("@/lib/notifications");
  const { getActiveRooms } = await import("@/lib/rooms");
  const { calculateTotal, nightsBetween } = await import("@/lib/pricing");

  const room = getActiveRooms()[0];
  if (!room) throw new Error("В конфиге нет ни одного продающегося номера.");

  const today = hotelToday();
  console.log(`Копия базы: ${path.relative(process.cwd(), COPY)}`);
  console.log(`Письма: ${path.relative(process.cwd(), PREVIEW_DIR)}\n`);

  for (const item of CASES) {
    // Заезд в прошлом только там, где он уже состоялся: иначе запись противоречила бы статусу
    const checkIn = shiftDays(today, item.status === "checked_out" || item.status === "no_show" ? -5 : 14);
    const checkOut = shiftDays(checkIn, 3);

    const booking = createBooking({
      roomId: room.id,
      checkIn,
      checkOut,
      guests: 2,
      upsellIds: [],
      guestName: "Проверка писем",
      contact: "+7 900 000-00-99",
      contactEmail: "guest@example.com",
      totalPrice: calculateTotal({
        pricePerNight: room.pricePerNight,
        nights: nightsBetween(checkIn, checkOut),
        guests: 2,
        services: [],
      }),
      status: item.status,
      source: "admin",
      internalNote: `Проверочная запись: ${item.what}`,
      holdUntil: holdUntilForNewRecord(item.status),
    });

    const outcome = await notifyGuestEmail(booking, SITE_URL);
    const logged = findGuestEmails(booking.id);

    console.log(`№${booking.id}  ${item.what}`);
    console.log(`   отправка: ${outcome ?? "письма нет"}, записей в истории: ${logged.length}\n`);
  }

  // Многономерные заявки (задача 11, этап 2) — сайт и админка пока не умеют их создавать,
  // поэтому заводим напрямую слоем записи этапа 1 (insertRequestRows), в обход ручек.
  // Категории без детей и услуг — шаблон проверки этого этапа.
  const multiCategories = getActiveRooms();
  if (multiCategories.length === 0) {
    console.log("ПРЕДУПРЕЖДЕНИЕ: нет ни одной категории в продаже — многономерные случаи пропущены.\n");
  } else {
    const multiCheckIn = shiftDays(today, 40);
    const multiCheckOut = shiftDays(multiCheckIn, 3);
    const multiNights = nightsBetween(multiCheckIn, multiCheckOut);

    function multiRoom(index: number) {
      const category = multiCategories[index % multiCategories.length];
      return {
        roomId: category.id,
        guests: 2,
        children: null,
        upsellIds: [],
        totalPrice: calculateTotal({ pricePerNight: category.pricePerNight, nights: multiNights, guests: 2, services: [] }),
      };
    }

    const multiCases = [
      { what: "заявка принята — группа на 3 номера", status: "pending" as const, roomsCount: 3 },
      { what: "бронирование подтверждено — группа на 2 номера", status: "confirmed" as const, roomsCount: 2 },
    ];

    for (const item of multiCases) {
      const booking = insertRequestRows(
        {
          checkIn: multiCheckIn,
          checkOut: multiCheckOut,
          guestName: "Проверка писем — группа",
          contact: "+7 900 000-00-96",
          contactEmail: "guest@example.com",
          status: item.status,
          source: "admin",
          internalNote: `Проверочная запись: ${item.what}`,
          holdUntil: holdUntilForNewRecord(item.status),
        },
        Array.from({ length: item.roomsCount }, (_, index) => multiRoom(index))
      );

      const outcome = await notifyGuestEmail(booking, SITE_URL);
      const logged = findGuestEmails(booking.requestId);

      console.log(`№${booking.requestId}  ${item.what}`);
      console.log(`   отправка: ${outcome ?? "письма нет"}, записей в истории: ${logged.length}\n`);
    }
  }

  console.log("Откройте .html из папки писем в браузере — в том числе в мобильной ширине.");
  console.log(".txt рядом — та же версия без оформления, её читают почтовые клиенты без HTML.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
