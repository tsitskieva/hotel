"use client";

import type { RequestDocumentsView } from "@/lib/documentAcceptance";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useRef, useState, useTransition } from "react";
import {
  adultsWord,
  childrenWord,
  formatDate,
  formatDateRange,
  formatPrice,
  guestsWord,
  nightsWord,
  roomsWord,
} from "@/components/booking/formatting";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { NoteEditor } from "@/components/admin/NoteEditor";
import { CopyLinkButton } from "@/components/booking/CopyLinkButton";
import { RepeatGuestBadge } from "@/components/admin/guests/RepeatGuestBadge";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { BookingForm } from "@/components/admin/bookings/BookingForm";
import { HoldExtensionForm } from "@/components/admin/bookings/HoldExtensionForm";
import {
  GUEST_EMAIL_OUTCOME_LABELS,
  SOURCE_LABELS,
  apiErrorMessage,
  closedHistoryLabel,
  contactHref,
  destructiveQuestion,
  formatTimestamp,
  guestEmailKindLabel,
  holdLabel,
  occupancyRefusal,
  pricingLineLabel,
  refusalDetails,
  roomName,
  serviceNames,
} from "@/components/admin/bookings/bookingFormat";
import {
  DESTRUCTIVE_TRANSITIONS,
  STATUS_LABELS,
  allowedTransitions,
  isEditableStatus,
  recordNoun,
  transitionBlocker,
  transitionLabel,
} from "@/lib/bookingLifecycle";
import { fromSqliteTimestamp } from "@/lib/dates";
import { guestLinkValid, guestRequestPath } from "@/lib/guestLink";
import { formatHoldDate, formatHoldTime, suggestedHoldExtension } from "@/lib/roomHold";
import { calculateBreakdown, nightsBetween } from "@/lib/pricing";
import { INCLUDES_REQUEST_LEVEL, REQUEST_LEVEL_TITLE, requestServicesView } from "@/lib/requestServices";
import type { BookingRecord, BookingStatus, GuestEmailLog } from "@/types";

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

