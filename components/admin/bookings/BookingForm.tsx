"use client";

import { addDays, format, parseISO } from "date-fns";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  formatDateRange,
  formatPrice,
  formatServicePrice,
  guestsWord,
  nightsWord,
  roomsWord,
} from "@/components/booking/formatting";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import {
  apiErrorMessage,
  freeLabel,
  freeOfLabel,
  refusalDetails,
  requestRefusal,
} from "@/components/admin/bookings/bookingFormat";
import { fieldErrors } from "@/lib/apiErrors";
import { ADMIN_CREATE_STATUSES, STATUS_LABELS } from "@/lib/bookingLifecycle";
import { StayDatesField } from "@/components/admin/bookings/StayDatesField";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { EMAIL_PATTERN } from "@/lib/bookingDraft";
import { phoneProblem, toPhoneMask } from "@/lib/phoneMask";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import { splitRequestServices, withRequestServices } from "@/lib/requestServices";
import { requestEditVersion } from "@/lib/requestEditVersion";
import type { BookingRecord } from "@/types";

const fieldClass =
  "w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent disabled:opacity-60";

const secondaryButton =
  "rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50 disabled:hover:bg-transparent";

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
  /** Ошибка именно этого поля — своя или пришедшая с сервера. На экране её нет: красная рамка поля и пояснение для скринридера */
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      <FieldProblem id={`${id}-error`} text={error} />
      {hint && <p className="text-xs opacity-60">{hint}</p>}
    </div>
  );
}

/**
 * Услуги номера. При одном номере — как раньше, списком. При нескольких — свёрнуты под
 * «Услуги этого номера · выбрано N»: иначе список услуг повторяется у каждого номера, и на
 * телефоне форма растягивается на несколько экранов. Выбранные услуги — раскрыто сразу.
 */
