"use client";

import { useState } from "react";
import { siteConfig } from "@/config/site.config";
import { StatusBadge } from "@/components/admin/StatusBadge";
import type { BookingRecord, BookingStatus } from "@/types";

const contactTypeLabel: Record<BookingRecord["contactType"], string> = {
  phone: "Телефон",
  telegram: "Telegram",
};

export function BookingsTable({ initialBookings }: { initialBookings: BookingRecord[] }) {
  const [bookings, setBookings] = useState(initialBookings);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  async function handleStatusChange(id: number, status: BookingStatus) {
    setUpdatingId(id);
    try {
      const res = await fetch(`/api/admin/bookings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        const data = await res.json();
        setBookings((prev) => prev.map((b) => (b.id === id ? data.booking : b)));
      }
    } finally {
      setUpdatingId(null);
    }
  }

  if (bookings.length === 0) {
    return <p className="opacity-60">Броней пока нет.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left border-b border-black/10">
            <th className="px-4 py-3 font-medium">Гость</th>
            <th className="px-4 py-3 font-medium">Контакт</th>
            <th className="px-4 py-3 font-medium">Номер</th>
            <th className="px-4 py-3 font-medium">Даты</th>
            <th className="px-4 py-3 font-medium">Гостей</th>
            <th className="px-4 py-3 font-medium">Доп. услуги</th>
            <th className="px-4 py-3 font-medium">Сумма</th>
            <th className="px-4 py-3 font-medium">Статус</th>
          </tr>
        </thead>
        <tbody>
          {bookings.map((booking) => {
            const room = siteConfig.rooms.find((r) => r.id === booking.roomId);
            const services = booking.upsellIds
              .map((id) => siteConfig.services.find((s) => s.id === id)?.name)
              .filter(Boolean);

            return (
              <tr key={booking.id} className="border-b border-black/5 last:border-0">
                <td className="px-4 py-3">{booking.guestName}</td>
                <td className="px-4 py-3">
                  {contactTypeLabel[booking.contactType]}: {booking.contact}
                </td>
                <td className="px-4 py-3">{room?.name ?? booking.roomId}</td>
                {/* Перенос разрешён только между датами: сама дата не разрывается,
                    а в узкой таблице колонка сжимается вдвое */}
                <td className="px-4 py-3">
                  <span className="whitespace-nowrap">{booking.checkIn} —</span>{" "}
                  <span className="whitespace-nowrap">{booking.checkOut}</span>
                </td>
                <td className="px-4 py-3">{booking.guests}</td>
                <td className="px-4 py-3">{services.length > 0 ? services.join(", ") : "—"}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {booking.totalPrice.toLocaleString("ru-RU")} ₽
                </td>
                <td className="px-4 py-3">
                  {/* flex-wrap: когда колонке не хватает места, список уходит под бейдж,
                      а не вылезает за правый край карточки */}
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={booking.status} />
                    <select
                      value={booking.status}
                      aria-label={`Статус брони: ${booking.guestName}`}
                      disabled={updatingId === booking.id}
                      onChange={(e) => handleStatusChange(booking.id, e.target.value as BookingStatus)}
                      className="rounded-lg border border-black/10 bg-background px-2 py-1 text-xs"
                    >
                      <option value="confirmed">Подтвердить</option>
                      <option value="pending">Ожидает</option>
                      <option value="cancelled">Отменить</option>
                    </select>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
