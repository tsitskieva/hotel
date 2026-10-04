"use client";

import Link from "next/link";
import { stayLabel } from "@/components/admin/bookings/bookingFormat";
import { newRequestsWord, roomsWord } from "@/components/booking/formatting";
import { useAdminLive } from "@/components/admin/live/AdminLiveProvider";

/**
 * Уведомление о новых заявках в углу экрана (задача 7). Обёртка с role="status" рендерится
 * всегда, даже когда показывать нечего: часть скринридеров не озвучивает live-region, которая
 * появилась в DOM одновременно со своим содержимым — область должна существовать заранее,
 * меняется только то, что внутри.
 *
 * Снизу экрана, не сверху: сверху на карточке заявки живут кнопки «Подтвердить» / «Продлить
 * удержание» и сообщение об удержании (components/admin/bookings/BookingCard.tsx), а на списке
 * заявок — поля фильтров. Не перехватывает фокус и не исчезает само — только по кнопке или по
 * переходу на заявку.
 */
export function NewBookingToast() {
  const { toast, dismissToast } = useAdminLive();

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-4 bottom-4 z-40 flex justify-end sm:inset-x-auto sm:right-4"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      {toast && (
        <div className="w-full max-w-sm rounded-2xl bg-card shadow-lg border border-black/10 p-4 flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {toast.count === 1 ? (
              <>
                <p className="text-sm font-medium truncate">{toast.latest.guestName}</p>
                <p className="text-sm opacity-70">
                  {stayLabel(toast.latest.checkIn, toast.latest.checkOut)}
                  {toast.latest.roomsCount > 1 && ` · ${toast.latest.roomsCount} ${roomsWord(toast.latest.roomsCount)}`}
                </p>
                <Link
                  href={`/admin/bookings/${toast.latest.id}`}
                  onClick={dismissToast}
                  className="mt-2 inline-block text-sm text-accent hover:underline underline-offset-2"
                >
                  Открыть заявку →
                </Link>
              </>
            ) : (
              <>
                <p className="text-sm font-medium">Пришло {toast.count} {newRequestsWord(toast.count)}</p>
                <Link
                  href="/admin/bookings?status=pending"
                  onClick={dismissToast}
                  className="mt-2 inline-block text-sm text-accent hover:underline underline-offset-2"
                >
                  Открыть список →
                </Link>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Закрыть уведомление"
            className="shrink-0 rounded-lg px-2 py-1 text-sm opacity-50 hover:opacity-100 hover:bg-accent-soft/60 transition"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
