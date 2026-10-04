import { db } from "@/lib/db";
import { computeRequestHold, holdExtensionBlocker, holdUntilForNewRecord, holdsRoom } from "@/lib/roomHold";
import { parseGuestPhone, phoneKey } from "@/lib/phone";
import { insertRequestRows } from "@/lib/db/bookings";
import { logGuestEmail } from "@/lib/db/guestEmails";
import { hotelDayStart, hotelInstant, hotelToday, shiftDays, toSqliteTimestamp } from "@/lib/dates";
import { listActiveServices } from "@/lib/db/services";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import { getActiveRooms } from "@/lib/rooms";
import type { BookingSource, BookingStatus, GuestEmailKind, HoldExtension } from "@/types";

/**
 * Демо-брони для показа админки. Даты считаются от сегодняшнего дня отеля, поэтому перед
 * встречей достаточно `npm run db:seed -- --reset` — дашборд и список броней снова «живые».
 * Часовой пояс сервера на результат не влияет: под `TZ=UTC` и `TZ=Europe/Moscow` сид даёт
 * побайтово одну и ту же базу.
 *
 * Номера и услуги берутся из siteConfig по позиции, а не по id: после реskin под другой отель
 * сид продолжает работать. Бронь, для которой в какую-то ночь не хватает номеров этого типа
 * (unitsCount), пропускается — сид не создаёт перебронирование.
 */

/** Номер заявки: позиция типа номера среди продающихся, гости, дети из них, услуги */
interface SeedRoom {
  room: number;
  guests: number;
  /** Сколько из гостей дети; не задано — «не записано», как у заявок до задачи 11 */
  children?: number;
  /** Позиции среди действующих услуг */
  services: number[];
}

interface SeedBooking {
  /** Позиция типа номера среди продающихся */
  room: number;
  /** Заезд и выезд — смещение в днях от сегодня */
  from: number;
  to: number;
  guests: number;
  /** Сколько из гостей первого номера дети; не задано — «не записано», как до задачи 11 */
  children?: number;
  /** Позиции среди действующих услуг */
  services: number[];
  /**
   * Номера 2, 3… заявки на несколько номеров (задача 11); первый номер — поля выше. Демо
   * показывает такую заявку в списке, карточке, шахматке, на дашборде и странице гостя.
   */
  moreRooms?: SeedRoom[];
  guestName: string;
  contact: string;
  status: BookingStatus;
  source?: BookingSource;
  note?: string;
  /**
   * Сколько дней назад пришла заявка. По умолчанию — только что; двое суток назад означают,
   * что срок удержания (раздел 9.1) давно вышел и номер отпущен. Демо обязано показывать
   * оба состояния: иначе на встрече не видно, что правило вообще работает.
   */
  requestedDaysAgo?: number;
  /**
   * Администратор продлил удержание (задача 6) столько дней назад, в 12:00, — до конца
   * завтрашнего окна обработки заявок. Демо показывает продление в карточке, списке,
   * шахматке и на странице гостя; без него функцию на встрече не видно.
   */
  holdExtendedDaysAgo?: number;
  /**
   * Только зарезервированные для документации домены (example.com/.org/.net, RFC 2606) —
   * у демо-заявок нет реальной почты, и она никогда не должна на неё попасть. Заданный
   * адрес получает историю писем ниже (см. HISTORY_FOR_STATUS): блок «Письма гостю»
   * в админке иначе пуст на всех демо-заявках сразу, и функцию не видно.
   */
  contactEmail?: string;
}

/** Какие письма получила бы заявка в этом статусе, в порядке отправки — see guestEmailKindFor
 *  (lib/notifications/guestEmail.ts). Дублируется здесь узким списком: сиду нужны только
 *  статусы демо-заявок, а не полный набор переходов жизненного цикла. */
const HISTORY_FOR_STATUS: Partial<Record<BookingStatus, GuestEmailKind[]>> = {
  pending: ["received"],
  confirmed: ["received", "confirmed"],
  // Отменённая в сиде — бронь, её сперва подтвердили; отказ отеля пишется видом closed
  cancelled: ["received", "confirmed", "closed"],
  declined: ["received", "closed"],
};

