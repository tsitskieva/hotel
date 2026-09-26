"use client";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "next/navigation";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useRoomAvailability, type AvailabilityState } from "@/components/booking/useRoomAvailability";
import { useNearestStays, type NearestState } from "@/components/booking/useNearestStays";
import { maxRoomCapacity, roomsOnSale } from "@/components/booking/roomReasons";
import { formatDateRange } from "@/components/booking/formatting";
import { siteConfig } from "@/config/site.config";
import { nightsBetween } from "@/lib/pricing";
import type { BookingMode } from "@/lib/bookingMode";

export type BookingStep = "search" | "rooms" | "contacts" | "success";

/**
 * Какая из полос дат должна получить фокус. На главной их две — в hero и в секции;
 * "rooms" — поисковая панель каталога, отдельная от полосы внутри BookingWidget,
 * который на той же странице живёт в выезжающей панели бронирования.
 */
export type DateFocusTarget = "hero" | "section" | "rooms";

/** Что открыть в полосе: календарь или выбор гостей («Изменить гостей» ведёт к гостям) */
export type SearchFocusField = "dates" | "guests";

export interface BookingResult {
  id: number;
  /**
   * Только эти два статуса приходят от POST /api/bookings: `confirmed` — режим instant,
   * `pending` — обычная заявка (BOOKING_MODE по умолчанию). Решает, как экран успеха
   * подписывает номер заявки в заголовке (ConfirmationMessage.tsx).
   */
  status: "pending" | "confirmed";
  message: string;
  total: number;
  /** Токен страницы заявки: ссылку на неё гость сохраняет себе (раздел 9) */
  requestToken: string;
  /**
   * Адрес, на который ушло письмо со ссылкой, — или null, если письма не будет: гость не
   * оставил почту либо отправка не удалась. Решает сервер: он один знает, ушло ли письмо.
   */
  emailSentTo: string | null;
}

interface BookingContextValue {
  checkIn: string | null;
  checkOut: string | null;
  setDates: (checkIn: string | null, checkOut: string | null) => void;
  nights: number;

  adults: number;
  children: number;
  setAdults: (value: number) => void;
  setChildren: (value: number) => void;
  guests: number;

  selectedRoomId: string | null;
  setSelectedRoomId: (roomId: string) => void;
  /** Страница номера: номер зафиксирован, список вариантов не показываем */
  lockRoom: boolean;

  upsellIds: string[];
  toggleUpsell: (serviceId: string) => void;

  guestName: string;
  setGuestName: (value: string) => void;
  contact: string;
  setContact: (value: string) => void;
  contactEmail: string;
  setContactEmail: (value: string) => void;
  consent: boolean;
  setConsent: (value: boolean) => void;

  step: BookingStep;
  setStep: (step: BookingStep) => void;
  result: BookingResult | null;
  setResult: (result: BookingResult | null) => void;
  resetBooking: () => void;

  availability: AvailabilityState;
  retryAvailability: () => void;
  /** Сервер ответил при отправке, что категорию сняли с продажи — дальше она не выбирается */
  markRoomWithdrawn: (roomId: string) => void;

  /** Ближайшие свободные даты той же длины — ищутся, когда что-то занято на выбранные даты */
  nearest: NearestState;
  /**
   * «Выбрать эти даты» из предложенных: меняет даты во всей форме (и заново проверяет все
   * категории — занятость следует за датами) и объявляет смену скринридеру.
   */
  pickDates: (checkIn: string, checkOut: string) => void;
  /** Короткое объявление для скринридера — то, что изменилось на месте без перехода */
  announce: (message: string) => void;
  /** Текущее объявление — его выводит BookingAnnouncer */
  announcement: string;

  /**
   * Почему форма вернулась с шага контактов на выбор номера: сервер отклонил заявку (даты
   * заняли, категорию сняли). Показывается у выбора номера и уходит, как только гость
   * поменял даты или номер.
   */
  submitNotice: string | null;
  setSubmitNotice: (message: string | null) => void;

  /** Счётчик запросов фокуса; полоса дат реагирует на его изменение */
  dateFocus: { target: DateFocusTarget; field: SearchFocusField; nonce: number } | null;
  requestDateFocus: (target: DateFocusTarget, field?: SearchFocusField) => void;
  goToBooking: () => void;

  /**
   * `BOOKING_MODE` — dev/ops-переключатель из .env (lib/bookingMode.ts), не `NEXT_PUBLIC_*`,
   * поэтому клиентский код сам его прочитать не может. Серверная страница вызывает
   * `getBookingMode()` и передаёт значение сюда пропом — единственный способ, которым карточка
   * «Ваша заявка» узнаёт режим ещё до отправки формы (чтобы не обещать звонок администратора
   * там, где режим `instant` подтверждает бронь сразу).
   */
  bookingMode: BookingMode;
}

