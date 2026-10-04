import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Копия базы с заявками на 1–5 номеров — для ручного прохода по списку, карточке, шахматке,
 * гостям, дашборду и странице гостя (задача 11, этап 2).
 *
 *   npm run db:multiroom-demo
 *
 * РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ. Копия снимается через `backup()` (база в режиме WAL — простое
 * копирование файла могло бы промахнуться мимо части записей, живущих в журнале) в
 * `data/multiroom-demo.db` и НЕ удаляется по завершении — это отдельная база для повторного
 * открытия сервером, а не одноразовая проверка.
 *
 * Сайт и админка пока не умеют создавать заявку на несколько номеров (это этапы 3 и 5) —
 * заявки заводятся напрямую слоем записи этапа 1 (`insertRequestRows`), в обход ручек.
 *
 * Категории — из конфига отеля по кругу (если их меньше пяти, номера внутри заявки повторяют
 * категории), без детей и услуг — таков шаблон проверки этого этапа. Гости — по 2 взрослых
 * на номер. Заявки на 1 номер заведены тоже: ими проверяется, что рядом с многономерными
 * заявка из одного номера в списке/карточке/шахматке выглядит как раньше.
 *
 * Повторный запуск создаёт заявки заново поверх той же копии (копия каждый раз снимается
 * с рабочей базы заново) — дублей не будет, но правки, внесённые вручную в саму копию
 * (например, подтверждение заявки в админке), при повторном запуске потеряются.
 */

const SOURCE = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
const COPY = path.join(process.cwd(), "data", "multiroom-demo.db");

interface Scenario {
  what: string;
  roomsCount: number;
  status: "pending" | "confirmed";
  /** Смещение заезда в днях от сегодня; выезд — на три ночи позже */
  from: number;
}

const SCENARIOS: Scenario[] = [
  { what: "новая заявка, 1 номер (для сравнения)", roomsCount: 1, status: "pending", from: 30 },
  { what: "новая заявка, 2 номера", roomsCount: 2, status: "pending", from: 34 },
  { what: "новая заявка, 3 номера", roomsCount: 3, status: "pending", from: 38 },
  { what: "подтверждена, 4 номера", roomsCount: 4, status: "confirmed", from: 42 },
  { what: "подтверждена, 5 номеров", roomsCount: 5, status: "confirmed", from: 46 },
];

async function main() {
  if (!fs.existsSync(SOURCE)) {
    throw new Error(`Нет базы ${SOURCE}. Запустите сначала «npm run db:seed».`);
  }

  const source = new Database(SOURCE, { readonly: true });
  await source.backup(COPY);
  source.close();

  // Модули базы читают DATABASE_PATH при загрузке, поэтому импорт только теперь —
  // статический импорт наверху файла открыл бы демо-базу до подмены пути
  process.env.DATABASE_PATH = COPY;
  const { insertRequestRows } = await import("@/lib/db/bookings");
  const { hotelToday, shiftDays } = await import("@/lib/dates");
  const { holdUntilForNewRecord } = await import("@/lib/roomHold");
  const { getActiveRooms } = await import("@/lib/rooms");
  const { calculateTotal, nightsBetween } = await import("@/lib/pricing");

  const categories = getActiveRooms();
  if (categories.length === 0) {
    throw new Error("В конфиге нет ни одного продающегося номера.");
  }

  const today = hotelToday();
  console.log(`Копия базы: ${path.relative(process.cwd(), COPY)}\n`);

  for (const scenario of SCENARIOS) {
    const checkIn = shiftDays(today, scenario.from);
    const checkOut = shiftDays(checkIn, 3);
    const nights = nightsBetween(checkIn, checkOut);

    const rooms = Array.from({ length: scenario.roomsCount }, (_, index) => {
      const category = categories[index % categories.length];
      return {
        roomId: category.id,
        guests: 2,
        children: null,
        upsellIds: [],
        totalPrice: calculateTotal({ pricePerNight: category.pricePerNight, nights, guests: 2, services: [] }),
      };
    });

    const booking = insertRequestRows(
      {
        checkIn,
        checkOut,
        guestName: `Демо ${scenario.roomsCount} ${scenario.roomsCount === 1 ? "номер" : "номера"}`,
        contact: `+7 900 000-92-${String(scenario.roomsCount).padStart(2, "0")}`,
        status: scenario.status,
        source: "admin",
        internalNote: `Демо задачи 11 (npm run db:multiroom-demo): ${scenario.what}`,
        holdUntil: scenario.status === "pending" ? holdUntilForNewRecord("pending") : null,
      },
      rooms
    );

    console.log(`№${booking.requestId}  ${scenario.what}  (${checkIn} → ${checkOut})`);
  }

  console.log("\nСервер против копии базы:");
  console.log(`   DATABASE_PATH=${path.relative(process.cwd(), COPY)} npm run dev`);
  console.log("\nАдминка: /admin/bookings, /admin/chessboard, /admin/guests, /admin/ (дашборд).");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