async function patchBooking(
  id: number,
  body: object
): Promise<{ booking?: BookingRecord; error?: string; status: number } & Record<string, unknown>> {
  const res = await fetch(`/api/admin/bookings/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ...data, status: res.status };
}

export function BookingCard({
  booking: initialBooking,
  rooms,
  today,
  nowIso,
  guest,
  emails,
  documents,
}: {
  booking: BookingRecord;
  /**
   * Все номера заявки по порядку (задача 11, этап 2) — booking сам первый её элемент (якорь).
   * У заявки из одного номера `rooms.length === 1`, и карточка выглядит ровно как раньше.
   */
  rooms: BookingRecord[];
  today: string;
  /** Момент, на который показан срок удержания. С сервера — не из часов браузера. */
  nowIso: string;
  /** Карточка гостя этой брони; приходит с сервера и обновляется через router.refresh() */
  guest: { id: number; bookingsCount: number } | null;
  /** История писем гостю (раздел 9); обновляется тем же router.refresh() */
  emails: GuestEmailLog[];
  /** С какими редакциями документов согласился гость; null — заявка администратора, блока нет */
  documents: RequestDocumentsView | null;
}) {
  const router = useRouter();
  const [booking, setBooking] = useState(initialBooking);
  // Серверные данные страницы — источник истины. После router.refresh() Next присылает новый
  // payload, и проп приходит новым объектом; без обновления страницы ссылка та же. Такой проп
  // и принимаем — во время рендера, без смены key: карточка и её открытые диалоги не
  // пересоздаются. updatedAt как признак свежести не годится: точность — секунда.
  const [serverBooking, setServerBooking] = useState(initialBooking);
  if (initialBooking !== serverBooking) {
    setServerBooking(initialBooking);
    setBooking(initialBooking);
  }
  const [editing, setEditing] = useState(false);
  /**
   * Свежие данные с сервера ещё идут (задача 11, этап 3). router.refresh() ничего не возвращает;
   * вызванный внутри нашего перехода, он входит в него, и переход заканчивается, когда роутер
   * применил новый payload. Пока идёт — форму не открыть: она собралась бы из прежних данных.
   */
  const [refreshing, startRefresh] = useTransition();
  /**
   * Восстановление после отказа «Заявку изменили в другом окне»: payload, который был при
   * нажатии «Обновить данные». Форма пересобирается, только когда переход закончился И пришёл
   * другой payload — одного окончания перехода мало, если обновление не удалось.
   */
  const [conflictRefresh, setConflictRefresh] = useState<{ from: BookingRecord } | null>(null);
  const [conflictRefreshFailed, setConflictRefreshFailed] = useState(false);
  /** Пересборка формы из свежих данных — новым экземпляром, с пометкой «данные обновлены» */
  const [formKey, setFormKey] = useState(0);
  const [formRefreshed, setFormRefreshed] = useState(false);
  if (conflictRefresh && !refreshing) {
    setConflictRefresh(null);
    if (initialBooking !== conflictRefresh.from) {
      setFormKey((key) => key + 1);
      setFormRefreshed(true);
    } else {
      setConflictRefreshFailed(true);
    }
  }
  const [confirming, setConfirming] = useState<Transition | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  /**
   * Отказ подтверждения или продления по занятости — рядом «Изменить состав»: администратор
   * меняет номера заявки, не уходя из карточки (задача 11, этап 3)
   */
  const [offerEdit, setOfferEdit] = useState(false);
  const [extending, setExtending] = useState(false);
  const [extendError, setExtendError] = useState<string | null>(null);
  /** «Удержание продлено до …» — подтверждение после сохранения, для глаз и скринридера */
  const [extendNotice, setExtendNotice] = useState<string | null>(null);
  /**
   * Форма продления закрылась — фокус возвращается на её кнопку, а если продлевать больше
   * некуда и кнопка стала неактивной — на сообщение о продлении: неактивный элемент фокус не
   * принимает, и без этого он ушёл бы в начало страницы.
   */
  const returnFocusToExtend = useRef(false);

  const catalog = useCatalog();
  const nights = nightsBetween(booking.checkIn, booking.checkOut);
  const services = catalog.services.filter((s) => booking.upsellIds.includes(s.id));
  const breakdown = calculateBreakdown({
    pricePerNight: catalog.rooms.find((r) => r.id === booking.roomId)?.pricePerNight ?? 0,
    nights,
    guests: booking.guests,
    services,
  });
  const breakdownTotal = breakdown.reduce((sum, line) => sum + line.amount, 0);
  const href = contactHref(booking.contact);
  const transitions = allowedTransitions(booking.status) as readonly Transition[];
  const hold = holdLabel(booking, new Date(nowIso));
  const stayDates = formatDateRange(booking.checkIn, booking.checkOut);
  // Заявка на несколько номеров (задача 11, этап 2): rooms[0] — тот же booking (якорь).
  // У заявки из одного номера ветка ниже не задействуется вовсе.
  const isMultiRoom = rooms.length > 1;
  const totalPriceSum = rooms.reduce((sum, room) => sum + room.totalPrice, 0);
  // Услуга всей заявки показывается один раз (lib/requestServices.ts); одного номера это не касается
  const requestView = requestServicesView(rooms, nights, {
    service: (id) => catalog.services.find((s) => s.id === id),
    roomPrice: (id) => catalog.rooms.find((r) => r.id === id)?.pricePerNight,
  });
  // Продлевать можно только новую заявку и только если есть куда: срок не дальше конца дня
  // заезда (раздел 9.1, задача 6). Считается на момент с сервера, как и подпись срока.
  const extensionSuggestion =
    booking.status === "pending" ? suggestedHoldExtension(booking, new Date(nowIso)) : null;

  /**
   * Почему подтвердить или продлить не вышло — словами, а не кодом ошибки. Просроченная заявка
   * номера не держит (раздел 9.1), и за это время их могли занять: администратор должен понимать,
   * что именно произошло, каких категорий не хватило и что делать дальше.
   */
  function occupancyErrorMessage(action: "confirm" | "extend", data: unknown): string {
    const refusal = refusalDetails(data);
    if (refusal.error !== "room_taken") return apiErrorMessage(refusal.error);
    return occupancyRefusal({
      action,
      catalog,
      shortages: refusal.shortages,
      roomsCount: rooms.length,
      fallbackRoomId: booking.roomId,
      stayDates,
      expired: hold?.expired ? (hold.moment ? `истёк ${hold.moment}` : "не был задан") : null,
    });
  }

  async function runTransition(to: Transition) {
    setBusy(true);
    setActionError(null);
    setOfferEdit(false);
    try {
      const result = await patchBooking(booking.id, { type: "status", status: to });
      if (result.status === 401) return router.push("/admin/login");
      if (!result.booking) {
        setOfferEdit(result.error === "room_taken" && isEditableStatus(booking.status));
        return setActionError(occupancyErrorMessage("confirm", result));
      }
      setBooking(result.booking);
      setConfirming(null);
      router.refresh();
    } catch {
      setActionError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  async function runExtension(date: string, time: string) {
    setBusy(true);
    setExtendError(null);
    try {
      const result = await patchBooking(booking.id, {
        type: "extend_hold",
        date,
        time,
        expectedHoldUntil: booking.holdUntil,
      });
      if (result.status === 401) return router.push("/admin/login");
      if (!result.booking) {
        setOfferEdit(result.error === "room_taken");
        return setExtendError(occupancyErrorMessage("extend", result));
      }
      setBooking(result.booking);
      returnFocusToExtend.current = true;
      setExtending(false);
      const until = fromSqliteTimestamp(result.booking.holdUntil!);
      setExtendNotice(`Удержание продлено до ${formatHoldTime(until)}, ${formatHoldDate(until)}.`);
      router.refresh();
    } catch {
      setExtendError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  function refreshAfterConflict() {
    setConflictRefreshFailed(false);
    setConflictRefresh({ from: initialBooking });
    startRefresh(() => router.refresh());
  }

  /** Форма правки: закрыть продление, убрать отказ и перевести фокус в форму */
  function openEdit() {
    setFormRefreshed(false);
    setConflictRefreshFailed(false);
    setExtending(false);
    setExtendError(null);
    setActionError(null);
    setOfferEdit(false);
    setEditing(true);
    // Первое доступное поле: у заселённого гостя заезд заперт
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("#booking-check-in:not(:disabled), #booking-check-out")?.focus()
    );
  }

  async function saveNote(draft: string): Promise<string | null> {
    const result = await patchBooking(booking.id, { type: "note", internalNote: draft });
    if (result.status === 401) {
      router.push("/admin/login");
      return null;
    }
    if (!result.booking) return null;
    setBooking(result.booking);
    return result.booking.internalNote;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/bookings" className="text-sm opacity-70 hover:opacity-100 hover:text-accent">
          ← К списку
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold">
            {recordNoun(booking)} №{booking.id}
            {isMultiRoom && ` · ${rooms.length} ${roomsWord(rooms.length)}`}
          </h1>
          <StatusBadge status={booking.status} />
        </div>
        <p className="mt-1 text-sm opacity-60">
          {SOURCE_LABELS[booking.source]} · {formatTimestamp(booking.createdAt)}
        </p>
      </div>

      {hold?.expired && (
        <p role="status" className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 text-sm text-amber-900">
          <span aria-hidden="true" className="mr-1">⌛</span>
          {hold.moment ? `Срок удержания истёк ${hold.moment}.` : "Срок удержания не задан."}{" "}
          {isMultiRoom
            ? "Номера снова доступны другим гостям. Заявку нужно разобрать: подтвердить или продлить удержание, если номера свободны, либо отклонить."
            : "Номер снова доступен другим гостям. Заявку нужно разобрать: подтвердить или продлить удержание, если номер свободен, либо отклонить."}
        </p>
      )}

      {transitions.length > 0 && (
        <section aria-label={`Действия с ${recordNoun(booking, "ins")} №${booking.id}`} className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3">
          {extending && extensionSuggestion ? (
            <HoldExtensionForm
              suggestion={extensionSuggestion}
              today={today}
              checkIn={booking.checkIn}
              current={hold?.short ?? ""}
              busy={busy}
              error={extendError}
              multiRoom={isMultiRoom}
              onSubmit={runExtension}
              onCancel={() => {
                returnFocusToExtend.current = true;
                setExtending(false);
                setExtendError(null);
              }}
            />
          ) : confirming ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-medium">
                {/* Переспрос появляется только после нажатия, в браузере, — «сейчас» здесь
                    настоящее, а не момент отрисовки страницы на сервере */}
                {destructiveQuestion(booking, confirming, new Date(), rooms.length)}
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
                  {busy ? "Сохраняем…" : `Да, ${transitionLabel(booking.status, confirming).toLowerCase()}`}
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
                    {transitionLabel(booking.status, to)}
                  </button>
                );
              })}
              {booking.status === "pending" && (
                <button
                  type="button"
                  // После формы фокус возвращается сюда, а не в начало страницы. Неактивной
                  // кнопке он не достаётся — его берёт сообщение о продлении ниже
                  ref={(el) => {
                    if (el && !el.disabled && returnFocusToExtend.current) {
                      returnFocusToExtend.current = false;
                      el.focus();
                    }
                  }}
                  disabled={busy || !extensionSuggestion}
                  aria-describedby={extensionSuggestion ? undefined : "hold-extension-unavailable"}
                  onClick={() => {
                    setExtendNotice(null);
                    setActionError(null);
                    setExtending(true);
                  }}
                  className={secondaryButton}
                >
                  Продлить удержание
                </button>
              )}
            </div>
          )}
          {!confirming && !extending && booking.status === "pending" && !extensionSuggestion && (
            <p id="hold-extension-unavailable" className="text-xs opacity-60">
              Продлить удержание некуда: срок не может быть позже конца дня заезда — {formatDate(booking.checkIn)}.
            </p>
          )}
          {extendNotice && !extending && (
            <p
              role="status"
              // Фокус сюда ставится только программно, когда кнопка продления стала неактивной;
              // Tab отсюда ведёт дальше по карточке. Пояснение «некуда» читается вместе с сообщением.
              tabIndex={-1}
              ref={(el) => {
                if (el && returnFocusToExtend.current) {
                  returnFocusToExtend.current = false;
                  el.focus();
                }
              }}
              aria-describedby={extensionSuggestion ? undefined : "hold-extension-unavailable"}
              className="text-sm rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {extendNotice}
            </p>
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
          {offerEdit && (actionError || extendError) && !editing && (
            <div>
              <button type="button" onClick={openEdit} disabled={refreshing} className={secondaryButton}>
                Изменить состав
              </button>
            </div>
          )}
        </section>
      )}

      {editing ? (
        <BookingForm
          key={formKey}
          mode="edit"
          booking={booking}
          rooms={rooms}
          today={today}
          refreshed={formRefreshed}
          refresh={{ pending: refreshing, failed: conflictRefreshFailed, start: refreshAfterConflict }}
          onCancel={() => setEditing(false)}
          onSaved={(updated) => {
            setBooking(updated);
            setEditing(false);
            // Пока свежие номера не пришли, «Изменить данные» недоступна (см. refreshing)
            startRefresh(() => router.refresh());
          }}
        />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <InfoBlock title="Гость">
              <p className="text-lg font-medium">{booking.guestName}</p>
              <p className="mt-1 text-sm break-words">
                Телефон:{" "}
                {href ? (
                  <a href={href} className="text-accent underline underline-offset-2">
                    {booking.contact}
                  </a>
                ) : (
                  booking.contact
                )}
              </p>
              {guest && (
                <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  {guest.bookingsCount > 1 && <RepeatGuestBadge count={guest.bookingsCount} />}
                  <Link href={`/admin/guests/${guest.id}`} className="text-accent hover:underline underline-offset-2">
                    Карточка гостя →
                  </Link>
                </p>
              )}

              {/* Автоматической отправки ссылки пока нет: администратор вставляет её сам,
                  когда пишет гостю. Срок жизни ссылки считается по тому же «сегодня», что
                  пришло с сервера, — иначе после полуночи браузер и сервер разошлись бы. */}
              <div className="mt-4">
                <CopyLinkButton
                  path={guestRequestPath(booking.guestToken)}
                  label="Скопировать ссылку для гостя"
                  disabled={!guestLinkValid(booking, today)}
                  className={secondaryButton}
                />
                {!guestLinkValid(booking, today) && (
                  <p className="mt-2 text-xs opacity-60">
                    Ссылка устарела — страница заявки открывалась до {formatDate(booking.checkOut)}
                    {" "}плюс запас. Гостю она больше ничего не покажет.
                  </p>
                )}
              </div>

              {/* Письма гостю (раздел 9). Администратор должен видеть, дошло ли письмо:
                  гость, который его не получил, иначе выглядит просто молчащим. */}
              <div className="mt-4 pt-4 border-t border-black/10">
                <h3 className="font-sans! text-sm font-medium opacity-60">Письма гостю</h3>
                {booking.contactEmail ? (
                  <>
                    <p className="mt-1.5 text-sm break-words">
                      <a
                        href={`mailto:${booking.contactEmail}`}
                        className="text-accent underline underline-offset-2"
                      >
                        {booking.contactEmail}
                      </a>
                    </p>
                    {emails.length > 0 ? (
                      <dl className="mt-2 flex flex-col gap-1 text-sm">
                        {emails.map((email) => (
                          <div key={email.id} className="flex flex-wrap justify-between gap-x-4">
                            <dt className="opacity-80">{guestEmailKindLabel(email.kind, booking.status)}</dt>
                            <dd
                              className={
                                // demo — тоже спокойный исход: письмо не потерялось, его
                                // намеренно не отправили на зарезервированный адрес
                                email.outcome === "sent" || email.outcome === "demo"
                                  ? "opacity-80"
                                  : "text-amber-800 font-medium"
                              }
                            >
                              {GUEST_EMAIL_OUTCOME_LABELS[email.outcome]}
                              {", "}
                              {formatTimestamp(email.createdAt)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="mt-2 text-sm opacity-65">Писем пока не было.</p>
                    )}
                  </>
                ) : (
                  <p className="mt-1.5 text-sm opacity-65">
                    Гость не указал почту — писем по этой заявке нет. Ссылку можно скопировать
                    выше и отправить самому.
                  </p>
                )}
              </div>
            </InfoBlock>

            {isMultiRoom ? (
              <InfoBlock title="Проживание">
                <p className="text-sm">
                  {formatDate(booking.checkIn)} — {formatDate(booking.checkOut)} · {nights} {nightsWord(nights)}
                </p>
                <ul className="mt-3 flex flex-col gap-3">
                  {rooms.map((room, index) => {
                    const childrenCount = room.children ?? 0;
                    const adultsCount = room.guests - childrenCount;
                    return (
                      <li key={room.id} className="pt-3 first:pt-0 first:border-0 border-t border-black/10">
                        <p className="text-sm font-medium">
                          Номер {index + 1} · {roomName(catalog, room.roomId)}
                        </p>
                        <p className="text-sm opacity-80">
                          {adultsCount} {adultsWord(adultsCount)}
                          {childrenCount > 0 && `, ${childrenCount} ${childrenWord(childrenCount)}`}
                        </p>
                        {requestView.rooms[index].serviceIds.length > 0 && (
                          <p className="mt-1 text-sm opacity-80">Услуги: {serviceNames(catalog, requestView.rooms[index].serviceIds).join(", ")}</p>
                        )}
                      </li>
                    );
                  })}
                  {requestView.requestLevel.length > 0 && (
                    <li className="pt-3 border-t border-black/10">
                      <p className="text-sm font-medium">{REQUEST_LEVEL_TITLE}</p>
                      <p className="text-sm opacity-80">
                        Услуги: {serviceNames(catalog, requestView.requestLevel.map(({ id }) => id)).join(", ")}
                      </p>
                    </li>
                  )}
                </ul>
              </InfoBlock>
            ) : (
              <InfoBlock title="Проживание">
                <p className="text-lg font-medium">{roomName(catalog, booking.roomId)}</p>
                <p className="mt-1 text-sm">
                  {formatDate(booking.checkIn)} — {formatDate(booking.checkOut)} · {nights} {nightsWord(nights)}
                </p>
                <p className="text-sm">
                  {booking.guests} {guestsWord(booking.guests)}
                </p>
                {booking.upsellIds.length > 0 && (
                  <p className="mt-2 text-sm opacity-80">Услуги: {serviceNames(catalog, booking.upsellIds).join(", ")}</p>
                )}
              </InfoBlock>
            )}

            {isMultiRoom ? (
              <InfoBlock title="Стоимость">
                <dl className="flex flex-col gap-1.5 text-sm">
                  {rooms.map((room, index) => (
                    <div key={room.id} className="flex justify-between gap-4">
                      <dt className="opacity-80">
                        Номер {index + 1} · {roomName(catalog, room.roomId)}
                        {requestView.rooms[index].includesRequestLevel && ` (${INCLUDES_REQUEST_LEVEL})`}
                      </dt>
                      <dd className="whitespace-nowrap">{formatPrice(requestView.rooms[index].amount)}</dd>
                    </div>
                  ))}
                  {requestView.requestLevel.flatMap(({ id, amount }) =>
                    amount === null
                      ? []
                      : [
                          <div key={id} className="flex justify-between gap-4">
                            <dt className="opacity-80">
                              {REQUEST_LEVEL_TITLE} · {serviceNames(catalog, [id])[0]}
                            </dt>
                            <dd className="whitespace-nowrap">{amount === 0 ? "Бесплатно" : formatPrice(amount)}</dd>
                          </div>,
                        ]
                  )}
                  <div className="mt-2 pt-2 border-t border-black/10 flex justify-between gap-4 font-semibold">
                    <dt>Сумма {recordNoun(booking, "gen")}</dt>
                    <dd className="whitespace-nowrap">{formatPrice(totalPriceSum)}</dd>
                  </div>
                </dl>
              </InfoBlock>
            ) : (
              <InfoBlock title="Стоимость">
                <dl className="flex flex-col gap-1.5 text-sm">
                  {breakdown.map((line) => (
                    <div key={line.serviceId ?? "room"} className="flex justify-between gap-4">
                      <dt className="opacity-80">{pricingLineLabel(catalog, line, booking, nights)}</dt>
                      <dd className="whitespace-nowrap">{formatPrice(line.amount)}</dd>
                    </div>
                  ))}
                  <div className="mt-2 pt-2 border-t border-black/10 flex justify-between gap-4 font-semibold">
                    <dt>Сумма {recordNoun(booking, "gen")}</dt>
                    <dd className="whitespace-nowrap">{formatPrice(booking.totalPrice)}</dd>
                  </div>
                </dl>
                {breakdownTotal !== booking.totalPrice && (
                  <p className="mt-2 text-xs opacity-60">
                    Разбивка — по текущим ценам. Цены изменились позже, сумма {recordNoun(booking, "gen")}{" "}
                    осталась прежней.
                  </p>
                )}
              </InfoBlock>
            )}

            {documents && (
              <InfoBlock title="Документы">
                {documents.state === "before_tracking" ? (
                  <p className="text-sm">Согласие дано до учёта редакций</p>
                ) : documents.state === "unreadable" ? (
                  <p className="text-sm text-amber-800">Запись о согласии не удалось прочитать</p>
                ) : (
                  <>
                    <ul className="flex flex-col gap-2 text-sm">
                      {documents.documents.map((row) => (
                        <li key={row.href}>
                          <a href={row.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                            {row.title}
                            <span className="sr-only"> (откроется в новой вкладке)</span>
                          </a>
                          <span className="block text-xs opacity-60">{row.editionLine}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-3 text-xs opacity-60">Согласие отмечено при отправке заявки, {formatTimestamp(booking.createdAt)}. По ссылке — текст со значениями полей на момент отправки.</p>
                  </>
                )}
              </InfoBlock>
            )}

            {/* suppressHydrationWarning здесь больше не нужен: formatTimestamp печатает время
                в поясе отеля, поэтому сервер и браузер дают одну и ту же строку. Если
                предупреждение о гидратации вернётся — значит пояс где-то снова взялся
                у окружения, и глушить его нельзя. */}
            <InfoBlock title="История">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="opacity-60">Создана</dt>
                <dd>{formatTimestamp(booking.createdAt)}</dd>
                {hold && (
                  <>
                    <dt className="opacity-60">{hold.expired ? "Срок удержания" : "Держит номер до"}</dt>
                    <dd className={hold.expired ? "text-amber-800 font-medium" : undefined}>
                      {hold.expired ? hold.full : formatTimestamp(booking.holdUntil!)}
                    </dd>
                  </>
                )}
                {booking.holdExtensions.map((extension, index) => (
                  <Fragment key={index}>
                    <dt className="opacity-60">Удержание продлено</dt>
                    <dd>
                      до {formatTimestamp(extension.to)}
                      <span className="block text-xs opacity-60">продлено {formatTimestamp(extension.at)}</span>
                    </dd>
                  </Fragment>
                ))}
                {booking.confirmedAt && (
                  <>
                    <dt className="opacity-60">Подтверждена</dt>
                    <dd>{formatTimestamp(booking.confirmedAt)}</dd>
                  </>
                )}
                {booking.checkedInAt && (
                  <>
                    <dt className="opacity-60">Заезд отмечен</dt>
                    <dd>{formatTimestamp(booking.checkedInAt)}</dd>
                  </>
                )}
                {booking.checkedOutAt && (
                  <>
                    <dt className="opacity-60">Выезд отмечен</dt>
                    <dd>{formatTimestamp(booking.checkedOutAt)}</dd>
                  </>
                )}
                {booking.closedAt && (
                  <>
                    <dt className="opacity-60">{closedHistoryLabel(booking)}</dt>
                    <dd>{formatTimestamp(booking.closedAt)}</dd>
                  </>
                )}
                {booking.updatedAt && (
                  <>
                    <dt className="opacity-60">Изменена</dt>
                    <dd>{formatTimestamp(booking.updatedAt)}</dd>
                  </>
                )}
              </dl>
            </InfoBlock>
          </div>

          {isEditableStatus(booking.status) && (
            <div>
              <button
                type="button"
                onClick={openEdit}
                disabled={refreshing}
                aria-describedby={refreshing ? "booking-refreshing" : undefined}
                className={secondaryButton}
              >
                Изменить данные
              </button>
              <span id="booking-refreshing" role="status" className="ml-3 text-sm opacity-70">
                {refreshing ? "Обновляем данные…" : ""}
              </span>
            </div>
          )}
          {!isEditableStatus(booking.status) && (
            <p className="text-sm opacity-60">
              {recordNoun(booking)} в статусе «{STATUS_LABELS[booking.status]}» — данные больше не
              меняются, заметку можно дополнить.
            </p>
          )}
        </>
      )}

      <NoteEditor
        id="booking-internal-note"
        label="Внутренняя заметка"
        hint="Видна только персоналу отеля — гостю не показывается"
        placeholder="Например: поздний заезд около 23:00, просили детскую кроватку"
        value={booking.internalNote}
        onSave={saveNote}
      />
    </div>
  );
}
