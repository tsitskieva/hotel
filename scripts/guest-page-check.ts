import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Заявки во всех состояниях сразу — чтобы страницу заявки (раздел 9) можно было открыть
 * в браузере в каждом из них, а не вообразить.
 *
 *   npm run check:guest-page
 *
 * ДЕМО-БАЗА НЕ ТРОГАЕТСЯ. Скрипт делает её копию и заводит записи только там. Демо-данные
 * готовят к показу клиенту, и подмешивать в них проверочные заявки нельзя — а удалять
 * их потом руками значит рано или поздно забыть.
 *
 * Копия снимается через `backup()`, а не копированием файла: база работает в режиме WAL,
 * и часть записей в момент копирования живёт в отдельном файле журнала.
 *
 * Дальше сервер запускается против копии — команда печатается в конце.
 */

const SOURCE = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
const COPY = path.join(process.cwd(), "data", "guest-page-check.db");

interface Case {
  what: string;
  status: string;
  /** Смещение заезда в днях от сегодня; выезд — на три ночи позже */
  from: number;
  /** Срок удержания: «активен», «истёк» или «нет» (у остальных статусов его не бывает) */
  hold: "active" | "expired" | "none";
  /** Администратор продлил удержание (задача 6): срок из `hold` записан уже продлением */
  extended?: boolean;
  /**
   * Заявка на вторую категорию, которую в копии снимают с продажи (задача 10): кнопка отказа
   * должна вести просто на форму, без категории
   */
  withdrawnRoom?: boolean;
}