/** Через сколько после создания записи администратор подтвердил её и закрыл — так же ложатся письма */
const CONFIRMED_AFTER_MS = 3 * 60 * 60_000;
const CLOSED_AFTER_MS: Partial<Record<BookingStatus, number>> = {
  declined: 3 * 60 * 60_000,
  cancelled: 6 * 60 * 60_000,
};

/** Какие демо-записи прошли подтверждение — у них есть момент confirmed_at */
const WAS_CONFIRMED: readonly BookingStatus[] = ["confirmed", "checked_in", "checked_out", "no_show", "cancelled"];

/**
 * Из какого статуса закрыта демо-запись: отказ — из заявки, отменённая в сиде и неявка — из
 * подтверждённой брони. Как записал бы transitionBookingStatus при настоящем закрытии.
 */
const CLOSED_FROM: Partial<Record<BookingStatus, BookingStatus>> = {
  declined: "pending",
  cancelled: "confirmed",
  no_show: "confirmed",
};

// Повторные гости (Смирнова, Лебедев, Волков) — одинаковый контакт в нескольких бронях.
const SEED_BOOKINGS: SeedBooking[] = [
  // Прошлые проживания — доход за 7 и 30 дней
  { room: 1, from: -25, to: -22, guests: 2, services: [3], guestName: "Максим Лебедев", contact: "+7 900 000 00 09", status: "checked_out" },
  { room: 2, from: -18, to: -14, guests: 3, services: [3, 0], guestName: "Алексей Григорьев", contact: "+7 900 000 00 14", status: "checked_out" },
  { room: 0, from: -12, to: -9, guests: 2, services: [3], guestName: "Анна Смирнова", contact: "+7 900 000 00 01", status: "checked_out" },
  { room: 2, from: -6, to: -3, guests: 2, services: [3], guestName: "Марина Зайцева", contact: "+7 900 000 00 15", status: "checked_out", source: "admin" },

  // Выезды сегодня: один гость ещё в номере, другой уже уехал
  { room: 0, from: -2, to: 0, guests: 2, services: [3], guestName: "Елена Васильева", contact: "+7 900 000 00 03", status: "checked_in", note: "Просила вызвать такси к 12:00" },
  { room: 1, from: -4, to: 0, guests: 1, services: [], guestName: "Артём Соколов", contact: "+7 900 000 00 12", status: "checked_out" },

  // Проживают сейчас
  { room: 0, from: -1, to: 3, guests: 1, services: [1], guestName: "Сергей Никитин", contact: "+7 900 000 00 04", status: "checked_in" },
  { room: 1, from: -3, to: 1, guests: 2, services: [], guestName: "Наталья Фролова", contact: "+7 900 000 00 02", status: "checked_in" },
  { room: 2, from: -2, to: 2, guests: 3, services: [3], guestName: "Кирилл Волков", contact: "+7 900 000 00 06", status: "checked_in", note: "Поздний выезд до 14:00 согласован" },

  // Не приехал вчера
  { room: 0, from: -1, to: 1, guests: 1, services: [], guestName: "Роман Ефимов", contact: "+7 900 000 00 19", status: "no_show", note: "Телефон недоступен, дозвониться не удалось" },

  // Заезды сегодня: один уже заселён, один ожидается, одна заявка ещё не подтверждена
  { room: 1, from: 0, to: 3, guests: 2, services: [3, 1], guestName: "Максим Лебедев", contact: "+7 900 000 00 09", status: "checked_in", source: "admin", note: "Постоянный гость. Встретить трансфером в 13:00" },
  { room: 0, from: 0, to: 2, guests: 1, services: [], guestName: "Дмитрий Орлов", contact: "+7 900 000 00 07", status: "confirmed", contactEmail: "dmitry.orlov@example.com" },
  { room: 0, from: 0, to: 4, guests: 2, services: [], guestName: "Ольга Белова", contact: "+7 900 000 00 05", status: "pending", note: "Просит номер на высоком этаже", contactEmail: "olga.belova@example.com" },

  // Будущие
  { room: 0, from: 3, to: 5, guests: 1, services: [], guestName: "Павел Морозов", contact: "+7 900 000 00 10", status: "pending", requestedDaysAgo: 2 },
  { room: 1, from: 6, to: 9, guests: 2, services: [0], guestName: "Виктория Павлова", contact: "+7 900 000 00 13", status: "pending" },
  { room: 0, from: 10, to: 13, guests: 2, services: [3], guestName: "Анна Смирнова", contact: "+7 900 000 00 01", status: "confirmed", source: "admin" },
  // Группы: заявка на два номера ждёт ответа, бронь на три номера двух категорий подтверждена
  { room: 0, from: 14, to: 17, guests: 2, children: 0, services: [3], moreRooms: [{ room: 0, guests: 2, children: 1, services: [3] }], guestName: "Олег Андреев", contact: "+7 900 000 00 20", status: "pending", contactEmail: "oleg.andreev@example.com", note: "Две семьи едут вместе, номера рядом" },
  { room: 1, from: 25, to: 28, guests: 2, children: 0, services: [], moreRooms: [{ room: 1, guests: 2, children: 0, services: [] }, { room: 2, guests: 3, children: 1, services: [0] }], guestName: "Светлана Громова", contact: "+7 900 000 00 21", status: "confirmed", source: "admin", note: "Позвонила сама: семья и друзья, семь человек" },
  { room: 2, from: 20, to: 23, guests: 2, services: [], guestName: "Кирилл Волков", contact: "+7 900 000 00 06", status: "pending", requestedDaysAgo: 2, holdExtendedDaysAgo: 1, contactEmail: "kirill.volkov@example.net", note: "Дозвонились, гость уточняет даты отпуска — удержание продлено" },

  // Закрытые: отказ отеля по заявке и отменённая бронь (задача 10)
  { room: 0, from: 1, to: 4, guests: 2, services: [2], guestName: "Ирина Ковалёва", contact: "+7 900 000 00 08", status: "declined", contactEmail: "irina.kovaleva@example.org", note: "На эти даты все стандартные номера заняты группой" },
  { room: 2, from: 2, to: 5, guests: 2, services: [], guestName: "Татьяна Медведева", contact: "+7 900 000 00 18", status: "cancelled", note: "Отменена по звонку гостя: поездка перенесена" },
];

