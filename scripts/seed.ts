import { siteConfig } from "@/config/site.config";
import { db } from "@/lib/db";
import { createBooking } from "@/lib/db/bookings";
import { toISODate } from "@/lib/dates";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import type { BookingStatus, ContactType } from "@/types";

/**
 * Демо-брони для показа админки. Даты считаются от сегодняшнего дня, поэтому перед встречей
 * достаточно `npm run db:seed -- --reset` — дашборд и список броней снова «живые».
 *
 * Номера и услуги берутся из siteConfig по позиции, а не по id: после реskin под другой отель
 * сид продолжает работать. Бронь, для которой в какую-то ночь не хватает номеров этого типа
 * (unitsCount), пропускается — сид не создаёт перебронирование.
 */

interface SeedBooking {
  /** Позиция типа номера в siteConfig.rooms */
  room: number;
  /** Заезд и выезд — смещение в днях от сегодня */
  from: number;
  to: number;
  guests: number;
  /** Позиции в siteConfig.services */
  services: number[];
  guestName: string;
  contactType: ContactType;
  contact: string;
  status: BookingStatus;
}

// Повторные гости (Смирнова, Лебедев, Волков) — одинаковый контакт в нескольких бронях.
const SEED_BOOKINGS: SeedBooking[] = [
  // Прошлые проживания — доход за 7 и 30 дней
  { room: 1, from: -25, to: -22, guests: 2, services: [3], guestName: "Максим Лебедев", contactType: "phone", contact: "+7 900 000-00-09", status: "confirmed" },
  { room: 2, from: -18, to: -14, guests: 3, services: [3, 0], guestName: "Алексей Григорьев", contactType: "phone", contact: "+7 900 000-00-14", status: "confirmed" },
  { room: 0, from: -12, to: -9, guests: 2, services: [3], guestName: "Анна Смирнова", contactType: "phone", contact: "+7 900 000-00-01", status: "confirmed" },
  { room: 2, from: -6, to: -3, guests: 2, services: [3], guestName: "Марина Зайцева", contactType: "phone", contact: "+7 900 000-00-15", status: "confirmed" },

  // Выезды сегодня
  { room: 0, from: -2, to: 0, guests: 2, services: [3], guestName: "Елена Васильева", contactType: "phone", contact: "+7 900 000-00-03", status: "confirmed" },
  { room: 1, from: -4, to: 0, guests: 1, services: [], guestName: "Артём Соколов", contactType: "phone", contact: "+7 900 000-00-12", status: "confirmed" },

  // Проживают сейчас
  { room: 0, from: -1, to: 3, guests: 1, services: [1], guestName: "Сергей Никитин", contactType: "phone", contact: "+7 900 000-00-04", status: "confirmed" },
  { room: 1, from: -3, to: 1, guests: 2, services: [], guestName: "Наталья Фролова", contactType: "telegram", contact: "@demo_frolova", status: "confirmed" },
  { room: 2, from: -2, to: 2, guests: 3, services: [3], guestName: "Кирилл Волков", contactType: "telegram", contact: "@demo_volkov", status: "confirmed" },

  // Заезды сегодня
  { room: 0, from: 0, to: 2, guests: 1, services: [], guestName: "Дмитрий Орлов", contactType: "telegram", contact: "@demo_orlov", status: "confirmed" },
  { room: 1, from: 0, to: 3, guests: 2, services: [3, 1], guestName: "Максим Лебедев", contactType: "phone", contact: "+7 900 000-00-09", status: "confirmed" },
  { room: 0, from: 0, to: 4, guests: 2, services: [], guestName: "Ольга Белова", contactType: "phone", contact: "+7 900 000-00-05", status: "pending" },

  // Будущие
  { room: 0, from: 3, to: 5, guests: 1, services: [], guestName: "Павел Морозов", contactType: "telegram", contact: "@demo_morozov", status: "pending" },
  { room: 1, from: 6, to: 9, guests: 2, services: [0], guestName: "Виктория Павлова", contactType: "phone", contact: "+7 900 000-00-13", status: "pending" },
  { room: 0, from: 10, to: 13, guests: 2, services: [3], guestName: "Анна Смирнова", contactType: "phone", contact: "+7 900 000-00-01", status: "confirmed" },
  { room: 2, from: 20, to: 23, guests: 2, services: [], guestName: "Кирилл Волков", contactType: "telegram", contact: "@demo_volkov", status: "pending" },

  // Отменённые
  { room: 0, from: 1, to: 4, guests: 2, services: [2], guestName: "Ирина Ковалёва", contactType: "phone", contact: "+7 900 000-00-08", status: "cancelled" },
  { room: 2, from: 2, to: 5, guests: 2, services: [], guestName: "Татьяна Медведева", contactType: "phone", contact: "+7 900 000-00-18", status: "cancelled" },
];