const CASES: Case[] = [
  { what: "новая заявка, номер придержан", status: "pending", from: 14, hold: "active" },
  { what: "новая заявка, срок удержания истёк", status: "pending", from: 14, hold: "expired" },
  { what: "новая заявка, удержание продлено", status: "pending", from: 14, hold: "active", extended: true },
  { what: "новая заявка, продлённый срок истёк", status: "pending", from: 14, hold: "expired", extended: true },
  { what: "подтверждена", status: "confirmed", from: 14, hold: "none" },
  { what: "гость заселился", status: "checked_in", from: 0, hold: "none" },
  { what: "гость выехал", status: "checked_out", from: -5, hold: "none" },
  { what: "неявка", status: "no_show", from: -5, hold: "none" },
  { what: "отменена", status: "cancelled", from: 14, hold: "none" },
  { what: "отклонена, категория в продаже", status: "declined", from: 14, hold: "none" },
  { what: "отклонена, категория снята с продажи", status: "declined", from: 14, hold: "none", withdrawnRoom: true },
  // Ссылка живёт до выезда плюс запас — этот выезд заведомо за его пределами
  { what: "ссылка устарела (выезд давно прошёл)", status: "checked_out", from: -400, hold: "none" },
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
  const { createBooking, getRequestRows, insertRequestRows, setRequestHold } = await import("@/lib/db/bookings");
  const { hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
  const { holdUntilForNewRecord } = await import("@/lib/roomHold");
  const { guestRequestPath } = await import("@/lib/guestLink");
  const { getActiveRooms, getRoomById } = await import("@/lib/rooms");
  const { saveRoomCore } = await import("@/lib/db/rooms");
  const { guestStatusView } = await import("@/lib/guestStatus");
  const { calculateTotal, nightsBetween } = await import("@/lib/pricing");

  const [room, withdrawnRoom] = getActiveRooms();
  if (!room) throw new Error("В конфиге нет ни одного продающегося номера.");
  // Снять вторую категорию с продажи — только в копии; цену и описание администратора не трогаем.
  // У отеля с одной категорией в продаже снимать нечего: иначе на сайте не останется ни одной,
  // и случай пропускается с предупреждением, а не роняет проверку остальных.
  if (withdrawnRoom) {
    saveRoomCore(withdrawnRoom.id, {
      pricePerNight: withdrawnRoom.pricePerNight,
      description: withdrawnRoom.description,
      isActive: false,
    });
  }
  const cases = CASES.filter((item) => !item.withdrawnRoom || withdrawnRoom);
  const declinedHrefs: { what: string; href: string | undefined; expected: string }[] = [];

  const today = hotelToday();
  const now = new Date();
  // Заведомо в прошлом: этим проверяется заявка, отпустившая номер
  const expiredHold = toSqliteTimestamp(new Date(now.getTime() - 3_600_000));

  console.log(`Копия базы: ${path.relative(process.cwd(), COPY)}\n`);

  if (!withdrawnRoom) {
    console.log("ПРЕДУПРЕЖДЕНИЕ: в продаже одна категория — случай «отклонена, категория снята с продажи» пропущен.\n");
  }

  for (const item of cases) {
    const checkIn = shiftDays(today, item.from);
    const checkOut = shiftDays(checkIn, 3);
    const stayRoom = item.withdrawnRoom && withdrawnRoom ? withdrawnRoom : room;
    const holdUntil =
      item.hold === "active"
        ? holdUntilForNewRecord("pending", now)
        : item.hold === "expired"
          ? expiredHold
          : null;

    const booking = createBooking({
      roomId: stayRoom.id,
      checkIn,
      checkOut,
      guests: 2,
      upsellIds: [],
      guestName: "Проверка страницы заявки",
      contact: "+7 900 000-00-99",
      totalPrice: calculateTotal({
        pricePerNight: stayRoom.pricePerNight,
        nights: nightsBetween(checkIn, checkOut),
        guests: 2,
        services: [],
      }),
      status: item.status as Parameters<typeof createBooking>[0]["status"],
      source: "admin",
      internalNote: `Проверочная запись: ${item.what}`,
      holdUntil,
    });

    if (item.extended && holdUntil) {
      // Строка истории как у настоящего продления: срок в колонке — уже продлённый, а исходный
      // (на сутки раньше) — в истории. Проверка занятости здесь не нужна: заявка проверочная.
      const earlier = toSqliteTimestamp(new Date(now.getTime() - 86_400_000));
      setRequestHold(booking.requestId, 1, holdUntil, { at: earlier, from: earlier, to: holdUntil });
    }

    if (item.status === "declined") {
      declinedHrefs.push({
        what: item.what,
        href: guestStatusView(booking).action?.href,
        expected: getRoomById(stayRoom.id)?.isActive
          ? `/?room=${encodeURIComponent(stayRoom.id)}#booking`
          : "/#booking",
      });
    }

    console.log(`№${booking.id}  ${item.what}`);
    console.log(`   http://localhost:3000${guestRequestPath(booking.guestToken)}\n`);
  }

  // Многономерные заявки (задача 11, этап 2) — сайт и админка пока не умеют их создавать,
  // поэтому заводим напрямую слоем записи этапа 1 (insertRequestRows), в обход ручек.
  // Категории без детей и услуг — шаблон проверки этого этапа. Ссылка печатается по КАЖДОЙ
  // строке, не только по якорю: любой токен заявки обязан открывать её целиком (раздел 8
  // файла состояния).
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

    const multiHold = holdUntilForNewRecord("pending", now);
    const pendingMulti = insertRequestRows(
      {
        checkIn: multiCheckIn,
        checkOut: multiCheckOut,
        guestName: "Проверка страницы заявки — группа",
        contact: "+7 900 000-00-98",
        status: "pending",
        source: "admin",
        internalNote: "Проверочная запись: многономерная, новая",
        holdUntil: multiHold,
      },
      [multiRoom(0), multiRoom(1), multiRoom(2)]
    );
    console.log(`№${pendingMulti.requestId}  новая заявка на 3 номера, номер придержан`);
    for (const row of getRequestRows(pendingMulti.requestId)) {
      console.log(`   http://localhost:3000${guestRequestPath(row.guestToken)}`);
    }
    console.log();

    const confirmedMulti = insertRequestRows(
      {
        checkIn: shiftDays(multiCheckIn, 20),
        checkOut: shiftDays(multiCheckOut, 20),
        guestName: "Проверка страницы заявки — группа подтверждена",
        contact: "+7 900 000-00-97",
        status: "confirmed",
        source: "admin",
        internalNote: "Проверочная запись: многономерная, подтверждена",
        holdUntil: null,
      },
      [multiRoom(1), multiRoom(2)]
    );
    console.log(`№${confirmedMulti.requestId}  подтверждена, 2 номера`);
    for (const row of getRequestRows(confirmedMulti.requestId)) {
      console.log(`   http://localhost:3000${guestRequestPath(row.guestToken)}`);
    }
    console.log();
  }

  if (withdrawnRoom) console.log(`Категория «${withdrawnRoom.name}» в копии снята с продажи.\n`);

  // Куда ведёт кнопка под отказом (задача 10) — проверяется здесь, а не только глазами
  const wrong = declinedHrefs.filter((item) => item.href !== item.expected);
  for (const item of declinedHrefs) {
    console.log(`${item.href === item.expected ? "PASS" : "FAIL"}  кнопка отказа, ${item.what}: ${item.href}`);
  }
  console.log();
  const declinedCases = cases.filter((item) => item.status === "declined").length;
  if (wrong.length > 0 || declinedHrefs.length !== declinedCases) {
    throw new Error("Кнопка «Подобрать другие даты» ведёт не туда — см. FAIL выше.");
  }

  await printStatusTexts();

  console.log("Неверный токен (должен ответить тем же экраном, что и устаревшая ссылка):");
  console.log(`   http://localhost:3000/request/${"z".repeat(32)}\n`);
  console.log("Сервер против копии базы:");
  console.log(`   DATABASE_PATH=${path.relative(process.cwd(), COPY)} npm run dev`);
}