const BookingContext = createContext<BookingContextValue | null>(null);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseCount(value: string | null, fallback: number, min: number): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min) return fallback;
  return parsed;
}

/**
 * Подстановка данных из ссылки вида
 * /?checkIn=2026-08-08&checkOut=2026-08-27&adults=3&children=0&room=suite#booking
 *
 * Живёт в отдельном компоненте под своим Suspense: useSearchParams переводит
 * поддерево в клиентский рендер, и если повесить его на весь провайдер, статикой
 * перестанет рендериться вся главная страница.
 */
function BookingUrlSync() {
  const searchParams = useSearchParams();
  const { rooms } = useCatalog();
  const { setDates, setAdults, setChildren, setSelectedRoomId, setStep, lockRoom } = useBooking();
  const applied = useRef(false);

  useEffect(() => {
    if (applied.current) return;
    applied.current = true;

    const checkIn = searchParams.get("checkIn");
    const checkOut = searchParams.get("checkOut");
    const room = searchParams.get("room");

    // На странице номера номер зафиксирован путём (roomId), а не query — ?room= в URL
    // не должен тихо переопределять lockRoom.
    if (!lockRoom && room && rooms.some((r) => r.id === room)) {
      setSelectedRoomId(room);
    }

    // guests — формат прежних ссылок из hero-панели, до разделения на взрослых и детей
    const legacyGuests = searchParams.get("guests");
    const adults = parseCount(searchParams.get("adults"), parseCount(legacyGuests, 1, 1), 1);
    const children = parseCount(searchParams.get("children"), 0, 0);
    setAdults(adults);
    setChildren(children);

    const datesValid =
      checkIn !== null &&
      checkOut !== null &&
      ISO_DATE.test(checkIn) &&
      ISO_DATE.test(checkOut) &&
      checkIn < checkOut;

    if (datesValid) {
      setDates(checkIn, checkOut);
      setStep("rooms");
    }
  }, [searchParams, setDates, setAdults, setChildren, setSelectedRoomId, setStep, lockRoom, rooms]);

  return null;
}

