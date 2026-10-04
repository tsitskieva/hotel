import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Сценарии А–Г для ручных проверок в браузере (план задачи 16, tmp/plans/task-16-plan.md):
 * заводит в локальную базу занятость, на которой видно каждое сообщение «почему нельзя и что
 * делать». Даты — смещения от сегодняшнего дня отеля; при запуске 27 сентября 2026 они
 * совпадают с исходными датами сценариев.
 *
 *   npm run db:scenarios
 *
 *   А  +44…+47 (10–13 ноября)   третья категория в продаже («Люкс»): все номера — подтверждённые
 *                               брони. Занята одна категория, остальные свободны.
 *   Б  +54…+57 (20–23 ноября)   все категории в продаже, все номера — подтверждённые брони.
 *                               «На эти даты всё занято».
 *   В  +70…+71 (ночь 6→7 декабря) вторая категория («Панорамный»), все номера на одну ночь.
 *                               Выезд 6 декабря выбирается, 7-го и позже — нет.
 *   Г  +78…+81 (14–17 декабря)  третья категория («Люкс»), все номера — заявки, поданные двое
 *                               суток назад: срок удержания истёк, номер свободен, а заявки
 *                               висят в «В работе» и в шахматке.
 *   Свободно: +88…+91 (24–27 декабря) — сюда команда ничего не кладёт; «4 взрослых» данных
 *   не требует (вместимость — из конфига).
 *
 * Категории берутся по позиции среди продающихся, как в сиде: при другом наборе номеров
 * сценарии ложатся на другие категории (при меньшем числе категорий — по кругу).
 *
 * Повторный запуск без дублей: записи сценариев узнаются по имени гостя «Сц-…», удаляются вместе
 * с историей писем и создаются заново от нового «сегодня». Прочие заявки не трогаются. Если
 * на даты сценария номер уже занят чужой записью, бронь сценария пропускается с сообщением —
 * перебронирования команда не создаёт. Убрать всё: npm run db:seed -- --reset (или db:clear).
 *
 * ПИСЕМ НЕТ: записи создаются напрямую в базе (createBooking), без модулей уведомлений; почты у
 * гостей сценариев нет. Телефоны — +7 900 000-91-NN, тестовые.
 *
 * ТОЛЬКО ЛОКАЛЬНАЯ БАЗА. Команда отказывается работать при NODE_ENV=production, если путь к базе
 * похож на серверный (/var/www/…, …/shared/…) или лежит вне папки проекта и временной папки ОС.
 * Проверки стоят до открытия базы: модули базы грузятся уже после них (import в main), потому
 * что само открытие соединения гоняет миграции.
 */

