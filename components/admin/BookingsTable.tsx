"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatPrice, guestsWord } from "@/components/booking/formatting";
import { StatusBadge } from "@/components/admin/StatusBadge";
import {
  CONTACT_TYPE_LABELS,
  roomName,
  stayLabel,
} from "@/components/admin/bookings/bookingFormat";
import type { BookingRecord } from "@/types";

/**
 * Список броней: от 1280px — таблица, уже — карточки. Таблица из семи колонок рядом с меню
 * помещается только с этой ширины, иначе обрезается справа. Статус здесь только показывается:
 * действия с бронью — в её карточке, где видны все данные и правила переходов.
 */
export function BookingsTable({ bookings }: { bookings: BookingRecord[] }) {
  const router = useRouter();

  return (
    <>
      <div className="hidden xl:block overflow-x-auto rounded-2xl bg-card shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b border-black/10">
              <th className="px-4 py-3 font-medium">№</th>
              <th className="px-4 py-3 font-medium">Гость</th>
              <th className="px-4 py-3 font-medium">Номер</th>
              <th className="px-4 py-3 font-medium">Проживание</th>
              <th className="px-4 py-3 font-medium">Гостей</th>
              <th className="px-4 py-3 font-medium">Сумма</th>
              <th className="px-4 py-3 font-medium">Статус</th>
            </tr>
          </thead>
          <tbody>
            {bookings.map((booking) => (
              <tr
                key={booking.id}
                // Клик по строке — для мыши; с клавиатуры в карточку ведёт ссылка на имени гостя
                onClick={() => router.push(`/admin/bookings/${booking.id}`)}
                className="border-b border-black/5 last:border-0 cursor-pointer hover:bg-accent-soft/30 transition"
              >
                <td className="px-4 py-3 opacity-60 tabular-nums">{booking.id}</td>
                <td className="px-4 py-3">
                  <Link
                    href={`/admin/bookings/${booking.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="font-medium hover:text-accent"
                  >
                    {booking.guestName}
                  </Link>
                  <p className="text-xs opacity-60">
                    {CONTACT_TYPE_LABELS[booking.contactType]}: {booking.contact}
                  </p>
                </td>
                <td className="px-4 py-3">{roomName(booking.roomId)}</td>
                <td className="px-4 py-3">{stayLabel(booking.checkIn, booking.checkOut)}</td>
                <td className="px-4 py-3">{booking.guests}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatPrice(booking.totalPrice)}</td>
                <td className="px-4 py-3">
                  <StatusBadge status={booking.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="xl:hidden grid gap-3 md:grid-cols-2">
        {bookings.map((booking) => (
          <li key={booking.id}>
            <Link
              href={`/admin/bookings/${booking.id}`}
              className="block bg-card rounded-2xl shadow-sm p-4 hover:bg-accent-soft/30 transition"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">{booking.guestName}</p>
                  <p className="text-xs opacity-60 break-words">
                    {CONTACT_TYPE_LABELS[booking.contactType]}: {booking.contact}
                  </p>
                </div>
                <StatusBadge status={booking.status} />
              </div>
              <p className="mt-3 text-sm">
                {roomName(booking.roomId)} · {booking.guests} {guestsWord(booking.guests)}
              </p>
              <p className="text-sm opacity-80">{stayLabel(booking.checkIn, booking.checkOut)}</p>
              <p className="mt-2 text-sm font-medium">
                {formatPrice(booking.totalPrice)} <span className="opacity-50 font-normal">· №{booking.id}</span>
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
