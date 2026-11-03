"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { BookingClosed } from "@/components/booking-flow/BookingClosed";
import { formatDateLong, guestsGenitiveLabel, nightsLabel } from "@/components/booking/formatting";
import { withStay } from "@/components/booking/stayParams";
import { CONTACTS_HEADING_ID, ExtrasStep, contactsIntroFor } from "@/components/booking-flow/ExtrasStep";
import { FlowStepper } from "@/components/booking-flow/FlowStepper";
import { ReviewStep } from "@/components/booking-flow/ReviewStep";
import { AVAILABILITY_NOTICE_ID, PLACEMENT_BANNER_ID, ROOMS_LIST_ID, RoomPickStep } from "@/components/booking-flow/RoomPickStep";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { StayBar, type StayPanelField } from "@/components/booking-flow/StayBar";
import { SuccessView } from "@/components/booking-flow/SuccessView";
import { DesktopSummary, MobileBar, SummarySheet, type FlowAction } from "@/components/booking-flow/SummaryPanel";
import { useGuestCatalogView } from "@/components/rooms-catalog/useGuestCatalogView";
import { fetchStayFree, useStayAvailability } from "@/components/booking-flow/useStayAvailability";
import { bannerText, placementReason } from "@/components/booking-flow/flowTexts";
import { MAX_STAY_NIGHTS, bookingWindow } from "@/lib/availability";
import { fieldErrors, type FieldErrors } from "@/lib/apiErrors";
import {
  addBlock,
  bookingQueryString,
  canAddAny,
  contactsReady,
  countOf,
  draftReducer,
  effectiveStep,
  guestsNeeded,
  initialDraft,
  largestRoomCapacity,
  partyWithoutChildren,
  placementBannerVisible,
  placementReady,
  placementStatus,
  servicesLostWithRoom,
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
import type { BookingFormMode } from "@/lib/bookingFormSettings";
import type { FormCategory } from "@/lib/bookingFormServices";
import type { BookingMode } from "@/lib/bookingMode";
import { CONSENT_ROLES, type ConsentDocuments, type ConsentRole } from "@/lib/documentAcceptance";
import { nightsBetween } from "@/lib/pricing";
import { effectiveCatalogView, type CatalogView } from "@/lib/roomsCatalogView";

interface Props {
  rooms: BookingRoom[];
  /** Услуги формы: предлагаемые, кроме скрытых категорий (`upsellIds` заявки) */
  services: BookingService[];
  /** Режим показа услуг и категории в порядке владельца (настройки формы) */
  serviceMode: BookingFormMode;
  serviceCategories: FormCategory[];
  /** Предел номеров в заявке из настройки владельца; сервер проверяет его сам */
  maxRooms: number;
  initialStay: DraftStay;
  /** `room=<id>` из адреса, уже проверенный: категория есть в продаже */
  highlightRoomId: string | null;
  /** Подборка из каталога — только категории в продаже; в `rooms` они уже стоят первыми */
  shortlist: string[];
  /** `shortlist=` как пришёл (разобранный): возвращается в адрес как есть, чтобы смена дат ничего не теряла */
  shortlistParam: string[];
  /** Названия категорий подборки, снятых с продажи: о них — короткое уведомление */
  withdrawnShortlist: string[];
  /** Вид списка номеров по настройке владельца; выбор гостя в этой вкладке приоритетнее, он общий с каталогом */
  defaultView: CatalogView;
  /** Скрипт `RoomsViewBootstrap`: ставит вид гостя до гидратации */
  viewScript: ReactNode;
  bookingMode: BookingMode;
  /** Документы у галочек; null — не опубликованы, формы нет (BookingClosed) */
  consentDocuments: ConsentDocuments | null;
  /** Страница контактов, если она доступна гостю: доступность раздела знает только сервер */
  contactsHref: string | null;
}

const flow = siteConfig.booking.flow;
const submitTexts = siteConfig.booking.unavailable.submit;
const EMAIL_REQUIRED = siteConfig.booking.guestEmail.required;
const CONTACT_FIELD_OF: Record<keyof DraftContact, string> = { name: "guestName", phone: "contact", email: "contactEmail" };

type Sending = { status: "idle" } | { status: "sending" } | { status: "unknown" };

/** Отель без детей: строки детей в панели нет, поэтому дети из адреса и старого черновика обнуляются, а не висят без способа их убрать */
const allowedParty = siteConfig.booking.guests.childrenAgeNote === null ? partyWithoutChildren : (party: DraftStay["party"]) => party;

/** Состав, пока гость его не указал: виден в строке поиска и меняется там же */
const DEFAULT_PARTY = allowedParty(siteConfig.booking.guests.defaultParty) ?? siteConfig.booking.guests.defaultParty;
const EMPTY_STAY: DraftStay = { checkIn: null, checkOut: null, party: DEFAULT_PARTY };

function sameParty(a: DraftStay["party"], b: DraftStay["party"]): boolean {
  return a === b || (a !== null && b !== null && a.adults === b.adults && a.children === b.children);
}

const subscribeNever = () => () => {};

function initialState(stay: DraftStay) {
  return initialDraft({ ...stay, party: allowedParty(stay.party) ?? DEFAULT_PARTY });
}

/** Ответ приходит с сервера, но форма ему доверяет не больше, чем любому вводу: берутся только ожидаемые поля */
function consentRefusal(data: Record<string, unknown>): { documents: ConsentDocuments; changed: ConsentRole[] } | null {
  const documents = data.documents as Partial<ConsentDocuments> | undefined;
  const changed = Array.isArray(data.changed) ? CONSENT_ROLES.filter((role) => (data.changed as unknown[]).includes(role)) : [];
  const valid = (role: ConsentRole) => {
    const entry = documents?.[role];
    return typeof entry?.editionId === "number" && typeof entry.title === "string" && typeof entry.editionLine === "string" && typeof entry.href === "string" && entry.href.startsWith("/documents/");
  };
  return changed.length > 0 && CONSENT_ROLES.every(valid) ? { documents: documents as ConsentDocuments, changed } : null;
}

/** Отказ устаревшей вкладке: что сменилось и ссылка на новую редакцию. Галочка этого документа снята, остальное на месте */
function DocumentsChangedNotice({ documents, changed }: { documents: ConsentDocuments; changed: ConsentRole[] }) {
  return (
    <>
      {flow.review.documentsChanged({ count: changed.length })}
      {changed.map((role) => (
        <span key={role} className="mt-1.5 block">
          <a href={documents[role].href} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
            {documents[role].title}
            <span className="sr-only"> ({flow.review.newTabHint})</span>
          </a>
          . {documents[role].editionLine}
        </span>
      ))}
    </>
  );
}

/**
 * Страница заявки `/booking`: «Номера и гости» → «Услуги и контакты» → «Проверка» и отдельное «Заявка
 * отправлена». Состояние — один черновик `lib/bookingDraft.ts` (редьюсер), который хранится в
 * sessionStorage этой вкладки; в адресе только даты, гости и подборка. Правила «можно или нельзя»
 * решает черновик, наличие — `GET /api/availability/stay`, цену считает lib/pricing.ts, заявку
 * принимает существующий `POST /api/bookings`. Здесь — связка этого с экраном, фокусом и отправкой.
 */
export function BookingFlow({ rooms, services, serviceMode, serviceCategories, maxRooms, initialStay, highlightRoomId, shortlist, shortlistParam, withdrawnShortlist, defaultView, viewScript, bookingMode, consentDocuments: initialConsentDocuments, contactsHref }: Props) {
  const router = useRouter();
  const [draft, dispatch] = useReducer(draftReducer, initialStay, initialState);
  const [hydrated, setHydrated] = useState(false);
  const [result, setResult] = useState<StoredResult | null>(null);
  const [sending, setSending] = useState<Sending>({ status: "idle" });
  const [submitError, setSubmitError] = useState<ReactNode>(null);
  // Номера редакций уходят с заявкой. Обновляются из отказа сервера: тогда гость подтверждает согласие заново
  const [consentDocuments, setConsentDocuments] = useState(initialConsentDocuments);
  const [notice, setNotice] = useState<ReactNode>(null);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [droppedServices, setDroppedServices] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [stayPanel, setStayPanel] = useState<StayPanelField | null>(null);
  // Гость нажал «Продолжить», когда не всё готово: плашка выделена, пока состояние то же самое
  const [attention, setAttention] = useState<{ nonce: number; status: string } | null>(null);
  const [submitVisible, setSubmitVisible] = useState(false);
  const sendingRef = useRef(false);
  const submitAnchorRef = useRef<HTMLDivElement>(null);
  const afterSheet = useRef<(() => void) | null>(null);

  const { availability, retry } = useStayAvailability(draft.stay.checkIn, draft.stay.checkOut);
  const guestView = useGuestCatalogView();
  // Скрипт вида нужен только в разметке с сервера: при клиентском переходе вид ставит сам хук выше, а <script>, созданный на клиенте, не исполняется
  const serverMarkup = useSyncExternalStore(subscribeNever, () => false, () => true);
  const listView = effectiveCatalogView(guestView.view, defaultView);

  const ctx = useMemo<DraftContext>(
    () => ({
      categories: rooms.map((room) => ({ id: room.id, capacity: room.capacity, units: room.unitsCount })),
      availability,
      maxRooms,
      emailRequired: EMAIL_REQUIRED,
      requestServiceIds: services.filter((service) => service.bookingScope === "request").map((service) => service.id),
    }),
    [rooms, availability, maxRooms, services]
  );

  const view = draft;
  const step = effectiveStep(view, ctx);
  const totals = useMemo(() => draftTotals(view, rooms, services), [view, rooms, services]);
  const nights = draft.stay.checkIn && draft.stay.checkOut ? nightsBetween(draft.stay.checkIn, draft.stay.checkOut) : 0;
  const hasDates = Boolean(draft.stay.checkIn && draft.stay.checkOut);
  const roomName = useCallback((roomId: string) => rooms.find((room) => room.id === roomId)?.name, [rooms]);
  const status = placementStatus(view, ctx);
  const statusKey = JSON.stringify(status);
  const needed = guestsNeeded(draft.stay);
  const largest = largestRoomCapacity(ctx);
  const hasServices = services.length > 0;
  const stepLabels = useMemo(() => ({ ...flow.steps, extras: hasServices ? flow.steps.extras : flow.extras.headingContactsOnly }), [hasServices]);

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
        // Короткие формы состава не знают: выбранный раньше состав остаётся, а не заменяется значением по умолчанию
        const party = allowedParty(initialStay.party ?? saved.stay.party) ?? DEFAULT_PARTY;
        stay = { checkIn: initialStay.checkIn, checkOut: initialStay.checkOut, party };
        if (!sameDates || !sameParty(party, saved.stay.party)) savedStep = "placement";
      } else if (!stay.party) {
        stay = { ...stay, party: DEFAULT_PARTY };
      } else {
        const party = allowedParty(stay.party);
        if (!sameParty(party, stay.party)) savedStep = "placement";
        stay = { ...stay, party };
        if (stay.checkIn && stay.checkOut) window.history.replaceState(window.history.state, "", `/booking?${bookingQueryString(stay, null, shortlistParam)}`);
      }
      dispatch({ type: "restore", state: { ...saved, stay, step: savedStep }, ctx });
    }
    // Дети из адреса у отеля без детей: адрес не должен обещать то, чего нет в заявке
    const urlChildren = new URLSearchParams(window.location.search).get("children");
    if (urlChildren && urlChildren !== "0" && allowedParty(initialStay.party)?.children === 0) {
      const url = new URL(window.location.href);
      url.searchParams.set("children", "0");
      window.history.replaceState(window.history.state, "", url);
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

  // Услуги, которых больше нет в предложении, убираются из заявки с объяснением, а не остаются в сумме. Сменившая признак встаёт на своё место
  const validServiceIds = useMemo(() => services.map((service) => service.id), [services]);
  useEffect(() => {
    if (!hydrated) return;
    const gone = new Set(draft.rooms.flatMap((room) => room.services).filter((id) => !validServiceIds.includes(id)));
    /* eslint-disable react-hooks/set-state-in-effect -- реакция на смену списка услуг с сервера (после восстановления или router.refresh) */
    if (gone.size > 0) setDroppedServices((count) => count + gone.size);
    dispatch({ type: "syncServices", validIds: validServiceIds, ctx });
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [hydrated, draft.rooms, validServiceIds, ctx]);

  // Категорию сняли с продажи, а её номер остался в черновике: карточки нет, убрать самому негде. Убираем с объяснением
  useEffect(() => {
    if (!hydrated || draft.rooms.every((room) => rooms.some((category) => category.id === room.roomId))) return;
    /* eslint-disable react-hooks/set-state-in-effect -- реакция на смену списка категорий с сервера (после восстановления или router.refresh) */
    setNotice((current) => current ?? flow.placement.roomsWithdrawn);
    dispatch({ type: "pruneRooms", ctx });
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [hydrated, draft.rooms, rooms, ctx]);

  // Гость пришёл со страницы номера (`room=`): номер сразу в заявке, если она пуста и номер свободен; иначе только подсветка.
  // Один раз: адрес после этого без `room`, чтобы обновление страницы не вернуло номер, который гость убрал
  const entryRoomHandled = useRef(false);
  const availabilityStatus = availability.status;
  useEffect(() => {
    if (!hydrated || result || !highlightRoomId || entryRoomHandled.current || availabilityStatus === "loading") return;
    entryRoomHandled.current = true;
    if (draft.rooms.length === 0 && addBlock(draft, ctx, highlightRoomId) === null) {
      dispatch({ type: "addRoom", roomId: highlightRoomId, ctx });
    }
    window.history.replaceState(window.history.state, "", `/booking?${bookingQueryString(draft.stay, null, shortlistParam)}`);
    // Одно решение на вход: последующие изменения черновика его не пересматривают
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, result, highlightRoomId, availabilityStatus]);

  // Категория, с которой гость пришёл, прокручена в фокус
  useEffect(() => {
    if (!highlightRoomId || step !== "placement" || !hasDates) return;
    const card = document.getElementById(`booking-room-${highlightRoomId}`);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card?.scrollIntoView({ behavior: calm ? "instant" : "smooth", block: "center" });
    // Только при открытии: смена шагов не должна снова прокручивать к карточке
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightRoomId, hasDates]);

  // Смена шага — фокус на заголовок нового шага: гость с клавиатуры или скринридера не остаётся на исчезнувшей кнопке
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);
  // «Изменить» у контактов на шаге проверки: шаг 2 открывается на контактах
  const toContacts = useRef(false);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    const contacts = toContacts.current ? document.getElementById(CONTACTS_HEADING_ID) : null;
    toContacts.current = false;
    if (contacts) {
      contacts.scrollIntoView({ behavior: "instant", block: "start" });
      contacts.focus({ preventScroll: true });
      return;
    }
    // Страница уже поднята к началу (goTo): фокус её не двигает, иначе шапка шагов уходит под шапку сайта.
    // «Изменить» со шага 2 или 3 открывает панель дат: фокус уже в ней
    if (stayPanel === null) headingRef.current?.focus({ preventScroll: true });
    // Только при смене шага
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // «Отправить ещё одну заявку»: нажатой кнопки больше нет, фокус — на заголовке нового шага
  const showedResult = useRef(false);
  useEffect(() => {
    if (showedResult.current && !result) headingRef.current?.focus({ preventScroll: true });
    showedResult.current = Boolean(result);
  }, [result]);

  // Шаг откатился сам (номер заняли, пока гость был на шаге 2): откат записывается в черновик. Иначе, когда гость исправит номер, страница сама перескочит вперёд без «Продолжить»
  useEffect(() => {
    if (hydrated && availabilityStatus !== "loading" && step !== draft.step) dispatch({ type: "goTo", step, ctx });
  }, [hydrated, availabilityStatus, step, draft.step, ctx]);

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
    dispatch({ type: "setStay", stay, ctx });
    setNotice(null);
    // Адрес следует за параметрами: перезагрузка и «скопировать ссылку» не теряют даты и гостей.
    // Без навигации Next — страница не перезапрашивается и черновик остаётся
    window.history.replaceState(window.history.state, "", `/booking?${bookingQueryString(stay, null, shortlistParam)}`);
  }

  /** «Выбрать» без дат кладёт номер в заявку и сразу открывает панель дат: цены и наличия без них нет */
  function addRoom(roomId: string) {
    dispatch({ type: "addRoom", roomId, ctx });
    if (!hasDates) setStayPanel("dates");
  }

  function removeRoom(roomId: string, key?: string) {
    const index = key ? draft.rooms.findIndex((room) => room.key === key) : draft.rooms.findLastIndex((room) => room.roomId === roomId);
    if (servicesLostWithRoom(draft, ctx, index)) setNotice(flow.placement.removedWithServices);
    dispatch({ type: "removeRoom", roomId, key, ctx });
  }

  /** Нажали «Продолжить», когда не всё готово: ведём туда, где это исправляется */
  function showPlacementProblem() {
    setSheetOpen(false);
    if (status.code === "no_dates" || status.code === "dates_rejected") {
      setStayPanel("dates");
      return;
    }
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior = calm ? "instant" : "smooth";
    setAttention((current) => ({ nonce: (current?.nonce ?? 0) + 1, status: statusKey }));
    // Туда, где это исправляется: один номер, которого больше нет, называет его карточка, сбой проверки — уведомление над списком
    let targetId = ROOMS_LIST_ID;
    if (placementBannerVisible(view, status)) targetId = PLACEMENT_BANNER_ID;
    else if (status.code === "over_free") targetId = `booking-room-${status.roomId}`;
    else if (status.code === "check_failed" || status.code === "checking") targetId = AVAILABILITY_NOTICE_ID;
    document.getElementById(targetId)?.scrollIntoView({ behavior, block: "start" });
  }

  /**
   * Действие из шторки «Ваша заявка» — когда она закроется: пока диалог открыт, страница инертна и фокус на неё не встанет,
   * а само закрытие вернёт его на кнопку панели.
   */
  function whenSheetClosed(run: () => void) {
    if (!sheetOpen) return run();
    afterSheet.current = run;
    setSheetOpen(false);
  }

  /** «Изменить» в «Вашей заявке»: панель дат и гостей на шаге 1 */
  function editStay() {
    if (sending.status === "sending") return;
    setSheetOpen(false);
    if (step !== "placement") goTo("placement");
    setStayPanel("dates");
  }

  function goTo(next: DraftStep) {
    // Заявка уходит с данными на момент нажатия: правка во время отправки молча потерялась бы
    if (sending.status === "sending") return;
    setNotice(null);
    setSubmitError(null);
    setSheetOpen(false);
    setAttention(null);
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
    if (!consentDocuments || !checkIn || !checkOut || !placementReady(view, ctx) || !contactsReady(view.contact, EMAIL_REQUIRED)) return;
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
          body: JSON.stringify({
            ...bookingRequestBody(view),
            acceptedEditions: { booking_terms: consentDocuments.booking_terms.editionId, consent: consentDocuments.consent.editionId },
          }),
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
      // Без дат в адресе: иначе обновление страницы сочло бы это новым поиском и стёрло экран успеха
      window.history.replaceState(window.history.state, "", "/booking");
      setResult(stored);
      setSending({ status: "idle" });
      dispatch({ type: "clear", stay: EMPTY_STAY });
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
    // Номера не прошли разбор (например, владелец снизил предел, пока вкладка открыта): обновить предел с сервера и вернуть к номерам
    if (fields.rooms) {
      router.refresh();
      setNotice(flow.review.roomsRejected);
      dispatch({ type: "goTo", step: "placement", ctx });
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (Object.keys(fields).length > 0) {
      setSubmitError(submitTexts.stayRejected);
      return;
    }

    const roomId = typeof data.roomId === "string" ? data.roomId : "";
    const name = roomName(roomId) ?? "";
    switch (data.error) {
      case "documents_changed": {
        const refused = consentRefusal(data);
        if (!refused) {
          setSubmitError(submitTexts.generic);
          return;
        }
        setConsentDocuments(refused.documents);
        setSubmitError(<DocumentsChangedNotice documents={refused.documents} changed={refused.changed} />);
        return;
      }
      case "documents_unavailable":
        setConsentDocuments(null);
        return;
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
    dispatch({ type: "clear", stay: EMPTY_STAY });
    window.history.replaceState(window.history.state, "", "/booking");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // ── Главное действие шага (боковая сводка и нижняя панель) ─────────────────────

  const attentionActive = attention?.status === statusKey;
  const placementAction: FlowAction = {
    label: flow.placement.continue,
    enabled: status.code === "ready",
    reason: placementReason(status, canAddAny(view, ctx)),
    stressed: attentionActive,
    onClick: () => whenSheetClosed(() => goTo("extras")),
    onBlocked: showPlacementProblem,
  };
  const extrasAction: FlowAction = {
    label: flow.extras.continue,
    enabled: true,
    reason: null,
    // Проверку полей делает форма; она же вызывает goTo
    onClick: () => whenSheetClosed(() => (document.getElementById("booking-extras-form") as HTMLFormElement | null)?.requestSubmit()),
  };
  const reviewAction: FlowAction = {
    label: flow.review.gotoSubmit,
    enabled: true,
    reason: null,
    onClick: () => submitAnchorRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" }),
  };
  const action = step === "placement" ? placementAction : step === "extras" ? extrasAction : reviewAction;

  const banner = step === "placement" && view.rooms.length > 0 ? bannerText(status, view, canAddAny(view, ctx)) : null;
  const summary = {
    stay: view.stay,
    totals,
    problem: banner && banner.tone === "action" ? banner.title : null,
    bookingMode,
    onEdit: editStay,
  };

  const backStep = step === "review" ? "extras" : step === "extras" ? "placement" : null;

  const title = (
    <div className="md:max-w-[680px]">
      {backStep && (
        <button
          type="button"
          onClick={() => goTo(backStep)}
          className="mb-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[15px] font-semibold text-accent-deep underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span aria-hidden>←</span> {stepLabels[backStep]}
        </button>
      )}
      <h1 ref={headingRef} tabIndex={-1} className="text-[32px] font-semibold leading-[1.1] outline-none md:text-[46px]">
        {step === "extras" && !hasServices ? flow.extras.headingContactsOnly : flow[step].heading}
      </h1>
      <p className="mt-2.5 text-base text-foreground/75 md:text-lg">
        {step === "placement" ? flow.placement.intro({ max: ctx.maxRooms }) : step === "extras" && !hasServices ? contactsIntroFor(bookingMode) : flow[step].intro}
      </p>
    </div>
  );

  const notices = (
    <>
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
    </>
  );

  const stepBody =
    step === "placement" ? (
      <RoomPickStep
        rooms={rooms}
        state={view}
        ctx={ctx}
        status={status}
        nights={nights}
        highlightRoomId={highlightRoomId}
        shortlist={shortlist}
        withdrawnShortlist={withdrawnShortlist}
        view={listView}
        onViewChange={guestView.choose}
        attention={attentionActive}
        attentionNonce={attention?.nonce ?? 0}
        continueLabel={flow.placement.continue}
        onContinue={() => goTo("extras")}
        onAdd={addRoom}
        onAddRooms={(roomIds) => dispatch({ type: "addRooms", roomIds, ctx })}
        onRemove={removeRoom}
        onChangeGuests={(key, kind, delta) => dispatch({ type: "changeGuests", key, kind, delta, ctx })}
        onChangeDates={() => setStayPanel("dates")}
        onRetry={retry}
        contactsHref={contactsHref}
      />
    ) : step === "extras" ? (
      <ExtrasStep
        rooms={totals.rooms}
        services={services}
        categories={serviceCategories}
        serviceMode={serviceMode}
        bookingMode={bookingMode}
        nights={totals.nights}
        contact={draft.contact}
        emailRequired={EMAIL_REQUIRED}
        serverErrors={serverErrors}
        onToggleService={(key, serviceId) => dispatch({ type: "toggleService", key, serviceId, ctx })}
        onAddServiceToAll={(serviceId) => dispatch({ type: "addServiceToAllRooms", serviceId, ctx })}
        onContact={patchContact}
        onContinue={() => goTo("review")}
        onBack={() => goTo("placement")}
      />
    ) : consentDocuments && (
      <ReviewStep
        stay={view.stay}
        totals={totals}
        contact={view.contact}
        hasServices={hasServices}
        bookingMode={bookingMode}
        documents={consentDocuments}
        submitting={sending.status === "sending"}
        error={submitError}
        unknown={sending.status === "unknown"}
        anchorRef={submitAnchorRef}
        onChange={goTo}
        onChangeContacts={() => {
          toContacts.current = true;
          goTo("extras");
        }}
        onSubmit={handleSubmit}
        onBack={() => goTo("extras")}
      />
    );

  return (
    <div className="px-4 pb-16 pt-6 md:px-12 md:pb-24 md:pt-10">
      <div className="mx-auto max-w-[var(--container-width)]">
        {/* Крошки — только на компьютере */}
        <div className="hidden min-[1080px]:block">
          <Breadcrumbs items={[{ label: "Главная", href: withStay("/", draft.stay) }, { label: flow.eyebrow }]} />
        </div>

        {result ? (
          <div className="booking-step-fade mt-6">
            <SuccessView result={result} onAnother={startAnother} />
          </div>
        ) : !consentDocuments ? (
          <BookingClosed />
        ) : (
          <>
            <div className="min-[1080px]:mt-5">
              <FlowStepper step={step} labels={stepLabels} onGo={goTo} />
            </div>

            {/* Смена шага: контент плавно проявляется; страница уже поднята к началу (goTo) */}
            <div key={step} className="booking-step-fade mt-6 md:mt-8">
              {title}
              {notices}
              {step === "placement" && (
                <div className="mt-6">
                  <StayBar
                    stay={draft.stay}
                    panel={stayPanel}
                    onPanelChange={setStayPanel}
                    onApply={applyStay}
                    manyRooms={needed !== null && largest > 0 && needed > largest}
                  />
                </div>
              )}
              <div className={`min-[1080px]:grid min-[1080px]:grid-cols-[minmax(0,1fr)_360px] min-[1080px]:items-start min-[1080px]:gap-8 mt-8`}>
                <div className="min-w-0">{stepBody}</div>
                <DesktopSummary {...summary} action={step === "review" ? null : action} />
              </div>
            </div>
          </>
        )}
        {serverMarkup && viewScript}
      </div>

      {!result && consentDocuments && !(step === "review" && submitVisible) && (
        <MobileBar stay={view.stay} totals={totals} action={action} reasonInBanner={step === "placement" && placementBannerVisible(view, status)} onOpenDetails={() => setSheetOpen(true)} />
      )}
      {!result && consentDocuments && <SummarySheet
          {...summary}
          open={sheetOpen}
          action={step === "review" ? null : action}
          onClose={() => setSheetOpen(false)}
          onClosed={() => {
            const run = afterSheet.current;
            afterSheet.current = null;
            run?.();
          }}
        />}
    </div>
  );
}
