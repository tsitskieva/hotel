"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { formatDateLong, guestsGenitiveLabel, nightsLabel } from "@/components/booking/formatting";
import { withStay } from "@/components/booking/stayParams";
import { DistributionSection } from "@/components/booking-flow/DistributionSection";
import { ExtrasStep } from "@/components/booking-flow/ExtrasStep";
import { FlowStepper } from "@/components/booking-flow/FlowStepper";
import { ReviewStep } from "@/components/booking-flow/ReviewStep";
import { RoomPickStep } from "@/components/booking-flow/RoomPickStep";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { StayBar } from "@/components/booking-flow/StayBar";
import { SuccessView } from "@/components/booking-flow/SuccessView";
import { DesktopSummary, MobileBar, SelectionBar, SummarySheet, type FlowAction } from "@/components/booking-flow/SummaryPanel";
import { fetchStayFree, useStayAvailability } from "@/components/booking-flow/useStayAvailability";
import { placementBlock } from "@/components/booking-flow/flowTexts";
import { MAX_STAY_NIGHTS, bookingWindow } from "@/lib/availability";
import { fieldErrors, type FieldErrors } from "@/lib/apiErrors";
import {
  bookingQueryString,
  contactsReady,
  countOf,
  draftReducer,
  effectiveStep,
  initialDraft,
  placementReady,
  type DraftContact,
  type DraftContext,
  type DraftStay,
  type DraftStep,
} from "@/lib/bookingDraft";
import {
  DRAFT_STORAGE_KEY,
  RESULT_STORAGE_KEY,
  clearSession,
  parseStoredDraft,
  parseStoredResult,
  readSession,
  serializeDraft,
  writeSession,
  type StoredResult,
} from "@/lib/bookingDraftStorage";
import { bookingRequestBody, draftTotals, type BookingService } from "@/lib/bookingFlowTotals";
import { nightsBetween } from "@/lib/pricing";

interface Props {
  rooms: BookingRoom[];
  /** Активные услуги, которые можно добавить к номеру (существующие, `upsellIds`) */
  services: BookingService[];
  initialStay: DraftStay;
  /** `room=<id>` из адреса, уже проверенный: категория есть в продаже */
  highlightRoomId: string | null;
  /** Подборка из каталога — только категории в продаже; в `rooms` они уже стоят первыми */
  shortlist: string[];
  /** `shortlist=` как пришёл (разобранный): возвращается в адрес как есть, чтобы смена дат ничего не теряла */
  shortlistParam: string[];
  /** Названия категорий подборки, снятых с продажи: о них — короткое уведомление */
  withdrawnShortlist: string[];
}

const flow = siteConfig.booking.flow;
const submitTexts = siteConfig.booking.unavailable.submit;
const EMAIL_REQUIRED = siteConfig.booking.guestEmail.required;
const CONTACT_FIELD_OF: Record<keyof DraftContact, string> = { name: "guestName", phone: "contact", email: "contactEmail" };

type Sending = { status: "idle" } | { status: "sending" } | { status: "unknown" };

function sameParty(a: DraftStay["party"], b: DraftStay["party"]): boolean {
  return a === b || (a !== null && b !== null && a.adults === b.adults && a.children === b.children);
}

/**
 * Страница заявки `/booking`: «Размещение» → «Дополнительно» → «Проверка» и отдельное «Заявка
 * отправлена». Состояние — один черновик `lib/bookingDraft.ts` (редьюсер), который хранится в
 * sessionStorage этой вкладки; в адресе только даты, гости и подборка. Правила «можно или нельзя»
 * решает черновик, наличие — `GET /api/availability/stay`, цену считает lib/pricing.ts, заявку
 * принимает существующий `POST /api/bookings`. Здесь — связка этого с экраном, фокусом и отправкой.
 */