/**
 * Тексты всех веток на заданных моментах.
 *
 * Браузером проверяется не всё: ветка «номер придержан, ответ в течение срока ответа»
 * видна только пока идёт окно обработки заявок, а вечером её честно вытесняет либо
 * «ответит завтра после 09:00», либо истёкший срок удержания. Здесь моменты задаются
 * явно, поэтому проверка не зависит от того, когда её запустили.
 */
async function printStatusTexts() {
  const { guestStatusView } = await import("@/lib/guestStatus");
  const { hotelInstant, hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
  const { computeRequestHold } = await import("@/lib/roomHold");

  const today = hotelToday();
  /** Заявка, пришедшая в 10:00, — обычный случай внутри окна обработки */
  const morning = hotelInstant(today, 10, 0);
  /** Заявка, пришедшая в 23:40, — после закрытия окна */
  const night = hotelInstant(today, 23, 40);

  const pending = (createdAt: Date) => ({
    status: "pending" as const,
    checkIn: shiftDays(today, 14),
    createdAt: toSqliteTimestamp(createdAt),
    holdUntil: toSqliteTimestamp(computeRequestHold(createdAt).until),
    holdExtensions: [] as { at: string; from: string | null; to: string }[],
  });
  /** Та же заявка в 10:00, а администратор продлил её до 21:00 следующих суток */
  const extended = (createdAt: Date) => {
    const base = pending(createdAt);
    const to = toSqliteTimestamp(hotelInstant(shiftDays(today, 1), 21, 0));
    return { ...base, holdUntil: to, holdExtensions: [{ at: toSqliteTimestamp(hotelInstant(today, 11, 0)), from: base.holdUntil, to }] };
  };

  const cases = [
    { what: "заявка в 10:00, смотрим в 11:00", booking: pending(morning), now: hotelInstant(today, 11, 0) },
    { what: "заявка в 23:40, смотрим в 23:50", booking: pending(night), now: hotelInstant(today, 23, 50) },
    {
      what: "заявка в 10:00, смотрим на следующий день",
      booking: pending(morning),
      now: hotelInstant(shiftDays(today, 1), 12, 0),
    },
    {
      what: "заявка в 10:00 продлена до 21:00 завтра, смотрим завтра в 12:00",
      booking: extended(morning),
      now: hotelInstant(shiftDays(today, 1), 12, 0),
    },
    {
      what: "та же, смотрим завтра в 21:30 — продлённый срок истёк",
      booking: extended(morning),
      now: hotelInstant(shiftDays(today, 1), 21, 30),
    },
  ];

  console.log("Тексты веток новой заявки на заданных моментах:\n");
  for (const item of cases) {
    // Полю достаточно тех колонок, которые читает guestStatusView
    const view = guestStatusView(item.booking as never, item.now);
    console.log(`• ${item.what}`);
    console.log(`  ${view.heading}`);
    console.log(`  ${view.body}`);
    if (view.submitted) console.log(`  ${view.submitted}`);
    console.log();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
