"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";
import { ConfirmationMessage } from "@/components/booking/ConfirmationMessage";
import { ContactFields } from "@/components/booking/ContactFields";
import { DateCheckPanel } from "@/components/booking/DateCheckPanel";
import { PriceSummary } from "@/components/booking/PriceSummary";
import { RoomOptionList } from "@/components/booking/RoomOptionList";
import { UpsellList } from "@/components/booking/UpsellList";
import { validateSearch } from "@/components/booking/searchValidation";
import { GroupStayNotice } from "@/components/booking/GroupStayNotice";
import { RoomUnavailablePanel } from "@/components/booking/RoomUnavailablePanel";
import { HotelContactText } from "@/components/booking/HotelContactText";
import {
  maxRoomCapacity,
  roomBlockReason,
  roomsOnSale,
  searchOutcome,
} from "@/components/booking/roomReasons";
import { fieldErrors } from "@/lib/apiErrors";
import { MAX_STAY_NIGHTS, bookingWindow } from "@/lib/availability";
import { formatDateLong, guestsGenitiveLabel, nightsLabel } from "@/components/booking/formatting";

/** Поля формы контактов: ошибку сервера по ним показывает само поле */
const CONTACT_FIELDS = ["guestName", "contact", "contactEmail"];

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-3.5 h-3.5 shrink-0"
      aria-hidden
    >
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 1 1 8 0v3" />
    </svg>
  );
}

interface Props {
  /** narrow — колонка на странице номера: без списка вариантов и без второй колонки */
  variant?: "full" | "narrow";
  /** Подпись кнопки перехода к контактам. По умолчанию — общая надпись из конфига. */
  proceedLabel?: string;
  /**
   * panel — виджет лежит в выезжающей панели бронирования: своя карточка ему не нужна,
   * а ширины контейнера (420px) не хватает на раскладку полосы дат по брейкпоинтам окна.
   */
  surface?: "card" | "panel";
}

