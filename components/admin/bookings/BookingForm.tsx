"use client";

import { addDays, format, parseISO } from "date-fns";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { formatPrice, formatServicePrice, guestsWord, nightsWord } from "@/components/booking/formatting";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { apiErrorMessage } from "@/components/admin/bookings/bookingFormat";
import { fieldErrors } from "@/lib/apiErrors";
import { ADMIN_CREATE_STATUSES, STATUS_LABELS } from "@/lib/bookingLifecycle";
import { usePhoneParser } from "@/lib/phoneClient";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import { siteConfig } from "@/config/site.config";
import type { BookingRecord } from "@/types";

const fieldClass =
  "w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent disabled:opacity-60";

function nextDay(isoDate: string): string {
  return format(addDays(parseISO(isoDate), 1), "yyyy-MM-dd");
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
  /** Ошибка именно этого поля — своя или пришедшая с сервера */
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-sm text-red-600">
          {error}
        </p>
      )}
      {hint && <p className="text-xs opacity-60">{hint}</p>}
    </div>
  );
}

interface RoomAvailability {
  roomId: string;
  unitsCount: number;
  free: number;
}

type CreateStatus = (typeof ADMIN_CREATE_STATUSES)[number];

const CREATE_STATUS_HINTS: Record<CreateStatus, string> = {
  confirmed: "Гость подтвердил бронь по телефону",
  pending: "Нужно ещё связаться с гостем",
  checked_in: "Гость уже на месте — только для заезда сегодня",
};

type Props =
  | {
      mode: "create";
      today: string;
      /** Бронь для уже известного гостя — из его карточки */
      initialGuest?: Pick<BookingRecord, "guestName" | "contact">;
    }
  | {
      mode: "edit";
      today: string;
      booking: BookingRecord;
      onCancel: () => void;
      onSaved: (booking: BookingRecord) => void;
    };

