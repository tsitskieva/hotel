import { db } from "@/lib/db";
import { createBooking } from "@/lib/db/bookings";

function main() {
  const { count } = db.prepare("SELECT COUNT(*) as count FROM bookings").get() as { count: number };

  if (count > 0) {
    console.log(`Уже засеяно (${count} броней) — пропускаю.`);
    return;
  }

  const seedBookings = [
    {
      roomId: "standard",
      checkIn: "2026-08-05",
      checkOut: "2026-08-08",
      guests: 2,
      upsellIds: ["breakfast"],
      guestName: "Анна Смирнова",
      contactType: "phone" as const,
      contact: "+7 900 111-22-33",
      totalPrice: 3500 * 3 + 500 * 2 * 3,
      status: "confirmed" as const,
    },
    {
      roomId: "family-cottage",
      checkIn: "2026-08-10",
      checkOut: "2026-08-14",
      guests: 4,
      upsellIds: ["sauna", "excursion"],
      guestName: "Игорь Петров",
      contactType: "telegram" as const,
      contact: "@igor_petrov",
      totalPrice: 6500 * 4 + 2500 + 1500 * 4,
      status: "pending" as const,
    },
    {
      roomId: "comfort-fireplace",
      checkIn: "2026-08-20",
      checkOut: "2026-08-22",
      guests: 2,
      upsellIds: [],
      guestName: "Мария Кузнецова",
      contactType: "phone" as const,
      contact: "+7 900 555-66-77",
      totalPrice: 5000 * 2,
      status: "confirmed" as const,
    },
  ];

  for (const booking of seedBookings) {
    createBooking(booking);
  }

  console.log(`Добавлено ${seedBookings.length} тестовых броней.`);
}

main();
