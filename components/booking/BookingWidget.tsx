"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";
import { ConfirmationMessage } from "@/components/booking/ConfirmationMessage";
import { ContactFields } from "@/components/booking/ContactFields";
import { DateCheckPanel } from "@/components/booking/DateCheckPanel";
import { GuestCounter } from "@/components/booking/GuestCounter";
import { PriceSummary } from "@/components/booking/PriceSummary";
import { RoomOptionList } from "@/components/booking/RoomOptionList";
import { UpsellList } from "@/components/booking/UpsellList";
import { validateSearch } from "@/components/booking/searchValidation";
import { fieldErrors } from "@/lib/apiErrors";
import { guestsGenitive } from "@/components/booking/formatting";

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
    setResult,
  } = useBooking();
  const { room } = useBookingTotals();
  const prefersReducedMotion = useReducedMotion();

  const { rooms } = useCatalog();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gateMessage, setGateMessage] = useState<string | null>(null);

  // Единственное место, где виджет занимает всю ширину секции: только на главной
  // (variant="full" surface="card" — DirectBookingForm.tsx). В панели каталога и на
  // странице номера колонка и так узкая, двухколоночная раскладка шагов там не нужна.
  const wide = variant === "full" && surface === "card";

  const expanded = step !== "search";
  const showRoomList = variant === "full" && !lockRoom;
  const unavailableIds = availability.unavailableRoomIds;

  // Номер не выбирается автоматически — ни по умолчанию, ни при смене доступности:
  // гость выбирает его сам в списке (или уже пришёл с карточки конкретного номера).

  const searchErrors = validateSearch({ checkIn, checkOut, adults, children });
  const datesValid = Object.keys(searchErrors).length === 0 && nights > 0;
  const roomUnavailable = room ? unavailableIds.includes(room.id) : false;
  const capacityExceeded = room ? guests > room.capacity : false;
  const canProceed = Boolean(room) && datesValid && !roomUnavailable && !capacityExceeded;

  const roomThatFits = rooms.find(
    (r) => r.capacity >= guests && !unavailableIds.includes(r.id)
  );

  function handleProceed() {
    if (!canProceed) {
      setGateMessage(
        !datesValid
          ? "Проверьте даты и количество гостей в строке выше."
          : "Выберите подходящий вариант, который вмещает всех гостей."
      );
      return;
    }
    setGateMessage(null);
    setError(null);
    setStep("contacts");
  }

  /**
   * Отправка заявки. Возвращает ошибки полей, если сервер их вернул, — показывает их у
   * полей сама форма контактов. Общая строка остаётся для того, что к полю не привязано:
   * занятые даты, обрыв связи, неизвестный отказ.
   */
  async function handleSubmit(): Promise<Record<string, string> | undefined> {
    if (!room || !checkIn || !checkOut) return;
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

      const data = await res.json();

      if (!res.ok) {
        const fields = fieldErrors(data);
        if (Object.keys(fields).length > 0) return fields as Record<string, string>;
        setError(
          data.error === "unavailable"
            ? "Эти даты уже заняты — выберите другие."
            : "Не удалось отправить заявку. Проверьте данные и попробуйте ещё раз."
        );
        return;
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
      setError("Не удалось отправить заявку. Проверьте соединение и попробуйте ещё раз.");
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
                        className={`space-y-3 ${
                          showRoomList
                            ? "border-t lg:border-t-0 lg:border-l border-black/10 pt-6 lg:pt-0 lg:pl-8 xl:pl-10"
                            : ""
                        }`}
                      >
                        <GuestCounter />

                        {capacityExceeded && room && (
                          <p className="rounded-lg bg-accent-soft/60 px-3 py-2 text-sm" role="status">
                            «{room.name}» вмещает до {room.capacity} {guestsGenitive(room.capacity)}.{" "}
                            {roomThatFits
                              ? `Для ${guests} ${guestsGenitive(guests)} подойдёт «${roomThatFits.name}».`
                              : "Напишите нам — подберём размещение."}
                          </p>
                        )}

                        <UpsellList />
                        <PriceSummary />

                        <div>
                          <Button
                            emphasis="strong"
                            onClick={handleProceed}
                            className="w-full"
                            disabled={!canProceed}
                          >
                            {proceedLabel}
                          </Button>

                          <div aria-live="polite">
                            {gateMessage && !canProceed && (
                              <p className="mt-2 text-sm text-red-600">{gateMessage}</p>
                            )}
                          </div>

                          <p className="mt-3 flex items-center justify-center gap-1.5 text-xs opacity-60">
                            <LockIcon />
                            {siteConfig.directBooking.assuranceNote}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {step === "contacts" && (
                    <ContactFields
                      onSubmit={handleSubmit}
                      submitting={submitting}
                      error={error}
                      wide={wide}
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