function dayOffset(days: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 10, 0, 0);
}

/** Тот же формат, что у DEFAULT (datetime('now')) в schema.sql — UTC "ГГГГ-ММ-ДД ЧЧ:ММ:СС" */
function sqliteTimestamp(date: Date): string {
  return date.toISOString().replace("T", " ").slice(0, 19);
}

function main() {
  const reset = process.argv.includes("--reset");
  const { count } = db.prepare("SELECT COUNT(*) as count FROM bookings").get() as { count: number };

  if (count > 0 && !reset) {
    console.log(`Уже засеяно (${count} броней) — пропускаю. Пересоздать от сегодняшней даты: npm run db:seed -- --reset`);
    return;
  }

  const { rooms, services } = siteConfig;
  if (rooms.length === 0) {
    console.log("В siteConfig.rooms нет номеров — сидировать нечего.");
    return;
  }

  // Занятость по ночам: "roomId|ГГГГ-ММ-ДД" → сколько номеров этого типа уже занято
  const nightLoad = new Map<string, number>();
  const skipped: string[] = [];
  let created = 0;

  const run = db.transaction(() => {
    if (reset) {
      db.prepare("DELETE FROM bookings").run();
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'bookings'").run();
    }

    for (const seed of SEED_BOOKINGS) {
      const room = rooms[seed.room % rooms.length];
      const checkIn = toISODate(dayOffset(seed.from));
      const checkOut = toISODate(dayOffset(seed.to));
      const nights = Array.from({ length: seed.to - seed.from }, (_, i) =>
        `${room.id}|${toISODate(dayOffset(seed.from + i))}`
      );

      const blocksRoom = seed.status !== "cancelled";
      if (blocksRoom && nights.some((night) => (nightLoad.get(night) ?? 0) >= room.unitsCount)) {
        skipped.push(`${seed.guestName} (${room.name}, ${checkIn})`);
        continue;
      }

      const selectedServices = [...new Set(seed.services)]
        .filter((i) => i < services.length)
        .map((i) => services[i]);
      const guests = Math.min(seed.guests, room.capacity);

      const booking = createBooking({
        roomId: room.id,
        checkIn,
        checkOut,
        guests,
        upsellIds: selectedServices.map((s) => s.id),
        guestName: seed.guestName,
        contactType: seed.contactType,
        contact: seed.contact,
        totalPrice: calculateTotal({
          pricePerNight: room.pricePerNight,
          nights: nightsBetween(checkIn, checkOut),
          guests,
          services: selectedServices,
        }),
        status: seed.status,
      });

      // Новые заявки пришли за последние часы, остальные брони — за неделю до заезда (но не позже вчера)
      const createdAt =
        seed.status === "pending"
          ? new Date(Date.now() - (created + 1) * 17 * 60_000)
          : dayOffset(Math.min(seed.from - 7, -1));
      db.prepare("UPDATE bookings SET created_at = ? WHERE id = ?").run(sqliteTimestamp(createdAt), booking.id);

      if (blocksRoom) {
        for (const night of nights) nightLoad.set(night, (nightLoad.get(night) ?? 0) + 1);
      }
      created++;
    }
  });

  run();

  console.log(`${reset ? "Брони пересозданы" : "Добавлено"}: ${created} демо-броней от ${toISODate(new Date())}.`);
  if (skipped.length > 0) {
    console.log(`Пропущено из-за нехватки номеров (unitsCount): ${skipped.join("; ")}`);
  }
}

main();
