"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { siteConfig } from "@/config/site.config";
import { formatDate, formatPrice, guestsWord, nightsWord } from "@/components/booking/formatting";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { BookingForm } from "@/components/admin/bookings/BookingForm";
import {
  CONTACT_TYPE_LABELS,
  SOURCE_LABELS,
  apiErrorMessage,
  contactHref,
  formatTimestamp,
  pricingLineLabel,
  roomName,
  serviceNames,
} from "@/components/admin/bookings/bookingFormat";
import {
  DESTRUCTIVE_TRANSITIONS,
  STATUS_LABELS,
  TRANSITION_LABELS,
  allowedTransitions,
  isEditableStatus,
  transitionBlocker,
} from "@/lib/bookingLifecycle";
import { calculateBreakdown, nightsBetween } from "@/lib/pricing";
import type { BookingRecord, BookingStatus } from "@/types";

type Transition = Exclude<BookingStatus, "pending">;

const secondaryButton =
  "rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50 disabled:hover:bg-transparent";

function InfoBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6">
      {/* Подпись блока, а не крупный заголовок — тем же шрифтом, что подписи в админке */}
      <h2 className="font-sans! text-sm font-medium opacity-60 mb-3">{title}</h2>
      {children}
    </section>
  );
}

async function patchBooking(id: number, body: object): Promise<{ booking?: BookingRecord; error?: string; status: number }> {
  const res = await fetch(`/api/admin/bookings/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ...data, status: res.status };
}

export function BookingCard({ booking: initialBooking, today }: { booking: BookingRecord; today: string }) {
  const router = useRouter();
  const [booking, setBooking] = useState(initialBooking);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState<Transition | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [note, setNote] = useState(initialBooking.internalNote);
  const [noteState, setNoteState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const nights = nightsBetween(booking.checkIn, booking.checkOut);
  const services = siteConfig.services.filter((s) => booking.upsellIds.includes(s.id));
  const breakdown = calculateBreakdown({
    pricePerNight: siteConfig.rooms.find((r) => r.id === booking.roomId)?.pricePerNight ?? 0,
    nights,
    guests: booking.guests,
    services,
  });
  const breakdownTotal = breakdown.reduce((sum, line) => sum + line.amount, 0);
  const href = contactHref(booking.contactType, booking.contact);
  const transitions = allowedTransitions(booking.status) as readonly Transition[];

  async function runTransition(to: Transition) {
    setBusy(true);
    setActionError(null);
    try {
      const result = await patchBooking(booking.id, { type: "status", status: to });
      if (result.status === 401) return router.push("/admin/login");
      if (!result.booking) return setActionError(apiErrorMessage(result.error));
      setBooking(result.booking);
      setConfirming(null);
      router.refresh();
    } catch {
      setActionError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  async function saveNote() {
    setNoteState("saving");
    try {
      const result = await patchBooking(booking.id, { type: "note", internalNote: note });
      if (result.status === 401) return router.push("/admin/login");
      if (!result.booking) return setNoteState("error");
      setBooking(result.booking);
      setNote(result.booking.internalNote);
      setNoteState("saved");
    } catch {
      setNoteState("error");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/bookings" className="text-sm opacity-70 hover:opacity-100 hover:text-accent">
          ← Все брони
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold">Бронь №{booking.id}</h1>
          <StatusBadge status={booking.status} />
        </div>
        <p className="mt-1 text-sm opacity-60" suppressHydrationWarning>
          {SOURCE_LABELS[booking.source]} · {formatTimestamp(booking.createdAt)}
        </p>
      </div>

      {transitions.length > 0 && (
        <section aria-label="Действия с бронью" className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3">
          {confirming ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-medium">
                {confirming === "cancelled"
                  ? `Отменить бронь №${booking.id}? Номер освободится, вернуть бронь будет нельзя.`
                  : `Отметить, что гость не явился? Номер освободится, вернуть бронь будет нельзя.`}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  // Нажатая кнопка исчезла — фокус переходит на безопасный вариант, а не в начало страницы
                  ref={(el) => el?.focus()}
                  onClick={() => setConfirming(null)}
                  disabled={busy}
                  className={secondaryButton}
                >
                  Нет
                </button>
                <button
                  type="button"
                  onClick={() => runTransition(confirming)}
                  disabled={busy}
                  className="rounded-xl bg-red-700 text-white px-4 py-2 text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
                >
                  {busy ? "Сохраняем…" : `Да, ${TRANSITION_LABELS[confirming].toLowerCase()}`}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {transitions.map((to) => {
                const blocker = transitionBlocker(booking, to, today);
                const destructive = DESTRUCTIVE_TRANSITIONS.includes(to);
                const primary = !destructive && transitions.indexOf(to) === 0;
                return (
                  <button
                    key={to}
                    type="button"
                    disabled={busy || blocker !== null}
                    title={blocker === "before_check_in" ? `Доступно с ${formatDate(booking.checkIn)}` : undefined}
                    onClick={() => (destructive ? setConfirming(to) : runTransition(to))}
                    className={
                      primary
                        ? "rounded-xl bg-accent text-white px-4 py-2 text-sm font-medium hover:brightness-110 transition disabled:opacity-50"
                        : `${secondaryButton} ${destructive ? "text-red-700" : ""}`
                    }
                  >
                    {TRANSITION_LABELS[to]}
                  </button>
                );
              })}
            </div>
          )}
          {!confirming && transitions.some((to) => transitionBlocker(booking, to, today) === "before_check_in") && (
            <p className="text-xs opacity-60">
              Заезд и неявку можно отметить начиная с даты заезда — {formatDate(booking.checkIn)}.
            </p>
          )}
          {actionError && (
            <p role="alert" className="text-sm text-red-600">
              {actionError}
            </p>
          )}
        </section>
      )}

      {editing ? (
        <BookingForm
          mode="edit"
          booking={booking}
          today={today}
          onCancel={() => setEditing(false)}
          onSaved={(updated) => {
            setBooking(updated);
            setEditing(false);
          }}
        />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <InfoBlock title="Гость">
              <p className="text-lg font-medium">{booking.guestName}</p>
              <p className="mt-1 text-sm break-words">
                {CONTACT_TYPE_LABELS[booking.contactType]}:{" "}
                {href ? (
                  <a
                    href={href}
                    target={booking.contactType === "telegram" ? "_blank" : undefined}
                    rel={booking.contactType === "telegram" ? "noopener noreferrer" : undefined}
                    className="text-accent underline underline-offset-2"
                  >
                    {booking.contact}
                  </a>
                ) : (
                  booking.contact
                )}
              </p>
            </InfoBlock>

            <InfoBlock title="Проживание">
              <p className="text-lg font-medium">{roomName(booking.roomId)}</p>
              <p className="mt-1 text-sm">
                {formatDate(booking.checkIn)} — {formatDate(booking.checkOut)} · {nights} {nightsWord(nights)}
              </p>
              <p className="text-sm">
                {booking.guests} {guestsWord(booking.guests)}
              </p>
              {booking.upsellIds.length > 0 && (
                <p className="mt-2 text-sm opacity-80">Услуги: {serviceNames(booking.upsellIds).join(", ")}</p>
              )}
            </InfoBlock>

            <InfoBlock title="Стоимость">
              <dl className="flex flex-col gap-1.5 text-sm">
                {breakdown.map((line) => (
                  <div key={line.serviceId ?? "room"} className="flex justify-between gap-4">
                    <dt className="opacity-80">{pricingLineLabel(line, booking, nights)}</dt>
                    <dd className="whitespace-nowrap">{formatPrice(line.amount)}</dd>
                  </div>
                ))}
                <div className="mt-2 pt-2 border-t border-black/10 flex justify-between gap-4 font-semibold">
                  <dt>Сумма брони</dt>
                  <dd className="whitespace-nowrap">{formatPrice(booking.totalPrice)}</dd>
                </div>
              </dl>
              {breakdownTotal !== booking.totalPrice && (
                <p className="mt-2 text-xs opacity-60">
                  Разбивка — по текущим ценам. Цены изменились после бронирования, сумма брони осталась прежней.
                </p>
              )}
            </InfoBlock>

            <InfoBlock title="История">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="opacity-60">Создана</dt>
                <dd suppressHydrationWarning>{formatTimestamp(booking.createdAt)}</dd>
                {booking.checkedInAt && (
                  <>
                    <dt className="opacity-60">Заезд отмечен</dt>
                    <dd suppressHydrationWarning>{formatTimestamp(booking.checkedInAt)}</dd>
                  </>
                )}
                {booking.checkedOutAt && (
                  <>
                    <dt className="opacity-60">Выезд отмечен</dt>
                    <dd suppressHydrationWarning>{formatTimestamp(booking.checkedOutAt)}</dd>
                  </>
                )}
                {booking.updatedAt && (
                  <>
                    <dt className="opacity-60">Изменена</dt>
                    <dd suppressHydrationWarning>{formatTimestamp(booking.updatedAt)}</dd>
                  </>
                )}
              </dl>
            </InfoBlock>
          </div>

          {isEditableStatus(booking.status) ? (
            <div>
              <button type="button" onClick={() => setEditing(true)} className={secondaryButton}>
                Изменить данные брони
              </button>
            </div>
          ) : (
            <p className="text-sm opacity-60">
              Бронь в статусе «{STATUS_LABELS[booking.status]}» — данные больше не меняются, заметку можно дополнить.
            </p>
          )}
        </>
      )}

      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3">
        <div>
          <label htmlFor="booking-internal-note" className="text-sm font-medium">
            Внутренняя заметка
          </label>
          <p className="text-xs opacity-60">Видна только персоналу отеля — гостю не показывается</p>
        </div>
        <textarea
          id="booking-internal-note"
          rows={4}
          maxLength={2000}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setNoteState("idle");
          }}
          placeholder="Например: поздний заезд около 23:00, просили детскую кроватку"
          className="w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent"
        />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={saveNote}
            disabled={noteState === "saving" || note.trim() === booking.internalNote}
            className={secondaryButton}
          >
            {noteState === "saving" ? "Сохраняем…" : "Сохранить заметку"}
          </button>
          <p aria-live="polite" className="text-sm">
            {noteState === "saved" && <span className="opacity-60">Сохранено</span>}
            {noteState === "error" && <span className="text-red-600">Не удалось сохранить заметку</span>}
          </p>
        </div>
      </section>
    </div>
  );
}