export function BookingProvider({
  children,
  initialRoomId = null,
  initialStep = "search",
  lockRoom = false,
  bookingMode = "pending",
}: {
  children: ReactNode;
  initialRoomId?: string | null;
  initialStep?: BookingStep;
  lockRoom?: boolean;
  bookingMode?: BookingMode;
}) {
  const [checkIn, setCheckIn] = useState<string | null>(null);
  const [checkOut, setCheckOut] = useState<string | null>(null);
  const [adults, setAdults] = useState(1);
  const [childrenCount, setChildrenCount] = useState(0);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(initialRoomId);
  const [upsellIds, setUpsellIds] = useState<string[]>([]);
  const [guestName, setGuestName] = useState("");
  const [contact, setContact] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [step, setStep] = useState<BookingStep>(initialStep);
  const [result, setResult] = useState<BookingResult | null>(null);
  const [dateFocus, setDateFocus] = useState<{
    target: DateFocusTarget;
    field: SearchFocusField;
    nonce: number;
  } | null>(null);
  const [withdrawnRoomIds, setWithdrawnRoomIds] = useState<string[]>([]);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);

  const [announcement, setAnnouncement] = useState("");

  const { rooms } = useCatalog();
  const { availability, retryAvailability } = useRoomAvailability(checkIn, checkOut, withdrawnRoomIds);

  // Другие даты имеют смысл, когда что-то занято по датам; группе больше вместимости любого
  // номера они не помогут — у неё свой блок
  const onSaleCapacity = maxRoomCapacity(roomsOnSale(rooms, availability));
  const nearest = useNearestStays({
    checkIn,
    checkOut,
    guests: adults + childrenCount,
    needed:
      availability.status === "ready" &&
      availability.unavailableRoomIds.length > 0 &&
      adults + childrenCount <= onSaleCapacity,
    busyKey: availability.unavailableRoomIds.join(","),
  });

  const setDates = useCallback((nextCheckIn: string | null, nextCheckOut: string | null) => {
    setCheckIn(nextCheckIn);
    setCheckOut(nextCheckOut);
    setSubmitNotice(null);
  }, []);

  const selectRoom = useCallback((roomId: string) => {
    setSelectedRoomId(roomId);
    setSubmitNotice(null);
  }, []);

  const announce = useCallback((message: string) => {
    // Тот же текст подряд скринридер не зачитал бы — сначала очищаем область
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(message));
  }, []);

  const pickDates = useCallback(
    (nextCheckIn: string, nextCheckOut: string) => {
      setDates(nextCheckIn, nextCheckOut);
      announce(
        siteConfig.booking.unavailable.nearest.datesChanged({
          datesLabel: formatDateRange(nextCheckIn, nextCheckOut),
        })
      );
    },
    [setDates, announce]
  );

  const markRoomWithdrawn = useCallback((roomId: string) => {
    setWithdrawnRoomIds((current) => (current.includes(roomId) ? current : [...current, roomId]));
  }, []);

  const toggleUpsell = useCallback((serviceId: string) => {
    setUpsellIds((current) =>
      current.includes(serviceId)
        ? current.filter((id) => id !== serviceId)
        : [...current, serviceId]
    );
  }, []);

  const requestDateFocus = useCallback((target: DateFocusTarget, field: SearchFocusField = "dates") => {
    setDateFocus((current) => ({ target, field, nonce: (current?.nonce ?? 0) + 1 }));
  }, []);

  const goToBooking = useCallback(() => {
    // Двойной rAF — не украшение: в этой сборке Next.js history.pushState/replaceState
    // «интегрируется» с роутером (см. node_modules/next/dist/docs/.../single-page-applications.md)
    // и сам сбрасывает скролл к началу страницы, перебивая обычный scrollIntoView, вызванный
    // в тот же тик. Планируем прокрутку на кадр после этого сброса, чтобы она побеждала последней.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        // Целимся в саму форму, а не в начало секции: гость с уже выбранными датами
        // иначе попадает на заголовок блока, а не на то, ради чего пришёл.
        const target = document.getElementById("booking-form") ?? document.getElementById("booking");
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }, []);

  const resetBooking = useCallback(() => {
    setResult(null);
    setDates(null, null);
    setAdults(1);
    setChildrenCount(0);
    setUpsellIds([]);
    setGuestName("");
    setContact("");
    setContactEmail("");
    setConsent(false);
    setSubmitNotice(null);
    setStep(initialStep);
  }, [initialStep, setDates]);

  const guests = adults + childrenCount;
  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;

  const value = useMemo<BookingContextValue>(
    () => ({
      checkIn,
      checkOut,
      setDates,
      nights,
      adults,
      children: childrenCount,
      setAdults,
      setChildren: setChildrenCount,
      guests,
      selectedRoomId,
      setSelectedRoomId: selectRoom,
      lockRoom,
      upsellIds,
      toggleUpsell,
      guestName,
      setGuestName,
      contact,
      setContact,
      contactEmail,
      setContactEmail,
      consent,
      setConsent,
      step,
      setStep,
      result,
      setResult,
      resetBooking,
      availability,
      retryAvailability,
      markRoomWithdrawn,
      nearest,
      pickDates,
      announce,
      announcement,
      submitNotice,
      setSubmitNotice,
      dateFocus,
      requestDateFocus,
      goToBooking,
      bookingMode,
    }),
    [
      checkIn,
      checkOut,
      setDates,
      nights,
      adults,
      childrenCount,
      guests,
      selectedRoomId,
      selectRoom,
      lockRoom,
      upsellIds,
      toggleUpsell,
      guestName,
      contact,
      contactEmail,
      consent,
      step,
      result,
      resetBooking,
      availability,
      retryAvailability,
      markRoomWithdrawn,
      nearest,
      pickDates,
      announce,
      announcement,
      submitNotice,
      dateFocus,
      requestDateFocus,
      goToBooking,
      bookingMode,
    ]
  );

  return (
    <BookingContext.Provider value={value}>
      <Suspense fallback={null}>
        <BookingUrlSync />
      </Suspense>
      {children}
      <BookingAnnouncer />
    </BookingContext.Provider>
  );
}

/**
 * Область объявлений для скринридера: что изменилось на месте без перехода — даты выбраны из
 * предложенных, категория сменена. Одна стоит в провайдере; вторая — внутри выдвижной панели:
 * панель модальная (aria-modal), и объявление за её пределами скринридер может не зачитать.
 */
export function BookingAnnouncer() {
  const { announcement } = useBooking();
  return (
    <p className="sr-only" role="status">
      {announcement}
    </p>
  );
}

export function useBooking() {
  const ctx = useContext(BookingContext);
  if (!ctx) {
    throw new Error("useBooking должен использоваться внутри BookingProvider");
  }
  return ctx;
}