/** Форма брони в админке: ручное создание (звонок, гость без записи) и изменение данных. */
export function BookingForm(props: Props) {
  const router = useRouter();
  const { rooms, services } = useCatalog();
  const { today } = props;
  const initial = props.mode === "edit" ? props.booking : null;
  const knownGuest = props.mode === "create" ? props.initialGuest : undefined;
  const checkInLocked = initial?.status === "checked_in";

  const [roomId, setRoomId] = useState(initial?.roomId ?? rooms.find((r) => r.isActive)?.id ?? rooms[0]?.id ?? "");
  const [checkIn, setCheckIn] = useState(initial?.checkIn ?? today);
  const [checkOut, setCheckOut] = useState(initial?.checkOut ?? nextDay(today));
  const [guests, setGuests] = useState(initial?.guests ?? 1);
  const [upsellIds, setUpsellIds] = useState<string[]>(initial?.upsellIds ?? []);
  const [guestName, setGuestName] = useState(initial?.guestName ?? knownGuest?.guestName ?? "");
  const [contact, setContact] = useState(initial?.contact ?? knownGuest?.contact ?? "");
  const [contactError, setContactError] = useState<string | null>(null);
  // Проверка номера в браузере необязательна: не загрузилась — проверит сервер (lib/phoneClient.ts)
  const parsePhone = usePhoneParser();
  // Карточка гостя почту не хранит: контакты в ней — из последней брони, и адреса там нет.
  // Поэтому при создании брони для известного гостя поле пустое, а не подставленное.
  const [contactEmail, setContactEmail] = useState(initial?.contactEmail ?? "");
  const [status, setStatus] = useState<CreateStatus>("confirmed");
  const [internalNote, setInternalNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const room = rooms.find((r) => r.id === roomId);
  // Новую бронь оформляем только на то, что сейчас продаётся. У открытой брони номер или услугу
  // могли снять с продажи позже — их оставляем в списке, иначе правка брони подменила бы её состав.
  const bookableRooms = rooms.filter((r) => r.isActive || r.id === initial?.roomId);
  const bookableServices = services.filter((s) => s.isActive || initial?.upsellIds.includes(s.id));
  const datesValid = /^\d{4}-\d{2}-\d{2}$/.test(checkIn) && /^\d{4}-\d{2}-\d{2}$/.test(checkOut) && checkIn < checkOut;
  const nights = datesValid ? nightsBetween(checkIn, checkOut) : 0;

  // Свободные номера на выбранные даты. Ответ хранится вместе с ключом запроса — пока ключ
  // не совпал с текущими датами, показываем «проверяем», а не устаревшие цифры.
  const availabilityKey = datesValid ? `${checkIn}|${checkOut}` : "";
  const [availability, setAvailability] = useState<{ key: string; rooms: RoomAvailability[] | null }>({
    key: "",
    rooms: null,
  });

  useEffect(() => {
    if (!availabilityKey) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ checkIn, checkOut });
    if (initial) query.set("excludeId", String(initial.id));

    fetch(`/api/admin/availability?${query}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { rooms: RoomAvailability[] }) => setAvailability({ key: availabilityKey, rooms: data.rooms }))
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") setAvailability({ key: availabilityKey, rooms: null });
      });

    return () => controller.abort();
  }, [availabilityKey, checkIn, checkOut, initial]);

  const roomsAvailability = availability.key === availabilityKey ? availability.rooms : undefined;
  const freeFor = (id: string) => roomsAvailability?.find((r) => r.roomId === id)?.free;

  const stayChanged =
    !initial ||
    initial.roomId !== roomId ||
    initial.checkIn !== checkIn ||
    initial.checkOut !== checkOut ||
    initial.guests !== guests ||
    [...initial.upsellIds].sort().join(",") !== [...upsellIds].sort().join(",");

  const total = useMemo(() => {
    if (!room || nights <= 0) return null;
    return calculateTotal({
      pricePerNight: room.pricePerNight,
      nights,
      guests,
      services: services.filter((s) => upsellIds.includes(s.id)),
    });
  }, [room, nights, guests, upsellIds, services]);

  function handleCheckInChange(value: string) {
    setCheckIn(value);
    // Выезд не может оказаться раньше заезда — сдвигаем его на следующий день
    if (/^\d{4}-\d{2}-\d{2}$/.test(value) && checkOut <= value) setCheckOut(nextDay(value));
    if (value !== today && status === "checked_in") setStatus("confirmed");
  }

  function toggleService(id: string) {
    setUpsellIds((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // Проверяем здесь же, а не только на сервере: администратор должен увидеть ошибку
    // сразу. Правило то же самое — одна функция на форму и на zod.
    if (parsePhone) {
      const trimmed = contact.trim();
      const phoneError = !trimmed ? PHONE_EMPTY_ERROR : parsePhone(trimmed) ? null : PHONE_ERROR;
      if (phoneError) {
        setContactError(phoneError);
        document.getElementById("booking-contact")?.focus();
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    setContactError(null);

    const stay = {
      roomId,
      checkIn,
      checkOut,
      guests,
      upsellIds,
      guestName,
      contact,
      contactEmail,
    };

    try {
      const res =
        props.mode === "create"
          ? await fetch("/api/admin/bookings", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...stay, status, internalNote }),
            })
          : await fetch(`/api/admin/bookings/${props.booking.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type: "details", ...stay }),
            });

      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Ошибку поля показываем у поля, а не общей строкой: «проверьте данные» не говорит,
        // что именно исправить. Общая строка остаётся для всего остального.
        const fields = fieldErrors(data);
        if (fields.contact) {
          setContactError(fields.contact);
          document.getElementById("booking-contact")?.focus();
          return;
        }
        setError(apiErrorMessage(data.error));
        return;
      }

      if (props.mode === "create") {
        router.push(`/admin/bookings/${data.booking.id}`);
      } else {
        props.onSaved(data.booking);
        router.refresh();
      }
    } catch {
      setError("Нет связи с сервером. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setSubmitting(false);
    }
  }

  const overCapacity = room ? guests > room.capacity : false;
  const selectedRoomFree = freeFor(roomId);

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6">
      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Проживание</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="booking-check-in" label="Заезд" hint={checkInLocked ? "Гость уже заехал — дата заезда не меняется" : undefined}>
            <input
              id="booking-check-in"
              type="date"
              required
              value={checkIn}
              min={props.mode === "create" ? today : undefined}
              disabled={checkInLocked}
              onChange={(e) => handleCheckInChange(e.target.value)}
              className={fieldClass}
            />
          </Field>
          <Field id="booking-check-out" label="Выезд" hint={nights > 0 ? `${nights} ${nightsWord(nights)}` : undefined}>
            <input
              id="booking-check-out"
              type="date"
              required
              value={checkOut}
              min={/^\d{4}-\d{2}-\d{2}$/.test(checkIn) ? nextDay(checkIn) : undefined}
              onChange={(e) => setCheckOut(e.target.value)}
              className={fieldClass}
            />
          </Field>

          <Field
            id="booking-room"
            label="Номер"
            hint={
              !datesValid
                ? "Выберите даты — покажем свободные номера"
                : roomsAvailability === undefined
                  ? "Проверяем свободные номера…"
                  : roomsAvailability === null
                    ? "Не удалось проверить свободные номера — сервер проверит при сохранении"
                    : selectedRoomFree === 0
                      ? "На эти даты свободных номеров этого типа нет"
                      : undefined
            }
          >
            <select id="booking-room" value={roomId} onChange={(e) => setRoomId(e.target.value)} className={fieldClass}>
              {bookableRooms.map((r) => {
                const free = freeFor(r.id);
                return (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {free !== undefined ? ` — свободно ${free} из ${r.unitsCount}` : ""}
                  </option>
                );
              })}
            </select>
          </Field>

          <Field
            id="booking-guests"
            label="Гостей"
            hint={room ? (overCapacity ? `В этот номер — не больше ${room.capacity}` : `До ${room.capacity} в этом номере`) : undefined}
          >
            <input
              id="booking-guests"
              type="number"
              required
              min={1}
              max={room?.capacity ?? 50}
              value={guests}
              onChange={(e) => setGuests(Math.max(1, Number(e.target.value) || 1))}
              className={fieldClass}
              aria-invalid={overCapacity || undefined}
            />
          </Field>
        </div>
      </section>

      {bookableServices.length > 0 && (
        <fieldset className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3">
          <legend className="sr-only">Дополнительные услуги</legend>
          <h2 className="text-lg font-semibold" aria-hidden="true">
            Дополнительные услуги
          </h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {bookableServices.map((service) => (
              <label
                key={service.id}
                className="flex items-start gap-3 rounded-xl border border-black/10 px-3 py-2.5 text-sm cursor-pointer hover:bg-accent-soft/30 has-[:checked]:border-accent"
              >
                <input
                  type="checkbox"
                  checked={upsellIds.includes(service.id)}
                  onChange={() => toggleService(service.id)}
                  className="mt-0.5 accent-accent"
                />
                <span>
                  <span className="block font-medium">{service.name}</span>
                  <span className="block text-xs opacity-60">{formatServicePrice(service)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Гость</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field id="booking-name" label="Имя">
              <input
                id="booking-name"
                required
                maxLength={200}
                autoComplete="off"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                className={fieldClass}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="booking-contact" label="Телефон" error={contactError ?? undefined}>
              <input
                id="booking-contact"
                required
                maxLength={200}
                autoComplete="off"
                type="tel"
                inputMode="tel"
                placeholder={siteConfig.business.guestPhone.example}
                value={contact}
                onChange={(e) => {
                  setContact(e.target.value);
                  setContactError(null);
                }}
                aria-invalid={Boolean(contactError)}
                aria-describedby={contactError ? "booking-contact-error" : undefined}
                className={fieldClass}
              />
            </Field>
          </div>
          {/* Почта необязательна и здесь, и в форме на сайте — но по другой причине:
              администратор записывает то, что гость назвал по телефону, и требовать
              у него адрес нечем. Правило обязательности из конфига сюда не переносится. */}
          <div className="sm:col-span-2">
            <Field id="booking-email" label="Электронная почта — необязательно">
              <input
                id="booking-email"
                type="email"
                maxLength={200}
                autoComplete="off"
                placeholder="name@example.com"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className={fieldClass}
                aria-describedby="booking-email-hint"
              />
            </Field>
            <p id="booking-email-hint" className="mt-1.5 text-sm opacity-65">
              Гостю уходят письма о заявке: при приёме — со ссылкой, дальше — при подтверждении
              и закрытии. Ошиблись в адресе — исправьте здесь, следующее письмо уйдёт на новый.
            </p>
          </div>
        </div>
      </section>

      {props.mode === "create" && (
        <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="font-heading text-lg font-semibold mb-2">Статус</legend>
            {ADMIN_CREATE_STATUSES.map((value) => {
              const disabled = value === "checked_in" && checkIn !== today;
              return (
                <label
                  key={value}
                  className={`flex items-start gap-3 rounded-xl border border-black/10 px-3 py-2.5 text-sm has-[:checked]:border-accent ${
                    disabled ? "opacity-50" : "cursor-pointer hover:bg-accent-soft/30"
                  }`}
                >
                  <input
                    type="radio"
                    name="booking-status"
                    value={value}
                    checked={status === value}
                    disabled={disabled}
                    onChange={() => setStatus(value)}
                    className="mt-0.5 accent-accent"
                  />
                  <span>
                    <span className="block font-medium">{STATUS_LABELS[value]}</span>
                    <span className="block text-xs opacity-60">{CREATE_STATUS_HINTS[value]}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <Field id="booking-note" label="Внутренняя заметка" hint="Видна только персоналу отеля">
            <textarea
              id="booking-note"
              rows={3}
              maxLength={2000}
              value={internalNote}
              onChange={(e) => setInternalNote(e.target.value)}
              className={fieldClass}
            />
          </Field>
        </section>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm opacity-60">
            {initial && !stayChanged ? "Сумма брони" : "Итого"}
            {nights > 0 && ` · ${nights} ${nightsWord(nights)}, ${guests} ${guestsWord(guests)}`}
          </p>
          <p className="text-2xl font-semibold font-heading">
            {initial && !stayChanged ? formatPrice(initial.totalPrice) : total !== null ? formatPrice(total) : "—"}
          </p>
          {initial && stayChanged && (
            <p className="text-xs opacity-60">Сумма будет пересчитана по текущим ценам</p>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          {props.mode === "edit" && (
            <button
              type="button"
              onClick={props.onCancel}
              className="rounded-xl border border-black/10 px-5 py-2.5 text-sm hover:bg-accent-soft/60 transition"
            >
              Отмена
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
          >
            {submitting ? "Сохраняем…" : props.mode === "create" ? "Создать бронь" : "Сохранить изменения"}
          </button>
        </div>
      </div>

    </form>
  );
}