function ServicesBlock({
  id,
  multi,
  selected,
  errorId,
  children,
}: {
  /** Куда переводить фокус при отказе по услуге: у свёрнутого блока — заголовок, иначе — группа */
  id: string;
  multi: boolean;
  selected: number;
  /** Отказ по услуге этого номера: блок раскрывается, текст отказа описывает цель фокуса */
  errorId?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(selected > 0);
  // Отказ по услуге — показываем сами услуги (состояние из свойства, а не из эффекта)
  const [openedFor, setOpenedFor] = useState<string | undefined>(undefined);
  if (openedFor !== errorId) {
    setOpenedFor(errorId);
    if (errorId) setOpen(true);
  }
  if (!multi) {
    return (
      <fieldset id={id} tabIndex={-1} aria-describedby={errorId} className="flex flex-col gap-2 min-w-0">
        <legend className="text-sm font-medium mb-2">Дополнительные услуги</legend>
        {children}
      </fieldset>
    );
  }
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="min-w-0">
      <summary
        id={id}
        aria-describedby={errorId}
        className="cursor-pointer text-sm font-medium rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Услуги этого номера{selected > 0 ? ` · выбрано ${selected}` : ""}
      </summary>
      <fieldset className="mt-3 min-w-0">
        <legend className="sr-only">Услуги этого номера</legend>
        {children}
      </fieldset>
    </details>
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

/**
 * Номер в форме (задача 11, этап 3). `rowId` — строка заявки, из которой он пришёл: по ней
 * сервер понимает, какой номер оставили, какой изменили и какой добавили. `childrenUnknown` —
 * строка принята прежним телом, где было только общее число гостей: пока администратор не
 * тронул «Взрослые» и «Дети», форма отправляет «не записано», а не выдуманное «детей нет».
 */
interface RoomDraft {
  key: number;
  rowId?: number;
  roomId: string;
  adults: number;
  children: number;
  childrenUnknown: boolean;
  upsellIds: string[];
}

/** Поле номера, к которому относится ошибка: туда уходит фокус, его описывает текст ошибки */
type RoomErrorField = "room" | "adults" | "services";
interface RoomError {
  message: string;
  field: RoomErrorField;
}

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
      /** Все номера заявки по порядку — booking первый из них (якорь) */
      rooms: BookingRecord[];
      /** Форма пересобрана из свежих данных после отказа «Заявку изменили в другом окне» */
      refreshed?: boolean;
      /**
       * Обновление данных карточки после такого отказа: идёт ли оно, не удалось ли, как начать.
       * Форма пересобирается карточкой, когда свежие данные пришли (BookingCard).
       */
      refresh?: { pending: boolean; failed: boolean; start: () => void };
      onCancel: () => void;
      onSaved: (booking: BookingRecord) => void;
    };

const sameServices = (a: string[], b: string[]) => [...a].sort().join(",") === [...b].sort().join(",");

/**
 * Форма заявки в админке: ручное создание (звонок, гость без записи) и изменение данных.
 * Даты и гость — общие, номера — списком: у каждого своя категория, гости и услуги (задача 11).
 */
export function BookingForm(props: Props) {
  const router = useRouter();
  const { rooms: catalogRooms, services } = useCatalog();
  const { today } = props;
  // Заявка и номера, из которых собрана форма, — снимок при открытии. Карточка принимает свежие
  // данные с сервера, пока форма открыта, но поля, суммы «как было» и отпечаток обязаны
  // относиться к одному и тому же состоянию; свежее — только новой формой
  const [initial] = useState(props.mode === "edit" ? props.booking : null);
  const [initialRows] = useState(props.mode === "edit" ? props.rooms : []);
  const knownGuest = props.mode === "create" ? props.initialGuest : undefined;
  const checkedIn = initial?.status === "checked_in";
  const sourceRow = (rowId: number | undefined) => initialRows.find((row) => row.id === rowId);

  // Ключи номеров: начальные — по порядку, новые — дальше счётчиком (только в обработчиках)
  const nextKey = useRef(Math.max(initialRows.length, 1));
  // Услуга всей заявки живёт в форме отдельно от номеров: убрали первый номер — она не теряется, при отправке
  // ложится в новый первый. Услуга, стоящая в нескольких номерах (старые заявки), остаётся в этих номерах
  const [initialSplit] = useState(() => splitRequestServices(initialRows, (id) => services.find((s) => s.id === id)?.bookingScope));
  const [requestServiceIds, setRequestServiceIds] = useState<string[]>(initialSplit.requestLevel);
  const [drafts, setDrafts] = useState<RoomDraft[]>(() =>
    initialRows.length > 0
      ? initialRows.map((row, index) => ({
          key: index,
          rowId: row.id,
          roomId: row.roomId,
          adults: row.guests - (row.children ?? 0),
          children: row.children ?? 0,
          childrenUnknown: row.children === null,
          upsellIds: initialSplit.perRoom[index],
        }))
      : [
          {
            key: 0,
            roomId: catalogRooms.find((r) => r.isActive)?.id ?? catalogRooms[0]?.id ?? "",
            adults: 1,
            children: 0,
            childrenUnknown: false,
            upsellIds: [],
          },
        ]
  );
  const [checkIn, setCheckIn] = useState(initial?.checkIn ?? today);
  const [checkOut, setCheckOut] = useState(initial?.checkOut ?? nextDay(today));
  const [guestName, setGuestName] = useState(initial?.guestName ?? knownGuest?.guestName ?? "");
  // Сохранённый номер показывается в маске; старая запись с чужим кодом страны остаётся как есть и допустима, пока её не меняли
  const [initialContact] = useState(() => toPhoneMask(initial?.contact ?? knownGuest?.contact ?? ""));
  const [contact, setContact] = useState(initialContact);
  // Ошибка номера, которую вернул сервер, — у поля, показывается сразу
  const [contactError, setContactError] = useState<string | null>(null);
  const validation = useFieldValidation();
  // Карточка гостя почту не хранит: контакты в ней — из последней брони, и адреса там нет.
  // Поэтому при создании брони для известного гостя поле пустое, а не подставленное.
  const [contactEmail, setContactEmail] = useState(initial?.contactEmail ?? "");
  const [status, setStatus] = useState<CreateStatus>("confirmed");
  const [internalNote, setInternalNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Ошибка у конкретного номера — своя проверка или отказ сервера по этому номеру */
  const [roomErrors, setRoomErrors] = useState<Record<number, RoomError>>({});
  /** Отказ по услуге блока «Для всей заявки»: услуга там, а не в номере 1 */
  const [requestServicesError, setRequestServicesError] = useState<string | null>(null);
  // Отпечаток заявки, из которой собраны поля формы, — один раз при открытии
  // (lib/requestEditVersion.ts): сервер откажет, если с тех пор её изменило другое сохранение
  const [expectedVersion] = useState(() => (initial ? requestEditVersion(initial, initialRows) : null));
  /** Заявку изменили в другом окне: эту форму сохранить уже нельзя, только открыть заново */
  const [conflict, setConflict] = useState(false);
  const conflictButtonRef = useRef<HTMLButtonElement>(null);
  const refreshedRef = useRef<HTMLParagraphElement>(null);
  const refreshedForm = props.mode === "edit" && props.refreshed;
  const refreshPending = props.mode === "edit" && Boolean(props.refresh?.pending);
  /** Объявление для скринридера: номер добавлен или убран */
  const [announcement, setAnnouncement] = useState("");
  /** Куда перевести фокус после добавления или удаления номера — когда список отрисован */
  const pendingFocus = useRef<string | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target === "add") addButtonRef.current?.focus();
    else document.getElementById(target)?.focus();
  }, [drafts]);

  useEffect(() => {
    if (conflict) conflictButtonRef.current?.focus();
  }, [conflict]);

  // Форма пересобрана из свежих данных — фокус на пометке об этом, дальше по полям
  useEffect(() => {
    if (refreshedForm) refreshedRef.current?.focus();
  }, [refreshedForm]);

  const datesValid = /^\d{4}-\d{2}-\d{2}$/.test(checkIn) && /^\d{4}-\d{2}-\d{2}$/.test(checkOut) && checkIn < checkOut;
  const nights = datesValid ? nightsBetween(checkIn, checkOut) : 0;
  const datesChanged = !initial || initial.checkIn !== checkIn || initial.checkOut !== checkOut;
  const multi = drafts.length > 1;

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
    // Правка: номера самой заявки с ней не конкурируют (сервер исключает всю заявку)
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
  /** Сколько номеров категории уже взяли другие номера формы */
  const takenByOthers = (id: string, key: number) =>
    drafts.filter((d) => d.key !== key && d.roomId === id).length;

  /** Номера в том виде, как уйдут на сервер: сумму считают и отправляют одно и то же */
  const roomsToSave = withRequestServices(drafts, requestServiceIds);

  /** Номер не менялся — сумма прежняя; иначе — по текущим ценам (то же правило, что на сервере) */
  function unchangedSource(draft: RoomDraft): BookingRecord | undefined {
    const source = sourceRow(draft.rowId);
    if (!source || datesChanged) return undefined;
    return source.roomId === draft.roomId &&
      source.guests === draft.adults + draft.children &&
      sameServices(source.upsellIds, draft.upsellIds)
      ? source
      : undefined;
  }

  function draftTotal(draft: RoomDraft): number | null {
    const room = catalogRooms.find((r) => r.id === draft.roomId);
    if (!room || nights <= 0) return null;
    return calculateTotal({
      pricePerNight: room.pricePerNight,
      nights,
      guests: draft.adults + draft.children,
      services: services.filter((s) => draft.upsellIds.includes(s.id)),
    });
  }

  const priced = roomsToSave.map((draft) => {
    const kept = unchangedSource(draft);
    return { kept, total: kept ? kept.totalPrice : draftTotal(draft) };
  });
  // Номер без прежней суммы будет пересчитан; убранный номер суммы остальных не меняет
  const needsReprice = priced.some((p) => p.kept === undefined);
  const compositionChanged = !initial || drafts.length !== initialRows.length || needsReprice;
  const grandTotal = priced.every((p) => p.total !== null)
    ? priced.reduce((sum, p) => sum + (p.total ?? 0), 0)
    : null;
  const guestsTotal = drafts.reduce((sum, d) => sum + d.adults + d.children, 0);

  // Номеров категории в форме больше, чем свободно на эти даты, — одной строкой на категорию
  const shortages =
    roomsAvailability == null
      ? []
      : [...new Set(drafts.map((d) => d.roomId))].flatMap((roomId) => {
          const need = drafts.filter((d) => d.roomId === roomId).length;
          const free = freeFor(roomId);
          return free !== undefined && need > free ? [{ roomId, need, free }] : [];
        });

  /** «На эти даты свободен 1 из 3» под выбором категории — с учётом других номеров формы */
  function freeHint(draft: RoomDraft): string | undefined {
    const room = catalogRooms.find((r) => r.id === draft.roomId);
    const free = freeFor(draft.roomId);
    if (free === undefined || !room) return undefined;
    const others = takenByOthers(draft.roomId, draft.key);
    const left = free - others;
    if (left <= 0) return "Свободных номеров этой категории на эти даты не осталось";
    return `На эти даты ${freeOfLabel(left, room.unitsCount)}${others ? " с учётом других номеров формы" : ""}`;
  }

  /** Услуги блока «Для всей заявки»; услугу, стоящую в номерах по отдельности, снимают там, где она стоит */
  const requestServiceOptions = services.filter(
    (s) =>
      // Уже стоящая здесь остаётся, даже если признак сменили в другой вкладке, пока форма открыта
      requestServiceIds.includes(s.id) ||
      (s.bookingScope === "request" && (s.isActive || initialSplit.requestLevel.includes(s.id)) && !drafts.some((d) => d.upsellIds.includes(s.id)))
  );

  function toggleRequestService(id: string) {
    setRequestServiceIds((prev) => (prev.includes(id) ? prev.filter((other) => other !== id) : [...prev, id]));
    setError(null);
    setRequestServicesError(null);
    setRoomErrors({});
  }

  function updateDraft(key: number, patch: Partial<RoomDraft>) {
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
    // Прежний отказ сервера относился к прежнему составу
    setError(null);
    setRoomErrors((prev) => {
      const index = drafts.findIndex((d) => d.key === key);
      if (!(index in prev)) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });
  }

  function addRoom() {
    const key = nextKey.current++;
    // Новый номер — в первой категории в продаже, где на эти даты ещё есть свободный
    const active = catalogRooms.filter((r) => r.isActive);
    const withFree = active.find((r) => {
      const free = freeFor(r.id);
      return free === undefined || free - drafts.filter((d) => d.roomId === r.id).length > 0;
    });
    const roomId = (withFree ?? active[0] ?? catalogRooms[0])?.id ?? "";
    setDrafts((prev) => [...prev, { key, roomId, adults: 1, children: 0, childrenUnknown: false, upsellIds: [] }]);
    setRoomErrors({});
    setError(null);
    setAnnouncement(`Добавлен номер ${drafts.length + 1}.`);
    pendingFocus.current = `booking-room-${key}`;
  }

  function removeRoom(key: number) {
    const index = drafts.findIndex((d) => d.key === key);
    const rest = drafts.filter((d) => d.key !== key);
    setDrafts(rest);
    setRoomErrors({});
    setError(null);
    setAnnouncement(`Номер ${index + 1} убран. Осталось ${rest.length} ${roomsWord(rest.length)}.`);
    // Фокус — на следующий номер, а если убрали последний — на «Добавить номер»
    const next = rest[index];
    pendingFocus.current = next ? `booking-room-${next.key}` : "add";
  }

  /** Календарь отдаёт даты только парой и сам не пропускает выезд раньше заезда */
  function handleDatesChange(nextCheckIn: string, nextCheckOut: string) {
    setCheckIn(nextCheckIn);
    setCheckOut(nextCheckOut);
    if (nextCheckIn !== today && status === "checked_in") setStatus("confirmed");
  }

  /** Своя проверка номеров до отправки: хотя бы один гость и не больше вместимости */
  function localRoomErrors(): Record<number, RoomError> {
    const errors: Record<number, RoomError> = {};
    drafts.forEach((draft, index) => {
      const room = catalogRooms.find((r) => r.id === draft.roomId);
      const guests = draft.adults + draft.children;
      if (guests < 1) errors[index] = { message: "Укажите хотя бы одного гостя", field: "adults" };
      else if (room && guests > room.capacity) {
        errors[index] = { message: `В этот номер — не больше ${room.capacity}`, field: "adults" };
      }
    });
    return errors;
  }

  // Правила те же, что у сервера: имя и телефон обязательны, почта необязательна, но заполненная — адресом.
  // Поле красное после ухода из него или попытки сохранить (lib/useFieldValidation.ts)
  const phoneIssue = phoneProblem(contact, { required: true, keep: initialContact });
  const fieldProblems = {
    name: guestName.trim() ? undefined : "Укажите имя",
    contact: phoneIssue === "empty" ? PHONE_EMPTY_ERROR : phoneIssue ? PHONE_ERROR : undefined,
    email: contactEmail.trim() && !EMAIL_PATTERN.test(contactEmail.trim()) ? "Проверьте адрес почты" : undefined,
  };
  const FIELD_IDS = { name: "booking-name", contact: "booking-contact", email: "booking-email" } as const;
  const fieldBinding = (key: keyof typeof FIELD_IDS) => ({
    id: FIELD_IDS[key],
    onBlur: () => validation.touch(key),
    "aria-invalid": validation.invalid(key, key === "contact" ? (contactError ?? fieldProblems.contact) : fieldProblems[key]),
    "aria-describedby": `${FIELD_IDS[key]}-error${key === "email" ? " booking-email-hint" : ""}`,
  });
  // Отказ сервера по номеру показывается сразу и снимается правкой поля; повторной отправке он не мешает
  const displayedProblems = { ...fieldProblems, contact: contactError ?? fieldProblems.contact };
  const shownProblem = (key: keyof typeof FIELD_IDS) => (validation.checked(key) ? displayedProblems[key] : undefined);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // Проверяем здесь же, а не только на сервере: администратор должен увидеть ошибку
    // сразу. Правило то же самое — одна функция на форму и на zod.
    if (!validation.submit(fieldProblems, ["name", "contact", "email"], (key) => FIELD_IDS[key as keyof typeof FIELD_IDS])) return;

    const local = localRoomErrors();
    const firstBad = Object.keys(local).map(Number)[0];
    if (firstBad !== undefined) {
      setRoomErrors(local);
      document.getElementById(`booking-adults-${drafts[firstBad].key}`)?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    setContactError(null);
    setRoomErrors({});

    const body = {
      checkIn,
      checkOut,
      guestName,
      contact,
      contactEmail,
      rooms: roomsToSave.map((d) => ({
        ...(d.rowId !== undefined ? { rowId: d.rowId } : {}),
        roomId: d.roomId,
        adults: d.adults,
        children: d.childrenUnknown ? null : d.children,
        upsellIds: d.upsellIds,
      })),
    };

    try {
      const res =
        props.mode === "create"
          ? await fetch("/api/admin/bookings", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...body, status, internalNote }),
            })
          : await fetch(`/api/admin/bookings/${props.booking.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type: "details", ...body, expectedVersion }),
            });

      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.error === "edit_conflict") {
          setConflict(true);
          return;
        }
        // Ошибку поля показываем у поля, а не общей строкой: «проверьте данные» не говорит,
        // что именно исправить. Отказ по номеру — у этого номера. Общая строка остаётся для
        // всего остального, в том числе нехватки номеров сразу нескольких категорий.
        const fields = fieldErrors(data);
        if (fields.contact) {
          setContactError(fields.contact);
          validation.reveal("contact");
          document.getElementById("booking-contact")?.focus();
          return;
        }
        const refusal = refusalDetails(data);
        const message = requestRefusal(
          { rooms: catalogRooms, services },
          refusal,
          drafts.length,
          formatDateRange(checkIn, checkOut)
        );
        const index = refusal.roomIndex;
        if (refusal.error !== "unavailable" && index !== undefined && drafts[index]) {
          const key = drafts[index].key;
          const byService = refusal.error === "service_inactive" || refusal.error === "unknown_service";
          // Услуга всей заявки уходит с первым номером, но выбирается в своём блоке; сервер называет её сам: каталог
          // формы мог устареть, пока она открыта
          if (multi && byService && refusal.serviceId && requestServiceIds.includes(refusal.serviceId)) {
            const name = services.find((s) => s.id === refusal.serviceId)?.name;
            setRequestServicesError(`Услуга${name ? ` «${name}»` : ""} снята с предложения. Снимите галочку, чтобы сохранить заявку.`);
            document.getElementById("booking-request-services")?.focus();
            return;
          }
          const field: RoomErrorField =
            refusal.error === "too_many_guests"
              ? "adults"
              : byService && document.getElementById(`booking-services-${key}`)
                ? "services"
                : "room";
          setRoomErrors({ [index]: { message, field } });
          document.getElementById(`booking-${field}-${key}`)?.focus();
          return;
        }
        setError(message);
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

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
      {refreshedForm && (
        <p
          ref={refreshedRef}
          tabIndex={-1}
          role="status"
          className="rounded-xl bg-accent-soft/60 px-4 py-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Данные заявки обновлены: в форме — то, что сохранено сейчас. Повторите правку.
        </p>
      )}
      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Проживание</h2>
        <StayDatesField
          today={today}
          checkIn={checkIn}
          checkOut={checkOut}
          checkInLocked={checkedIn}
          keep={initial ? { checkIn: initial.checkIn, checkOut: initial.checkOut } : undefined}
          onChange={handleDatesChange}
        />
        <p className="text-xs opacity-60" aria-live="polite">
          {!datesValid
            ? "Выберите даты — покажем свободные номера"
            : roomsAvailability === undefined
              ? "Проверяем свободные номера…"
              : roomsAvailability === null
                ? "Не удалось проверить свободные номера — сервер проверит при сохранении"
                : null}
        </p>
      </section>

      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4" aria-labelledby="booking-rooms-title">
        <h2 id="booking-rooms-title" className="text-lg font-semibold">
          {multi ? `Номера · ${drafts.length}` : "Номер"}
        </h2>

        <ol className="flex flex-col gap-4">
          {drafts.map((draft, index) => {
            const room = catalogRooms.find((r) => r.id === draft.roomId);
            const source = sourceRow(draft.rowId);
            // Новую бронь оформляем только на то, что сейчас продаётся. У номера, пришедшего из
            // заявки, категорию или услугу могли снять с продажи позже — их оставляем в списке,
            // иначе правка подменила бы состав (сервер проверяет то же самое).
            const bookableRooms = catalogRooms.filter((r) => r.isActive || r.id === source?.roomId);
            const bookableServices = services.filter((s) => s.isActive || source?.upsellIds.includes(s.id) || requestServiceIds.includes(s.id));
            // При нескольких номерах услуги всей заявки — в своём блоке; в номере остаётся то, что уже стоит в нём.
            // При одном номере делить нечего: список один
            // Снятая галочка остаётся до конца правки: иначе исчезнет строка с фокусом клавиатуры
            const roomServices = multi
              ? bookableServices.filter(
                  (s) =>
                    !requestServiceIds.includes(s.id) &&
                    (s.bookingScope === "room" || draft.upsellIds.includes(s.id) || (source?.upsellIds.includes(s.id) && !initialSplit.requestLevel.includes(s.id)))
                )
              : bookableServices;
            const guests = draft.adults + draft.children;
            const overCapacity = room ? guests > room.capacity : false;
            const roomError = roomErrors[index];
            const errorOn = (field: RoomErrorField) => roomError?.field === field;
            const { kept, total } = priced[index];
            const titleId = `booking-room-title-${draft.key}`;
            const errorId = `booking-room-error-${draft.key}`;

            return (
              <li key={draft.key}>
                <fieldset
                  aria-labelledby={titleId}
                  className={`flex flex-col gap-4 min-w-0 ${multi ? "rounded-xl border border-black/10 p-4" : ""}`}
                >
                  <div className={`flex flex-wrap items-center justify-between gap-2 ${multi ? "" : "sr-only"}`}>
                    <h3 id={titleId} className="font-sans! text-base font-semibold break-words min-w-0">
                      {multi ? `Номер ${index + 1}` : "Номер"}
                    </h3>
                    {multi && !checkedIn && (
                      <button
                        type="button"
                        onClick={() => removeRoom(draft.key)}
                        aria-label={`Убрать номер ${index + 1}`}
                        className={`${secondaryButton} text-red-700`}
                      >
                        Убрать номер
                      </button>
                    )}
                  </div>

                  <Field
                    id={`booking-room-${draft.key}`}
                    label="Категория"
                    // Выбор на узком экране обрезает подпись — число свободных повторено здесь
                    hint={freeHint(draft)}
                  >
                    <select
                      id={`booking-room-${draft.key}`}
                      value={draft.roomId}
                      onChange={(e) => updateDraft(draft.key, { roomId: e.target.value })}
                      className={`${fieldClass} admin-select`}
                      aria-invalid={errorOn("room") || undefined}
                      aria-describedby={errorOn("room") ? errorId : undefined}
                    >
                      {bookableRooms.map((r) => {
                        const free = freeFor(r.id);
                        const left = free === undefined ? undefined : Math.max(0, free - takenByOthers(r.id, draft.key));
                        return (
                          <option key={r.id} value={r.id}>
                            {r.name}
                            {!r.isActive ? " (снята с продажи)" : ""}
                            {left !== undefined ? ` — ${freeOfLabel(left, r.unitsCount)}` : ""}
                          </option>
                        );
                      })}
                    </select>
                  </Field>

                  <div className="grid grid-cols-2 gap-4">
                    <Field id={`booking-adults-${draft.key}`} label="Взрослые">
                      <input
                        id={`booking-adults-${draft.key}`}
                        type="number"
                        inputMode="numeric"
                        required
                        min={0}
                        max={50}
                        value={draft.adults}
                        onChange={(e) =>
                          updateDraft(draft.key, {
                            adults: Math.min(50, Math.max(0, Math.trunc(Number(e.target.value)) || 0)),
                            childrenUnknown: false,
                          })
                        }
                        className={fieldClass}
                        aria-invalid={overCapacity || guests < 1 || undefined}
                        aria-describedby={`booking-guests-hint-${draft.key}${errorOn("adults") ? ` ${errorId}` : ""}`}
                      />
                    </Field>
                    <Field id={`booking-children-${draft.key}`} label="Дети">
                      <input
                        id={`booking-children-${draft.key}`}
                        type="number"
                        inputMode="numeric"
                        required
                        min={0}
                        max={50}
                        value={draft.children}
                        onChange={(e) =>
                          updateDraft(draft.key, {
                            children: Math.min(50, Math.max(0, Math.trunc(Number(e.target.value)) || 0)),
                            childrenUnknown: false,
                          })
                        }
                        className={fieldClass}
                        aria-invalid={overCapacity || guests < 1 || undefined}
                        aria-describedby={`booking-guests-hint-${draft.key}`}
                      />
                    </Field>
                  </div>
                  <p id={`booking-guests-hint-${draft.key}`} className="-mt-2 text-xs opacity-60">
                    {room ? `До ${room.capacity} в этом номере` : null}
                    {draft.childrenUnknown && " · Сколько из гостей дети, при приёме не записано"}
                    {/* Превышение вместимости: красная рамка полей, текст — для скринридера */}
                    {overCapacity && room && <span className="sr-only">{`В этот номер — не больше ${room.capacity}`}</span>}
                  </p>

                  {roomServices.length > 0 && (
                    <ServicesBlock
                      id={`booking-services-${draft.key}`}
                      multi={multi}
                      selected={multi ? draft.upsellIds.length : draft.upsellIds.length + requestServiceIds.length}
                      errorId={errorOn("services") ? errorId : undefined}
                    >
                      <div className="grid gap-2 sm:grid-cols-2">
                        {roomServices.map((service) => (
                          <label
                            key={service.id}
                            className="flex items-start gap-3 rounded-xl border border-black/10 px-3 py-2.5 text-sm cursor-pointer hover:bg-accent-soft/30 has-[:checked]:border-accent min-w-0"
                          >
                            <input
                              type="checkbox"
                              checked={draft.upsellIds.includes(service.id) || requestServiceIds.includes(service.id)}
                              onChange={() =>
                                requestServiceIds.includes(service.id) || (!multi && service.bookingScope === "request" && !draft.upsellIds.includes(service.id))
                                  ? toggleRequestService(service.id)
                                  : updateDraft(draft.key, {
                                      upsellIds: draft.upsellIds.includes(service.id)
                                        ? draft.upsellIds.filter((id) => id !== service.id)
                                        : [...draft.upsellIds, service.id],
                                    })
                              }
                              className="mt-0.5 accent-accent"
                            />
                            <span className="min-w-0 break-words">
                              <span className="block font-medium">
                                {service.name}
                                {!service.isActive ? " (снята с предложения)" : ""}
                              </span>
                              <span className="block text-xs opacity-60">{formatServicePrice(service)}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </ServicesBlock>
                  )}

                  {roomError && (
                    <p id={errorId} role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                      {roomError.message}
                    </p>
                  )}

                  {multi && (
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                      <span className="opacity-70">Сумма номера</span>
                      <span className="font-medium">
                        {total !== null ? formatPrice(total) : "—"}
                        {initial && !kept && total !== null && (
                          <span className="block text-xs font-normal opacity-60 text-right">по текущим ценам</span>
                        )}
                      </span>
                    </div>
                  )}
                </fieldset>
              </li>
            );
          })}
        </ol>

        {multi && requestServiceOptions.length > 0 && (
          <fieldset
            id="booking-request-services"
            tabIndex={-1}
            aria-describedby={requestServicesError ? "booking-request-services-error" : undefined}
            className="flex flex-col gap-2 min-w-0 rounded-xl border border-black/10 p-4"
          >
            <legend className="px-1 text-sm font-medium">Для всей заявки</legend>
            <p className="text-xs opacity-60">Заказываются один раз на всех гостей. Сумма входит в первый номер.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {requestServiceOptions.map((service) => (
                <label
                  key={service.id}
                  className="flex items-start gap-3 rounded-xl border border-black/10 px-3 py-2.5 text-sm cursor-pointer hover:bg-accent-soft/30 has-[:checked]:border-accent min-w-0"
                >
                  <input
                    type="checkbox"
                    checked={requestServiceIds.includes(service.id)}
                    onChange={() => toggleRequestService(service.id)}
                    className="mt-0.5 accent-accent"
                  />
                  <span className="min-w-0 break-words">
                    <span className="block font-medium">
                      {service.name}
                      {!service.isActive ? " (снята с предложения)" : ""}
                    </span>
                    <span className="block text-xs opacity-60">{formatServicePrice(service)}</span>
                  </span>
                </label>
              ))}
            </div>
            {requestServicesError && (
              <p id="booking-request-services-error" role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {requestServicesError}
              </p>
            )}
          </fieldset>
        )}

        {/* Сервер проверяет занятость только у нового или изменённого состава (или дат): правка
            имени или телефона у заявки, чьи номера пока заняты другими, сохранится */}
        {shortages.length > 0 && compositionChanged && (
          <p className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-sm text-amber-900">
            Не хватает номеров на эти даты:{" "}
            {shortages
              .map((s) => `«${catalogRooms.find((r) => r.id === s.roomId)?.name ?? s.roomId}» — в форме ${s.need}, ${freeLabel(s.free)}`)
              .join("; ")}
            . Сервер не сохранит {initial ? "заявку" : "бронь"} с таким составом.
          </p>
        )}

        {!checkedIn ? (
          <div>
            <button type="button" ref={addButtonRef} onClick={addRoom} className={secondaryButton}>
              + Добавить номер
            </button>
          </div>
        ) : (
          initialRows.length > 1 && (
            <p className="text-xs opacity-60">
              Гость уже заехал — номера не добавляются и не убираются; категорию, гостей и услуги менять можно.
            </p>
          )
        )}
        <p className="sr-only" aria-live="polite">
          {announcement}
        </p>
      </section>

      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Гость</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field id="booking-name" label="Имя" error={shownProblem("name")}>
              <input
                {...fieldBinding("name")}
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
            <Field id="booking-contact" label="Телефон" error={shownProblem("contact")}>
              <PhoneInput
                {...fieldBinding("contact")}
                required
                autoComplete="off"
                value={contact}
                onValueChange={(value) => {
                  setContact(value);
                  setContactError(null);
                }}
                className={fieldClass}
              />
            </Field>
          </div>
          {/* Почта необязательна и здесь, и в форме на сайте — но по другой причине:
              администратор записывает то, что гость назвал по телефону, и требовать
              у него адрес нечем. Правило обязательности из конфига сюда не переносится. */}
          <div className="sm:col-span-2">
            <Field id="booking-email" label="Электронная почта — необязательно" error={shownProblem("email")}>
              <input
                {...fieldBinding("email")}
                type="email"
                maxLength={200}
                autoComplete="off"
                placeholder="name@example.com"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className={fieldClass}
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

      {conflict && props.mode === "edit" && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <p>{apiErrorMessage("edit_conflict")}</p>
            {props.refresh?.failed && (
              <p>Не удалось получить свежие данные. Попробуйте ещё раз или обновите страницу.</p>
            )}
          </div>
          {/* Форма собрана из данных при открытии: свежие берёт карточка и сама пересобирает
              форму, когда они пришли. До этого ни сохранить, ни закрыть и открыть заново */}
          <button
            type="button"
            ref={conflictButtonRef}
            onClick={() => props.refresh?.start()}
            disabled={refreshPending}
            aria-describedby="booking-conflict-refreshing"
            className={`${secondaryButton} shrink-0 bg-white text-foreground`}
          >
            {refreshPending ? "Обновляем данные…" : "Обновить данные"}
          </button>
          <span id="booking-conflict-refreshing" role="status" className="sr-only">
            {refreshPending ? "Обновляем данные заявки" : ""}
          </span>
        </div>
      )}

      <div className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm opacity-60">
            {initial && !compositionChanged ? "Сумма брони" : "Итого"}
            {nights > 0 &&
              ` · ${nights} ${nightsWord(nights)}${multi ? `, ${drafts.length} ${roomsWord(drafts.length)}` : ""}, ${guestsTotal} ${guestsWord(guestsTotal)}`}
          </p>
          <p className="text-2xl font-semibold font-heading">{grandTotal !== null ? formatPrice(grandTotal) : "—"}</p>
          {initial && needsReprice && (
            <p className="text-xs opacity-60">
              {multi ? "Изменённые номера будут пересчитаны по текущим ценам" : "Сумма будет пересчитана по текущим ценам"}
            </p>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          {props.mode === "edit" && (
            <button
              type="button"
              onClick={props.onCancel}
              disabled={refreshPending}
              className="rounded-xl border border-black/10 px-5 py-2.5 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50"
            >
              Отмена
            </button>
          )}
          <button
            type="submit"
            disabled={submitting || conflict}
            className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
          >
            {submitting ? "Сохраняем…" : props.mode === "create" ? "Создать бронь" : "Сохранить изменения"}
          </button>
        </div>
      </div>
    </form>
  );
}