export function BookingWidget({
  variant = "full",
  proceedLabel = siteConfig.booking.cta.proceed,
  surface = "card",
}: Props) {
  const {
    step,
    setStep,
    checkIn,
    checkOut,
    nights,
    adults,
    children,
    guests,
    lockRoom,
    upsellIds,
    guestName,
    contact,
    contactEmail,
    availability,
    retryAvailability,
    markRoomWithdrawn,
    submitNotice,
    setSubmitNotice,
    requestDateFocus,
    announce,
    setResult,
  } = useBooking();
  const { room } = useBookingTotals();
  const prefersReducedMotion = useReducedMotion();

  const { rooms } = useCatalog();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ReactNode>(null);

  // Единственное место, где виджет занимает всю ширину секции: только на главной
  // (variant="full" surface="card" — DirectBookingForm.tsx). В панели каталога и на
  // странице номера колонка и так узкая, двухколоночная раскладка шагов там не нужна.
  const wide = variant === "full" && surface === "card";

  const expanded = step !== "search";
  const showRoomList = variant === "full" && !lockRoom;
  const texts = siteConfig.booking.unavailable;

  // Номер не выбирается автоматически — ни по умолчанию, ни при смене доступности:
  // гость выбирает его сам в списке (или уже пришёл с карточки конкретного номера).

  const searchErrors = validateSearch({ checkIn, checkOut, adults, children });
  const datesValid = Object.keys(searchErrors).length === 0 && nights > 0;

  // Гостей больше, чем помещается в любой номер в продаже, — блок для групп, а не причина
  // у отдельного номера: другой номер тут не поможет
  const onSaleCapacity = maxRoomCapacity(roomsOnSale(rooms, availability));
  const groupStay = onSaleCapacity > 0 && guests > onSaleCapacity;
  const reason = room && !groupStay ? roomBlockReason(room, { availability, guests }) : null;
  const canProceed = Boolean(room) && datesValid && !groupStay && reason === null;

  // Главная: выбирать в списке нечего (всё занято или не помещаются гости) — причину и выход
  // уже назвало сообщение над списком, кнопка «Перейти к заявке» с подсказкой «выберите номер»
  // только спорила бы с ним
  const outcome = searchOutcome(rooms, { availability, guests, hasDates: nights > 0 });
  const nothingToChoose = showRoomList && (outcome === "allBusy" || outcome === "noneForGuests");

  // Кнопка без слов не бывает серой: пока идти дальше нельзя, прямо над ней — чего не хватает
  // (подсказка на месте стоимости, PriceSummary), и кнопка на неё ссылается
  const proceedHintId = useId();

  const editDates = () => requestDateFocus("section", "dates");
  const editGuests = () => requestDateFocus("section", "guests");

  /* Кнопки «выбрать эти даты» и «Выбрать» исчезают вместе с блоком причины — фокус ушёл бы в
     начало страницы. Даты: фокус на колонку шага (её содержимое пересчитается под новые даты).
     Категория: на «Перейти к заявке», которая появляется для новой категории. */
  const stepBodyRef = useRef<HTMLDivElement>(null);
  const proceedRef = useRef<HTMLButtonElement>(null);
  const [focusProceedNonce, setFocusProceedNonce] = useState(0);

  useEffect(() => {
    if (focusProceedNonce === 0) return;
    const frame = requestAnimationFrame(() => (proceedRef.current ?? stepBodyRef.current)?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusProceedNonce]);

  const focusStepBody = () => requestAnimationFrame(() => stepBodyRef.current?.focus());
  const handleSwitched = (next: { name: string }) => {
    announce(texts.room.switched({ roomName: next.name }));
    setFocusProceedNonce((n) => n + 1);
  };

  // Полоса дат схлопывается в компактную строку заново на каждый обычный переход между шагами
  // (см. `collapseKey` в DateCheckPanel), но НЕ на автовозврат ниже: там гость только что
  // редактировал полосу, и она должна остаться раскрытой.
  const [barCollapseKey, setBarCollapseKey] = useState(0);
  const bumpBarCollapse = () => setBarCollapseKey((k) => k + 1);

  function handleProceed() {
    if (!canProceed) return;
    setError(null);
    setSubmitNotice(null);
    bumpBarCollapse();
    setStep("contacts");
  }

  /** «← Вернуться к выбору номера» по своей воле — возврат по-другому: полоса сворачивается заново */
  function handleBack() {
    setError(null);
    setSubmitNotice(null);
    bumpBarCollapse();
    setStep("rooms");
  }

  /** Отказ, из-за которого выбирать нужно заново: форма возвращается к выбору номера */
  function backToRooms(message: string) {
    setError(null);
    setSubmitNotice(message);
    setStep("rooms");
  }

  /**
   * Шаг контактов: гость поправил даты или гостей в полосе (она видна и здесь), и выбранный
   * номер перестал подходить — не дожидаемся отказа сервера при отправке, возвращаем к выбору
   * номера с настоящей причиной сразу. Полосу при этом не сворачиваем: гость только что её
   * редактировал (см. коллбэк ниже — без bumpBarCollapse, в отличие от handleProceed/handleBack).
   *
   * setState здесь — не побочный эффект внешней системы, а прямое следствие смены зависимостей
   * (`groupStay`/`reason` посчитаны из контекста бронирования): тот же случай, что в Header.tsx.
   */
  useEffect(() => {
    if (step !== "contacts") return;
    const message = groupStay
      ? siteConfig.booking.unavailable.contacts.returnedGroup
      : room && reason
        ? siteConfig.booking.unavailable.contacts.returnedRoom({ roomName: room.name })
        : null;
    if (message === null) return;
    /* eslint-disable react-hooks/set-state-in-effect -- возврат к выбору номера должен
       случиться сразу, как только правка в полосе сделала номер негодным, а не после
       следующего действия гостя; событие-обработчик, который мог бы это вызвать, — сама
       правка полосы дат несколькими шагами выше по дереву (DateCheckPanel), не этот компонент. */
    setError(null);
    setSubmitNotice(message);
    setStep("rooms");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [step, groupStay, room, reason, setError, setSubmitNotice, setStep]);

  /**
   * Отправка заявки. Возвращает ошибки полей, если сервер их вернул, — показывает их у
   * полей сама форма контактов. Общая строка остаётся для того, что к полю не привязано:
   * занятые даты, обрыв связи, неизвестный отказ.
   */
  async function handleSubmit(): Promise<Record<string, string> | undefined> {
    // Полоса дат теперь видна и редактируется на шаге контактов (задача 15) — гость мог начать
    // менять даты, не закончить выбор и нажать «Отправить заявку». Раньше кнопка в этом случае
    // молчала; теперь называет, чего не хватает, и переводит фокус в полосу.
    if (!checkIn || !checkOut) {
      setError(texts.submit.missingDates);
      requestDateFocus("section", "dates");
      return;
    }
    if (!room) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: room.id,
          checkIn,
          checkOut,
          guests,
          upsellIds,
          guestName,
          contact,
          contactEmail,
        }),
      });

      // Ответ без JSON — сбой на стороне сервера, а не обрыв связи: гостю так и говорим
      const data = await res.json().catch(() => null);
      if (!data) {
        setError(<HotelContactText text={texts.submit.serverDown} />);
        return;
      }

      if (!res.ok) {
        const fields = fieldErrors(data);
        const contactErrors = Object.fromEntries(
          Object.entries(fields).filter(([field]) => CONTACT_FIELDS.includes(field))
        );
        if (Object.keys(contactErrors).length > 0) return contactErrors as Record<string, string>;
        // Сервер не принял то, чего в форме контактов нет (даты, гости, номер), — раньше
        // такой отказ не показывался вовсе
        if (Object.keys(fields).length > 0) {
          setError(texts.submit.stayRejected);
          return;
        }

        switch (data.error) {
          case "unavailable":
            // Пока гость заполнял форму, даты заняли: занятость проверяется заново, и у выбора
            // номера видна причина — а для номера, который выбрать уже нельзя, варианты
            retryAvailability();
            backToRooms(texts.submit.unavailable({ roomName: room.name }));
            return;
          case "room_inactive":
          case "unknown_room":
            markRoomWithdrawn(room.id);
            backToRooms(texts.submit.roomInactive({ roomName: room.name }));
            return;
          case "too_many_guests":
            setError(texts.submit.tooManyGuests({ guestsLabel: guestsGenitiveLabel(room.capacity) }));
            return;
          case "past_date":
            setError(texts.submit.pastDate);
            return;
          case "invalid_dates":
            setError(texts.submit.invalidDates({ nightsLabel: nightsLabel(MAX_STAY_NIGHTS) }));
            return;
          case "beyond_horizon": {
            const { notAfter } = bookingWindow();
            setError(texts.submit.beyondHorizon({ lastDateLabel: `${formatDateLong(notAfter)} ${notAfter.slice(0, 4)}` }));
            return;
          }
          case "service_inactive":
          case "unknown_service":
            setError(texts.submit.serviceInactive);
            return;
          default:
            setError(texts.submit.generic);
            return;
        }
      }

      setResult({
        id: data.id,
        status: data.status,
        message: data.message,
        total: data.total,
        requestToken: data.requestToken,
        emailSentTo: data.emailSentTo ?? null,
      });
      setStep("success");
    } catch {
      setError(texts.submit.offline);
    } finally {
      setSubmitting(false);
    }
  }

  const openTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.35, ease: [0.22, 1, 0.36, 1] as const };
  const stepTransition = prefersReducedMotion ? { duration: 0 } : { duration: 0.2 };

  return (
    <div className={expanded && surface === "card" ? "rounded-2xl bg-card shadow-lg" : ""}>
      {step !== "success" && (
        <DateCheckPanel
          variant={expanded ? "bar" : "card"}
          target="section"
          submitLabel={siteConfig.directBooking.submitLabel}
          onSubmitSuccess={() => setStep("rooms")}
          onCollapse={variant === "full" ? () => setStep("search") : undefined}
          dense={surface === "panel"}
          narrow={variant === "narrow"}
          // Панель (420px) тесная для полной полосы на любой ширине окна — сворачивается всегда;
          // главная и страница номера сворачивают её только на телефоне (задача 15).
          collapse={surface === "panel" ? "always" : "phone"}
          collapseKey={barCollapseKey}
        />
      )}

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="widget-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={openTransition}
            className="overflow-hidden"
          >
            <div
              className={`px-5 pb-5 pt-5 ${
                surface === "panel" ? "" : "md:px-8 md:pb-8 md:pt-6"
              } ${step === "success" ? "" : "border-t border-black/8"}`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={step}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={stepTransition}
                >
                  {step === "rooms" && submitNotice && (
                    <p
                      role="alert"
                      className="mb-5 rounded-xl border border-black/10 bg-accent-soft/50 px-4 py-3 text-sm"
                    >
                      {submitNotice}
                    </p>
                  )}

                  {step === "rooms" && (
                    <div
                      className={
                        showRoomList
                          ? "grid grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"
                          : ""
                      }
                    >
                      {showRoomList && (
                        <div className="lg:pr-8 xl:pr-10 pb-6 lg:pb-0">
                          <RoomOptionList />
                        </div>
                      )}

                      <div
                        ref={stepBodyRef}
                        tabIndex={-1}
                        className={`space-y-3 focus:outline-none ${
                          showRoomList
                            ? "border-t lg:border-t-0 lg:border-l border-black/10 pt-6 lg:pt-0 lg:pl-8 xl:pl-10"
                            : ""
                        }`}
                      >
                        {nothingToChoose ? null : groupStay ? (
                          /* На главной блок для групп уже стоит над списком номеров */
                          !showRoomList && (
                            <GroupStayNotice
                              guests={guests}
                              capacity={onSaleCapacity}
                              onChangeGuests={editGuests}
                            />
                          )
                        ) : room && reason ? (
                          <RoomUnavailablePanel
                            room={room}
                            reason={reason}
                            mode={lockRoom ? "link" : "switch"}
                            onChangeDates={editDates}
                            onChangeGuests={editGuests}
                            onDatesPicked={focusStepBody}
                            onSwitched={handleSwitched}
                          />
                        ) : (
                          <>
                            <UpsellList />
                            <PriceSummary hintId={proceedHintId} />

                            <div>
                              <Button
                                ref={proceedRef}
                                emphasis="strong"
                                onClick={handleProceed}
                                className="w-full"
                                disabled={!canProceed}
                                aria-describedby={canProceed ? undefined : proceedHintId}
                              >
                                {proceedLabel}
                              </Button>

                              <p className="mt-3 flex items-center justify-center gap-1.5 text-xs opacity-60">
                                <LockIcon />
                                {siteConfig.directBooking.assuranceNote}
                              </p>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {step === "contacts" && (
                    <ContactFields
                      onSubmit={handleSubmit}
                      submitting={submitting}
                      error={error}
                      wide={wide}
                      onBack={handleBack}
                    />
                  )}

                  {step === "success" && <ConfirmationMessage wide={wide} />}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