const DB_FILE = path.resolve(process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db"));

function refusal(): string | null {
  if (process.env.NODE_ENV === "production") {
    return "Включён рабочий режим (NODE_ENV=production). Сценарии — только для локальной базы.";
  }
  // Раскладка сервера — deploy/panorama.service: /var/www/panorama/shared/data. Проверяется и
  // заданный путь, и настоящий (после ссылок), и до проверки существования файла
  const serverLike = (file: string) => /\/var\/www\//.test(file) || file.split(path.sep).includes("shared");
  if (serverLike(DB_FILE)) {
    return `Путь к базе похож на серверный: ${DB_FILE}. Сценарии — только для локальной базы.`;
  }
  if (!fs.existsSync(DB_FILE)) {
    return `Нет базы ${DB_FILE}. Запустите сначала «npm run db:seed».`;
  }
  const real = fs.realpathSync(DB_FILE);
  if (serverLike(real)) {
    return `Путь к базе похож на серверный: ${real}. Сценарии — только для локальной базы.`;
  }
  const inside = (dir: string) => {
    const relative = path.relative(fs.realpathSync(dir), real);
    return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  };
  if (!inside(process.cwd()) && !inside(os.tmpdir())) {
    return `База ${real} лежит вне папки проекта и временной папки ОС. Сценарии — только для локальной базы.`;
  }
  return null;
}

/** Метка записей сценариев: по ней повторный запуск находит и заменяет свои записи */
const NAME_PREFIX = "Сц-";

interface Scenario {
  key: string;
  what: string;
  /** Позиции категорий среди продающихся; null — все */
  rooms: number[] | null;
  from: number;
  to: number;
  status: "confirmed" | "pending";
  /** Заявка подана двое суток назад — срок удержания давно истёк */
  expiredHold?: boolean;
}

const SCENARIOS: Scenario[] = [
  { key: "А", what: "занята одна категория", rooms: [2], from: 44, to: 47, status: "confirmed" },
  { key: "Б", what: "занято всё", rooms: null, from: 54, to: 57, status: "confirmed" },
  { key: "В", what: "занята одна ночь", rooms: [1], from: 70, to: 71, status: "confirmed" },
  {
    key: "Г",
    what: "истёкшие удержания, номер свободен",
    rooms: [2],
    from: 78,
    to: 81,
    status: "pending",
    expiredHold: true,
  },
];
const FREE_FROM = 88;
const FREE_TO = 91;

async function main() {
  const reason = refusal();
  if (reason) {
    console.error(reason);
    process.exitCode = 2;
    return;
  }

  const { freeUnitsForStay } = await import("@/lib/availability");
  const { hotelInstant, hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
  const { db } = await import("@/lib/db");
  const { createBooking, getBookedRanges } = await import("@/lib/db/bookings");
  const { findRequestIntegrityIssues } = await import("@/lib/db/requestIntegrity");
  const { parseGuestPhone } = await import("@/lib/phone");
  const { calculateTotal, nightsBetween } = await import("@/lib/pricing");
  const { holdUntilForNewRecord, holdsRoom } = await import("@/lib/roomHold");
  const { getActiveRooms } = await import("@/lib/rooms");

  const now = new Date();
  const today = hotelToday(now);
  const day = (offset: number) => shiftDays(today, offset);
  const rooms = getActiveRooms();
  if (rooms.length === 0) {
    console.log("Нет номеров в продаже — сценарии класть некуда.");
    return;
  }

  // Заявки сценария Г пришли позавчера в 10:00 по времени отеля — срок удержания вышел
  const requestedAt = hotelInstant(day(-2), 10);
  const report: string[] = [];
  const skipped: string[] = [];
  let removed = 0;
  let phone = 0;

  db.transaction(() => {
    const old = `SELECT id FROM bookings WHERE guest_name LIKE '${NAME_PREFIX}%'`;
    db.prepare(`DELETE FROM guest_emails WHERE booking_id IN (${old})`).run();
    removed = db.prepare(`DELETE FROM bookings WHERE id IN (${old})`).run().changes;
    db.prepare(
      `DELETE FROM guests WHERE full_name LIKE '${NAME_PREFIX}%'
         AND id NOT IN (SELECT guest_id FROM bookings WHERE guest_id IS NOT NULL)`
    ).run();

    const setCreatedAt = db.prepare("UPDATE bookings SET created_at = ? WHERE id = ?");

    for (const scenario of SCENARIOS) {
      const checkIn = day(scenario.from);
      const checkOut = day(scenario.to);
      const targets = scenario.rooms === null ? rooms : scenario.rooms.map((i) => rooms[i % rooms.length]);

      for (const room of [...new Set(targets)]) {
        const holdUntil = scenario.expiredHold ? holdUntilForNewRecord("pending", requestedAt) : null;
        const blocksRoom = holdsRoom({ status: scenario.status, holdUntil }, now);
        if (scenario.expiredHold && blocksRoom) {
          throw new Error("Срок удержания заявки сценария Г не истёк — правило удержания изменилось?");
        }
        const guests = Math.min(2, room.capacity);
        let created = 0;

        for (let unit = 1; unit <= room.unitsCount; unit++) {
          const guestName = `${NAME_PREFIX}${scenario.key} ${room.name} ${unit}`;
          if (
            blocksRoom &&
            freeUnitsForStay(getBookedRanges(room.id, { now }), room.unitsCount, checkIn, checkOut) === 0
          ) {
            skipped.push(`${guestName}: на ${checkIn}…${checkOut} номер уже занят другой записью`);
            continue;
          }
          phone++;
          const contact = parseGuestPhone(`+7 900 000 91 ${String(phone).padStart(2, "0")}`);
          if (!contact) throw new Error("Тестовый номер сценария не проходит проверку телефона");

          const booking = createBooking({
            roomId: room.id,
            checkIn,
            checkOut,
            guests,
            upsellIds: [],
            guestName,
            contact: contact.display,
            totalPrice: calculateTotal({
              pricePerNight: room.pricePerNight,
              nights: nightsBetween(checkIn, checkOut),
              guests,
              services: [],
            }),
            status: scenario.status,
            source: "admin",
            internalNote: `Сценарий ${scenario.key}: ${scenario.what} (npm run db:scenarios)`,
            holdUntil,
          });
          if (scenario.expiredHold) setCreatedAt.run(toSqliteTimestamp(requestedAt), booking.id);
          created++;
        }

        const kind = scenario.expiredHold ? "заявки с истёкшим удержанием" : "подтверждённые брони";
        report.push(
          `  ${scenario.key}  ${checkIn} → ${checkOut}  ${room.name}: ${created} из ${room.unitsCount} — ${kind}`
        );
      }
    }
  })();

  console.log(`Сценарии от ${today} (удалено прежних записей сценариев: ${removed}):`);
  for (const line of report) console.log(line);
  console.log(`  Свободно: ${day(FREE_FROM)} → ${day(FREE_TO)}. «4 взрослых» — данных не нужно.`);
  if (skipped.length > 0) {
    console.log(`Пропущено (номер уже занят): ${skipped.join("; ")}`);
  }
  console.log("Убрать: npm run db:seed -- --reset");

  // Задача 11: удаление по имени снимает записи сценариев целиком, но заявки на несколько номеров
  // не должны при этом остаться без первого номера или разойтись по строкам
  const integrity = findRequestIntegrityIssues(db);
  if (integrity.issues.length > 0 || integrity.emptyRequestIds > 0) {
    console.error(
      `Согласованность заявок нарушена: ${integrity.issues.map((i) => `№${i.requestId} ${i.kind}`).join(", ")}; ` +
        `строк без номера заявки ${integrity.emptyRequestIds}. Проверка: npm run check:requests`
    );
    process.exitCode = 1;
  }
}

void main();