/** Календарная дата через `days` дней от сегодняшнего дня отеля */
function dayOffset(days: number): string {
  return shiftDays(hotelToday(), days);
}

/**
 * Момент, когда часы отеля показывали `hour` в этот день. Настенное время отеля, а не
 * сервера: «заезд отмечен в 15:00» должен быть 15:00 у стойки и под `TZ=UTC` тоже.
 */
function momentAt(days: number, hour: number): Date {
  return hotelInstant(dayOffset(days), hour);
}

/** Метка времени не позже, чем 10 минут назад: сегодняшний заезд «в 15:00» не должен оказаться в будущем */
function notInFuture(date: Date): Date {
  const latest = Date.now() - 10 * 60_000;
  return date.getTime() > latest ? new Date(latest) : date;
}

/**
 * Демо-номер в том же виде, в каком его сохранит форма. Непройденная проверка — ошибка
 * в этом файле, а не в данных клиента, поэтому падаем громко, а не пишем как есть.
 */
function demoPhone(contact: string): string {
  const phone = parseGuestPhone(contact);
  if (!phone) throw new Error(`Демо-номер не проходит проверку: ${contact} (scripts/seed.ts)`);
  return phone.display;
}

function main() {
  const reset = process.argv.includes("--reset");
  const { count } = db.prepare("SELECT COUNT(*) as count FROM bookings").get() as { count: number };

  if (count > 0 && !reset) {
    console.log(`Уже засеяно (${count} броней) — пропускаю. Пересоздать от сегодняшней даты: npm run db:seed -- --reset`);
    return;
  }

  const rooms = getActiveRooms();
  const services = listActiveServices();
  if (rooms.length === 0) {
    console.log("Нет номеров в продаже — сидировать нечего.");
    return;
  }

  // Занятость по ночам: "roomId|ГГГГ-ММ-ДД" → сколько номеров этого типа уже занято
  const nightLoad = new Map<string, number>();
  const skipped: string[] = [];
  let created = 0;

  const setTimestamps = db.prepare(
    `UPDATE bookings SET created_at = @createdAt, confirmed_at = @confirmedAt, checked_in_at = @checkedInAt,
       checked_out_at = @checkedOutAt, closed_at = @closedAt, closed_from = @closedFrom WHERE request_id = @requestId`
  );

  // Поля заявки — во все её строки (задача 11): строки заявки не должны расходиться
  const setHoldExtensions = db.prepare("UPDATE bookings SET hold_extensions = ? WHERE request_id = ?");

  const run = db.transaction(() => {
    if (reset) {
      // guest_emails первой: FOREIGN KEY на bookings(id) не даёт удалить брони, пока на них
      // есть ссылки. Без этой строки старые письма (в том числе с реальной почтой из ручных
      // тестов через живую форму) остаются в базе и рискуют привязаться к чужим новым
      // заявкам — id заявок при пересборке начинаются заново с 1.
      db.prepare("DELETE FROM guest_emails").run();
      db.prepare("DELETE FROM bookings").run();
      db.prepare("DELETE FROM guests").run();
      db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('bookings', 'guests', 'guest_emails')").run();
    }

    for (const seed of SEED_BOOKINGS) {
      const seedRooms: SeedRoom[] = [
        { room: seed.room, guests: seed.guests, children: seed.children, services: seed.services },
        ...(seed.moreRooms ?? []),
      ];
      const room = rooms[seed.room % rooms.length];
      const checkIn = dayOffset(seed.from);
      const checkOut = dayOffset(seed.to);
      // Каждая ночь каждого номера заявки: у двух номеров одной категории — две записи
      const nights = seedRooms.flatMap((seedRoom) =>
        Array.from({ length: seed.to - seed.from }, (_, i) =>
          `${rooms[seedRoom.room % rooms.length].id}|${dayOffset(seed.from + i)}`
        )
      );
      const need = new Map<string, number>();
      for (const night of nights) need.set(night, (need.get(night) ?? 0) + 1);

      // Момент приёма заявки: от него считается срок удержания, и по нему же видно,
      // держит она ещё номер или уже отпустила.
      const requestedAt =
        seed.requestedDaysAgo !== undefined
          ? momentAt(-seed.requestedDaysAgo, 10)
          : new Date(Date.now() - (created + 1) * 17 * 60_000);
      let holdUntil = holdUntilForNewRecord(seed.status, requestedAt);

      // Продление — по тем же правилам, что в админке: отказ правила (например, заезд раньше
      // нового срока) оставляет заявку с исходным сроком, а не записывает невозможное
      let extension: HoldExtension | null = null;
      if (seed.holdExtendedDaysAgo !== undefined && holdUntil) {
        const extendedAt = momentAt(-seed.holdExtendedDaysAgo, 12);
        const to = computeRequestHold(hotelDayStart(dayOffset(1))).until;
        if (holdExtensionBlocker({ holdUntil, checkIn }, to, extendedAt) === null) {
          extension = { at: toSqliteTimestamp(extendedAt), from: holdUntil, to: toSqliteTimestamp(to) };
          holdUntil = extension.to;
        }
      }

      // «Всё или ничего», как у настоящей заявки: не хватает номеров хоть одной категории
      // хоть в одну ночь — заявка пропускается целиком
      const blocksRoom = holdsRoom({ status: seed.status, holdUntil });
      const unitsOf = (night: string) => rooms.find((r) => r.id === night.slice(0, night.lastIndexOf("|")))!.unitsCount;
      if (blocksRoom && [...need].some(([night, n]) => (nightLoad.get(night) ?? 0) + n > unitsOf(night))) {
        skipped.push(`${seed.guestName} (${room.name}, ${checkIn})`);
        continue;
      }

      const pricedRooms = seedRooms.map((seedRoom) => {
        const seedRoomType = rooms[seedRoom.room % rooms.length];
        const selectedServices = [...new Set(seedRoom.services)]
          .filter((i) => i < services.length)
          .map((i) => services[i]);
        const guests = Math.min(seedRoom.guests, seedRoomType.capacity);
        return {
          roomId: seedRoomType.id,
          guests,
          children: seedRoom.children === undefined ? null : Math.min(seedRoom.children, guests - 1),
          upsellIds: selectedServices.map((s) => s.id),
          totalPrice: calculateTotal({
            pricePerNight: seedRoomType.pricePerNight,
            nights: nightsBetween(checkIn, checkOut),
            guests,
            services: selectedServices,
          }),
        };
      });

      const booking = insertRequestRows(
        {
          checkIn,
          checkOut,
          guestName: seed.guestName,
          // Через то же правило, что и заявка с сайта: демо-данные должны лежать в базе
          // ровно в том виде, в каком туда попадает настоящий номер, — иначе вид в админке
          // зависит от того, как номер записали руками в этом файле.
          contact: demoPhone(seed.contact),
          contactEmail: seed.contactEmail,
          status: seed.status,
          source: seed.source ?? "guest",
          internalNote: seed.note ?? "",
          holdUntil,
        },
        pricedRooms
      );

      if (extension) {
        setHoldExtensions.run(JSON.stringify([extension]), booking.requestId);
      }

      const wasCheckedIn = seed.status === "checked_in" || seed.status === "checked_out";
      // Заявки пришли тогда, когда посчитан их срок удержания; остальные брони — за неделю
      // до заезда (но не позже вчера)
      const bookingCreatedAt =
        seed.status === "pending" ? requestedAt : momentAt(Math.min(seed.from - 7, -1), 10);
      const closedAfter = CLOSED_AFTER_MS[seed.status];
      setTimestamps.run({
        requestId: booking.requestId,
        createdAt: toSqliteTimestamp(bookingCreatedAt),
        confirmedAt: WAS_CONFIRMED.includes(seed.status)
          ? toSqliteTimestamp(new Date(bookingCreatedAt.getTime() + CONFIRMED_AFTER_MS))
          : null,
        checkedInAt: wasCheckedIn ? toSqliteTimestamp(notInFuture(momentAt(seed.from, 15))) : null,
        checkedOutAt: seed.status === "checked_out" ? toSqliteTimestamp(notInFuture(momentAt(seed.to, 11))) : null,
        closedAt:
          seed.status === "no_show"
            ? toSqliteTimestamp(notInFuture(momentAt(seed.from, 23)))
            : closedAfter !== undefined
              ? toSqliteTimestamp(new Date(bookingCreatedAt.getTime() + closedAfter))
              : null,
        closedFrom: CLOSED_FROM[seed.status] ?? null,
      });

      // История писем гостю (раздел 9) — только у заявок с почтой, и только зарезервированные
      // для документации адреса: sendMail() распознаёт их сам и возвращает "demo" (лог этой
      // же цепочкой), поэтому история здесь пишет ровно то, что дал бы живой прогон.
      if (seed.contactEmail) {
        const history = HISTORY_FOR_STATUS[seed.status] ?? [];
        history.forEach((kind, index) => {
          logGuestEmail({
            bookingId: booking.id,
            kind,
            outcome: "demo",
            address: seed.contactEmail!,
            // Первое письмо — вскоре после приёма заявки, следующие (смена статуса) — через
            // часы, а не минуты, иначе выглядит так, будто администратор ответил мгновенно.
            // Шаг — 3 часа: совпадает с моментами подтверждения и закрытия выше.
            createdAt: toSqliteTimestamp(
              new Date(bookingCreatedAt.getTime() + (index === 0 ? 4 : index * 3 * 60) * 60_000)
            ),
          });
        });
      }

      if (blocksRoom) {
        for (const [night, n] of need) nightLoad.set(night, (nightLoad.get(night) ?? 0) + n);
      }
      created++;
    }

    // Заметка о постоянном госте — видна в его карточке и напоминает, зачем она нужна
    db.prepare("UPDATE guests SET notes = ? WHERE contact_key = ?").run(
      "Постоянный гость, приезжает по работе. Предпочитает панорамный номер и поздний завтрак.",
      phoneKey("+7 900 000 00 09")
    );
  });

  run();

  console.log(`${reset ? "Брони пересозданы" : "Добавлено"}: ${created} демо-броней от ${hotelToday()}.`);
  if (skipped.length > 0) {
    console.log(`Пропущено из-за нехватки номеров (unitsCount): ${skipped.join("; ")}`);
  }
}

main();