export function BookingFlow({ rooms, services, initialStay, highlightRoomId, shortlist, shortlistParam, withdrawnShortlist }: Props) {
  const router = useRouter();
  const [draft, dispatch] = useReducer(draftReducer, initialStay, initialDraft);
  const [hydrated, setHydrated] = useState(false);
  const [result, setResult] = useState<StoredResult | null>(null);
  const [sending, setSending] = useState<Sending>({ status: "idle" });
  const [submitError, setSubmitError] = useState<ReactNode>(null);
  const [notice, setNotice] = useState<ReactNode>(null);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [droppedServices, setDroppedServices] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [submitVisible, setSubmitVisible] = useState(false);
  const sendingRef = useRef(false);
  const submitAnchorRef = useRef<HTMLDivElement>(null);

  const { availability, retry } = useStayAvailability(draft.stay.checkIn, draft.stay.checkOut);

  const ctx = useMemo<DraftContext>(
    () => ({
      categories: rooms.map((room) => ({ id: room.id, capacity: room.capacity, units: room.unitsCount })),
      availability,
      maxRooms: siteConfig.booking.maxRoomsPerRequest,
      emailRequired: EMAIL_REQUIRED,
    }),
    [rooms, availability]
  );

  // Гостей по номерам, включая единственный, распределяет гость сам: автозаполнения нет
  const view = draft;
  const step = effectiveStep(view, ctx);
  const totals = useMemo(() => draftTotals(view, rooms, services), [view, rooms, services]);
  const nights = draft.stay.checkIn && draft.stay.checkOut ? nightsBetween(draft.stay.checkIn, draft.stay.checkOut) : 0;
  const hasDates = Boolean(draft.stay.checkIn && draft.stay.checkOut);
  const roomName = useCallback((roomId: string) => rooms.find((room) => room.id === roomId)?.name, [rooms]);

  // ── Восстановление после загрузки страницы ────────────────────────────────────
  // Читать sessionStorage можно только после монтирования: сервер его не видит, и иначе разметка разошлась бы.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- восстановление из хранилища браузера: источника на сервере нет */
    const urlHasDates = Boolean(initialStay.checkIn && initialStay.checkOut);
    const stored = parseStoredResult(readSession(RESULT_STORAGE_KEY));
    if (stored && !urlHasDates) {
      // Обновили страницу после отправки: показываем итог, заявка повторно не уходит
      setResult(stored);
      setHydrated(true);
      return;
    }
    // Новый поиск с датами в адресе после отправленной заявки — начинаем заново
    if (stored) {
      clearSession(RESULT_STORAGE_KEY);
      clearSession(DRAFT_STORAGE_KEY);
    }
    const saved = parseStoredDraft(readSession(DRAFT_STORAGE_KEY));
    if (saved) {
      let { stay, step: savedStep } = saved;
      if (urlHasDates) {
        // Адрес с датами — явный поиск: он главнее сохранённых; другой поиск начинает с первого шага
        const sameDates = saved.stay.checkIn === initialStay.checkIn && saved.stay.checkOut === initialStay.checkOut;
        const party = initialStay.party ?? (sameDates ? saved.stay.party : null);
        stay = { checkIn: initialStay.checkIn, checkOut: initialStay.checkOut, party };
        if (!sameDates || !sameParty(party, saved.stay.party)) savedStep = "placement";
      } else if (stay.checkIn && stay.checkOut) {
        window.history.replaceState(window.history.state, "", `/booking?${bookingQueryString(stay, null, shortlistParam)}`);
      }
      dispatch({ type: "restore", state: { ...saved, stay, step: savedStep } });
    }
    setHydrated(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // Один раз при открытии страницы
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Черновик — в хранилище при каждом изменении (в том числе перед уходом на страницу номера)
  useEffect(() => {
    if (!hydrated || result) return;
    writeSession(DRAFT_STORAGE_KEY, serializeDraft(draft));
  }, [draft, hydrated, result]);

  // Услуги, которых больше нет в предложении, убираются из заявки с объяснением, а не остаются в сумме
  const validServiceIds = useMemo(() => services.map((service) => service.id), [services]);
  useEffect(() => {
    if (!hydrated) return;
    const gone = new Set(draft.rooms.flatMap((room) => room.services).filter((id) => !validServiceIds.includes(id)));
    if (gone.size === 0) return;
    /* eslint-disable react-hooks/set-state-in-effect -- реакция на смену списка услуг с сервера (после восстановления или router.refresh) */
    setDroppedServices((count) => count + gone.size);
    dispatch({ type: "pruneServices", validIds: validServiceIds });
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [hydrated, draft.rooms, validServiceIds]);

  // Гость пришёл со страницы номера: категория подсвечена и прокручена в фокус, счётчик остаётся 0
  useEffect(() => {
    if (!highlightRoomId || step !== "placement" || !hasDates) return;
    const card = document.getElementById(`booking-room-${highlightRoomId}`);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
    // Только при открытии: смена шагов не должна снова прокручивать к карточке
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightRoomId, hasDates]);

  // Смена шага — фокус на заголовок нового шага: гость с клавиатуры или скринридера не остаётся на исчезнувшей кнопке
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    headingRef.current?.focus();
  }, [step]);

  // На финальном шаге согласия и отправка — в потоке; пока этот блок виден, нижняя панель не нужна
  useEffect(() => {
    const anchor = submitAnchorRef.current;
    if (step !== "review" || !anchor) {
      setSubmitVisible(false);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setSubmitVisible(entry.isIntersecting), { threshold: 0.15 });
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [step, result]);

  function applyStay(stay: DraftStay) {
    dispatch({ type: "setStay", stay });
    setNotice(null);
    // Адрес следует за параметрами: перезагрузка и «скопировать ссылку» не теряют даты и гостей.
    // Без навигации Next — страница не перезапрашивается и черновик остаётся
    window.history.replaceState(window.history.state, "", `/booking?${bookingQueryString(stay, highlightRoomId, shortlistParam)}`);
  }

  function goTo(next: DraftStep) {
    setNotice(null);
    setSubmitError(null);
    setSheetOpen(false);
    dispatch({ type: "goTo", step: next, ctx });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function patchContact(patch: Partial<DraftContact>) {
    dispatch({ type: "setContact", contact: patch });
    setServerErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch) as (keyof DraftContact)[]) delete next[CONTACT_FIELD_OF[key]];
      return next;
    });
  }

  // ── Отправка ──────────────────────────────────────────────────────────────────

  async function handleSubmit() {
    if (sendingRef.current) return;
    const { checkIn, checkOut } = view.stay;
    if (!checkIn || !checkOut || !placementReady(view, ctx) || !contactsReady(view.contact, EMAIL_REQUIRED)) return;
    sendingRef.current = true;
    setSending({ status: "sending" });
    setSubmitError(null);

    try {
      // 1. Наличие заново: это проверка, а не удержание. Заняли за время заполнения — назад к размещению
      const fresh = await fetchStayFree(checkIn, checkOut);
      if (fresh.status !== "ready") {
        // Наличие не проверено: заявка не отправлялась, повтор безопасен
        setSubmitError(flow.availability.failed);
        setSending({ status: "idle" });
        return;
      }
      const short = rooms.some((room) => countOf(view.rooms, room.id) > (fresh.free[room.id] ?? 0));
      if (short) {
        retry();
        setNotice(flow.review.roomsGone);
        setSending({ status: "idle" });
        dispatch({ type: "goTo", step: "placement", ctx });
        window.scrollTo({ top: 0, behavior: "instant" });
        return;
      }

      // 2. Заявка — существующий POST /api/bookings
      let response: Response;
      try {
        response = await fetch("/api/bookings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bookingRequestBody(view)),
        });
      } catch {
        // Обрыв связи: неизвестно, дошёл ли запрос. Автоповтора нет — идемпотентности на сервере нет
        setSending({ status: "unknown" });
        return;
      }

      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!data || response.status >= 500) {
        setSending({ status: "unknown" });
        return;
      }

      if (!response.ok) {
        setSending({ status: "idle" });
        handleRejected(data);
        return;
      }

      const stored: StoredResult = {
        v: 1,
        id: Number(data.id),
        status: String(data.status ?? ""),
        total: Number(data.total),
        message: typeof data.message === "string" ? data.message : "",
        requestToken: typeof data.requestToken === "string" ? data.requestToken : null,
        emailSentTo: typeof data.emailSentTo === "string" ? data.emailSentTo : null,
        checkIn,
        checkOut,
        roomsCount: view.rooms.length,
        guestsCount: view.rooms.reduce((sum, room) => sum + room.adults + room.children, 0),
      };
      if (!parseStoredResult(stored)) {
        // Ответ без номера заявки показывать нечем: результат неопределён, повтор — только решением гостя
        setSending({ status: "unknown" });
        return;
      }
      writeSession(RESULT_STORAGE_KEY, stored);
      clearSession(DRAFT_STORAGE_KEY);
      setResult(stored);
      setSending({ status: "idle" });
      dispatch({ type: "clear", stay: { checkIn: null, checkOut: null, party: null } });
      window.scrollTo({ top: 0, behavior: "instant" });
    } finally {
      sendingRef.current = false;
    }
  }

  /** Отказ сервера: понятный текст, черновик цел, гость возвращается туда, где можно исправить */
  function handleRejected(data: Record<string, unknown>) {
    const fields = fieldErrors(data);
    const contactFields = Object.fromEntries(Object.entries(fields).filter(([name]) => ["guestName", "contact", "contactEmail"].includes(name)));
    if (Object.keys(contactFields).length > 0) {
      setServerErrors(contactFields);
      goTo("extras");
      return;
    }
    if (Object.keys(fields).length > 0) {
      setSubmitError(submitTexts.stayRejected);
      return;
    }

    const roomId = typeof data.roomId === "string" ? data.roomId : "";
    const name = roomName(roomId) ?? "";
    switch (data.error) {
      case "unavailable":
        retry();
        setNotice(flow.review.roomsGone);
        dispatch({ type: "goTo", step: "placement", ctx });
        window.scrollTo({ top: 0, behavior: "instant" });
        return;
      case "room_inactive":
      case "unknown_room":
        // Список категорий приходит с сервера: обновляем его, лишняя категория станет видна как конфликт
        router.refresh();
        retry();
        setNotice(submitTexts.roomInactive({ roomName: name || "номер" }));
        dispatch({ type: "goTo", step: "placement", ctx });
        window.scrollTo({ top: 0, behavior: "instant" });
        return;
      case "too_many_guests": {
        const capacity = rooms.find((room) => room.id === roomId)?.capacity;
        setSubmitError(capacity ? submitTexts.tooManyGuests({ guestsLabel: guestsGenitiveLabel(capacity) }) : submitTexts.generic);
        return;
      }
      case "past_date":
        setSubmitError(submitTexts.pastDate);
        return;
      case "invalid_dates":
        setSubmitError(submitTexts.invalidDates({ nightsLabel: nightsLabel(MAX_STAY_NIGHTS) }));
        return;
      case "beyond_horizon": {
        const { notAfter } = bookingWindow();
        setSubmitError(submitTexts.beyondHorizon({ lastDateLabel: `${formatDateLong(notAfter)} ${notAfter.slice(0, 4)}` }));
        return;
      }
      case "service_inactive":
      case "unknown_service":
        // Список услуг приходит с сервера: после обновления лишние услуги уйдут из заявки с пояснением
        router.refresh();
        setSubmitError(flow.review.servicesGone);
        return;
      default:
        setSubmitError(submitTexts.generic);
    }
  }

  function startAnother() {
    clearSession(RESULT_STORAGE_KEY);
    clearSession(DRAFT_STORAGE_KEY);
    setResult(null);
    setSending({ status: "idle" });
    setSubmitError(null);
    setNotice(null);
    setDroppedServices(0);
    dispatch({ type: "clear", stay: { checkIn: null, checkOut: null, party: null } });
    window.history.replaceState(window.history.state, "", "/booking");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // ── Главное действие шага (боковая сводка и нижняя панель) ─────────────────────

  const placementBlocked = placementBlock(view, ctx);
  const placementAction: FlowAction = {
    label: flow.placement.continue,
    enabled: !placementBlocked,
    reason: placementBlocked?.text ?? null,
    conflict: placementBlocked?.conflict ?? false,
    onClick: () => goTo("extras"),
  };
  const extrasAction: FlowAction = {
    label: flow.extras.continue,
    enabled: true,
    reason: null,
    // Проверку полей делает форма; она же вызывает goTo
    onClick: () => (document.getElementById("booking-extras-form") as HTMLFormElement | null)?.requestSubmit(),
  };
  const reviewAction: FlowAction = {
    label: flow.review.gotoSubmit,
    enabled: true,
    reason: null,
    onClick: () => submitAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }),
  };
  const action = step === "placement" ? placementAction : step === "extras" ? extrasAction : reviewAction;

  const content = result ? (
    <SuccessView result={result} onAnother={startAnother} />
  ) : (
    <>
      <div className="md:max-w-[640px]">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="scroll-mt-[calc(var(--header-height)+16px)] text-3xl font-semibold leading-tight outline-none md:text-4xl"
        >
          {flow[step].heading}
        </h1>
        <p className="mt-3 text-base text-foreground/70 md:text-lg">{flow[step].intro}</p>
      </div>

      {notice && (
        <p role="alert" className="mt-6 rounded-2xl border border-accent/30 bg-accent-soft/50 px-5 py-4 text-sm font-medium">
          {notice}
        </p>
      )}
      {droppedServices > 0 && step !== "placement" && (
        <p role="status" className="mt-6 rounded-2xl border border-accent/30 bg-accent-soft/50 px-5 py-4 text-sm font-medium">
          {flow.extras.servicesDropped({ count: droppedServices })}
        </p>
      )}

      {step === "placement" && (
        <>
          <div className="mt-6">
            {/* Пришли без дат — панель дат открыта сразу */}
            <StayBar key={hasDates ? "dates" : "no-dates"} stay={draft.stay} onApply={applyStay} initiallyOpen={!hasDates} />
          </div>
          {hasDates ? (
            <>
              <SelectionBar totals={totals} action={placementAction} />
              <RoomPickStep
                rooms={rooms}
                state={view}
                ctx={ctx}
                nights={nights}
                highlightRoomId={highlightRoomId}
                shortlist={shortlist}
                withdrawnShortlist={withdrawnShortlist}
                onAdd={(roomId) => dispatch({ type: "addRoom", roomId, ctx })}
                onRemove={(roomId) => dispatch({ type: "removeRoom", roomId })}
                onRestore={() => dispatch({ type: "restoreRoom", ctx })}
                onDismissRemoved={() => dispatch({ type: "dismissRemoved" })}
                onRetry={retry}
              />
              <DistributionSection
                rooms={rooms}
                state={view}
                ctx={ctx}
                onChange={(key, kind, delta) => dispatch({ type: "changeGuests", key, kind, delta, ctx })}
                onRemove={(key, roomId) => dispatch({ type: "removeRoom", roomId, key })}
              />
            </>
          ) : (
            <p className="mt-6 text-sm text-foreground/70">{flow.placement.pickDatesHint}</p>
          )}
        </>
      )}

      {step === "extras" && (
        <ExtrasStep
          rooms={totals.rooms}
          services={services}
          nights={totals.nights}
          contact={draft.contact}
          emailRequired={EMAIL_REQUIRED}
          serverErrors={serverErrors}
          onToggleService={(key, serviceId) => dispatch({ type: "toggleService", key, serviceId })}
          onContact={patchContact}
          onContinue={() => goTo("review")}
          onBack={() => goTo("placement")}
        />
      )}

      {step === "review" && (
        <ReviewStep
          stay={view.stay}
          totals={totals}
          contact={view.contact}
          submitting={sending.status === "sending"}
          error={submitError}
          unknown={sending.status === "unknown"}
          anchorRef={submitAnchorRef}
          onChange={goTo}
          onSubmit={handleSubmit}
          onBack={() => goTo("extras")}
        />
      )}
    </>
  );

  return (
    <div className="px-6 pb-16 pt-10 md:px-12 md:pb-24 md:pt-14">
      <div className="mx-auto max-w-[var(--container-width)]">
        <Breadcrumbs items={[{ label: "Главная", href: withStay("/", draft.stay) }, { label: flow.eyebrow }]} />

        {!result && (
          <div className="mt-6">
            <FlowStepper step={step} onGo={goTo} />
          </div>
        )}

        {/* На первом шаге каталог занимает всю ширину, выбор показывает липкая плашка; на шагах 2–3 справа сводка */}
        <div className={`mt-6 ${result || step === "placement" ? "" : "lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-10 xl:gap-14"}`}>
          <div className="min-w-0">{content}</div>
          {!result && step !== "placement" && <DesktopSummary stay={view.stay} totals={totals} action={step === "review" ? null : action} />}
        </div>
      </div>

      {!result && !(step === "review" && submitVisible) && (
        <MobileBar totals={totals} action={action} onOpenDetails={() => setSheetOpen(true)} />
      )}
      {!result && <SummarySheet open={sheetOpen} stay={view.stay} totals={totals} onClose={() => setSheetOpen(false)} />}
    </div>
  );
}
