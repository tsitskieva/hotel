import { z } from "zod";
import { siteConfig } from "@/config/site.config";
import { HOME_CARE_LIMITS } from "@/lib/homeCareFields";
import { parseGuestPhone } from "@/lib/phone";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import { ADMIN_CREATE_STATUSES, BOOKING_STATUSES } from "@/lib/bookingLifecycle";
import { AMENITY_NAME_MAX, ROOM_AMENITY_GROUP_KEYS } from "@/lib/roomAmenityGroups";
import { ROOM_FEATURE_LIMITS, ROOM_LIMITS, ROOM_MEDIA_ALT_MAX, ROOM_MEDIA_MAX } from "@/lib/roomCategoryFields";
import { ROOM_CARD_CAPSULE_MAX, ROOM_CARD_SPEC_KEYS, ROOM_CARD_SPEC_VALUE_MAX, ROOM_CARD_SPECS_MAX } from "@/lib/roomCardSpecs";
import {
  CARD_STATUSES,
  SERVICE_LIMITS,
  SERVICE_POPUP_ACTIONS,
  SERVICE_REPRESENTATIONS,
  SERVICE_UNITS,
  BOOKING_SCOPES,
} from "@/lib/serviceFields";
import { BOOKING_FORM_MODES, BOOKING_ROOMS_LIMIT } from "@/lib/bookingFormSettings";
import { SERVICE_CATEGORY_KEYS, SERVICE_CATEGORY_NAME_MAX } from "@/lib/serviceCategories";
import { SERVICE_FACTS_MAX, SERVICE_FACT_KEYS, SERVICE_FACT_VALUE_MAX } from "@/lib/serviceFacts";
import { SERVICE_MEDIA_ALT_MAX, SERVICE_MEDIA_MAX } from "@/lib/serviceMedia";
import { EXPANDED_LIMITS, PAGE_MEDIA_MAX } from "@/lib/serviceExpanded";
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "@/lib/slug";
import type { RequestEditVersion } from "@/lib/requestEditVersion";
import type { RequestInput, RequestRoom } from "@/types";

/** ГГГГ-ММ-ДД и существующая календарная дата: «2026-02-30» не пройдёт */
const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате ГГГГ-ММ-ДД")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Такой даты нет");

/**
 * Почта гостя — необязательная (раздел 9). Пустая строка приходит из формы, когда поле
 * просто не заполнили, и означает «почты нет», а не ошибку ввода. Нижний регистр — чтобы
 * один и тот же адрес не попадал в базу в двух написаниях.
 */
const contactEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200, "Адрес длиннее 200 символов")
  .refine((value) => value === "" || z.email().safeParse(value).success, "Проверьте адрес почты")
  .optional();

export const bookingInputSchema = z.object({
  roomId: z.string().min(1),
  checkIn: dateString,
  checkOut: dateString,
  guests: z.number().int().min(1).max(50),
  upsellIds: z
    .array(z.string())
    .default([])
    .transform((ids) => [...new Set(ids)]),
  guestName: z.string().trim().min(1, "Укажите имя").max(200),
  /**
   * Телефон гостя. Сервер не просто проверяет — он приводит номер к единому виду
   * (lib/phone.ts) и дальше по коду идёт уже приведённый: браузер мог не проверить ничего,
   * если метаданные не загрузились, и верить его написанию нельзя.
   */
  contact: z
    .string()
    .trim()
    .min(1, PHONE_EMPTY_ERROR)
    .max(200, PHONE_ERROR)
    .transform((value, ctx) => {
      const phone = parseGuestPhone(value);
      if (!phone) {
        ctx.addIssue({ code: "custom", message: PHONE_ERROR });
        return z.NEVER;
      }
      return phone.display;
    }),
  contactEmail,
});

/**
 * Заявка с сайта. От базовой схемы отличается одним: обязательность почты задаётся данными
 * отеля, а не кодом. В админке этого правила нет — администратор записывает то, что гость
 * назвал по телефону, и требовать у него почту нечем.
 */
export const guestBookingInputSchema = bookingInputSchema.refine(
  (input) => !siteConfig.booking.guestEmail.required || Boolean(input.contactEmail),
  { path: ["contactEmail"], message: "Укажите электронную почту" }
);

export type BookingInputParsed = z.infer<typeof bookingInputSchema>;

// ── Заявка на несколько номеров (задача 11) ────────────────────────────────────
//
// Новое тело: общие даты и контакты, номера списком — `rooms: [{ roomId, adults, children,
// upsellIds }]`. Прежнее тело (один номер, `roomId` и `guests`) разбирается навсегда: его посылала вкладка,
// открытая до выкладки (теперь без `acceptedEditions` ручка гостя отказывает сразу после разбора). Какая схема, решает наличие поля `rooms` — поэтому
// ошибки прежнего тела остаются прежними (форма ставит ошибку телефона у своего поля).

/**
 * Потолок номеров в теле запроса администратора — только от мусорных запросов. Настоящий предел
 * у администратора — свободные номера (решение по задаче 11), его проверяет quoteRequest.
 */
const MAX_ADMIN_ROOMS = 100;

const roomFields = (minAdults: number) => ({
  roomId: z.string().min(1),
  adults: z.number().int().min(minAdults).max(50),
  children: z.number().int().min(0).max(50),
  upsellIds: z
    .array(z.string())
    .default([])
    .transform((ids) => [...new Set(ids)]),
});

const guestsInRoom = (room: { adults: number; children: number | null }) => room.adults + (room.children ?? 0);
const roomGuestsOk = (room: { adults: number; children: number | null }) =>
  guestsInRoom(room) >= 1 && guestsInRoom(room) <= 50;
const ROOM_GUESTS_ERROR = { message: "В номере от 1 до 50 гостей", path: ["adults"] };

const roomItem = (minAdults: number) => z.object(roomFields(minAdults)).refine(roomGuestsOk, ROOM_GUESTS_ERROR);

/**
 * Номер в правке заявки администратором (задача 11, этап 3). `rowId` — строка заявки, из которой
 * номер пришёл (у добавленного его нет). `children: null` — «не записано»: номер принят прежним
 * телом, где было только общее число гостей, и администратор взрослых и детей не трогал. У
 * добавленного номера так не бывает: его взрослых и детей администратор задаёт сам.
 */
const editedRoomItem = z
  .object({
    ...roomFields(0),
    children: z.number().int().min(0).max(50).nullable(),
    rowId: z.number().int().positive().optional(),
  })
  .refine(roomGuestsOk, ROOM_GUESTS_ERROR)
  .refine((room) => room.children !== null || room.rowId !== undefined, {
    message: "У добавленного номера укажите число детей",
    path: ["children"],
  });

/**
 * Отпечаток заявки, из которой открыта форма (lib/requestEditVersion.ts). Границы — те же, что у
 * самой правки: номеров не больше MAX_ADMIN_ROOMS, у строк и списка услуг предела длины нет —
 * отпечаток любой заявки, которую можно править, в схему помещается. Лишние поля отбрасываются.
 */
const editVersionSchema: z.ZodType<RequestEditVersion> = z.object({
  request: z.object({
    checkIn: z.string(),
    checkOut: z.string(),
    guestName: z.string(),
    contact: z.string(),
    contactEmail: z.string().nullable(),
  }),
  rooms: z
    .array(
      z.object({
        rowId: z.number().int().positive(),
        roomId: z.string(),
        guests: z.number().int(),
        children: z.number().int().nullable(),
        upsellIds: z.array(z.string()),
      })
    )
    .min(1)
    .max(MAX_ADMIN_ROOMS),
});

const requestFields = bookingInputSchema.omit({ roomId: true, guests: true, upsellIds: true });

/**
 * Взрослый в каждом номере обязателен на сайте; администратор, говоривший с гостем, решает сам. `maxRooms` — предел
 * номеров из настройки владельца; больше — по телефону. Значение передаёт ручка: этот модуль базу не импортирует.
 * Прежнее тело — всегда один номер.
 */
const guestRequestSchema = (maxRooms: number) =>
  requestFields
    .extend({ rooms: z.array(roomItem(1)).min(1).max(maxRooms) })
    .refine((input) => !siteConfig.booking.guestEmail.required || Boolean(input.contactEmail), {
      path: ["contactEmail"],
      message: "Укажите электронную почту",
    });

const adminRequestFields = requestFields.extend({ rooms: z.array(roomItem(0)).min(1).max(MAX_ADMIN_ROOMS) });

type RoomItem = { roomId: string; adults: number; children: number | null; upsellIds: string[]; rowId?: number };
type LegacyStay = Pick<BookingInputParsed, "roomId" | "guests" | "upsellIds">;

/** Номера из тела запроса в виде строк заявки; прежнее тело знает только общее число гостей */
function roomsOf(input: { rooms: RoomItem[] } | LegacyStay): RequestRoom[] {
  if ("rooms" in input) {
    return input.rooms.map((room) => ({
      roomId: room.roomId,
      guests: guestsInRoom(room),
      children: room.children,
      upsellIds: room.upsellIds,
    }));
  }
  return [{ roomId: input.roomId, guests: input.guests, children: null, upsellIds: input.upsellIds }];
}

function hasRooms(body: unknown): boolean {
  return typeof body === "object" && body !== null && "rooms" in body;
}

/** Результат разбора в духе safeParse: ошибка — как у zod, чтобы ручки отвечали по-прежнему */
type Parsed<T> = { success: true; data: T } | { success: false; error: z.ZodError };

function parseRequestBody<L, N, T>(
  body: unknown,
  legacy: z.ZodType<L>,
  current: z.ZodType<N>,
  normalize: (value: L | N) => T
): Parsed<T> {
  const parsed = hasRooms(body) ? current.safeParse(body) : legacy.safeParse(body);
  return parsed.success ? { success: true, data: normalize(parsed.data) } : { success: false, error: parsed.error };
}

type ContactFields = Pick<BookingInputParsed, "guestName" | "contact" | "contactEmail">;

function requestOf(input: ContactFields & { checkIn: string; checkOut: string } & ({ rooms: RoomItem[] } | LegacyStay)): RequestInput {
  return {
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    rooms: roomsOf(input),
    guestName: input.guestName,
    contact: input.contact,
    contactEmail: input.contactEmail,
  };
}

/** Заявка с сайта: прежнее тело или новое с `rooms` */
export function parseGuestRequest(body: unknown, { maxRooms }: { maxRooms: number }): Parsed<RequestInput> {
  return parseRequestBody(body, guestBookingInputSchema, guestRequestSchema(maxRooms), requestOf);
}

const internalNote = z.string().trim().max(2000, "Заметка длиннее 2000 символов");

/** Ручное создание брони администратором: звонок или гость без записи */
export const adminBookingCreateSchema = bookingInputSchema.extend({
  status: z.enum(ADMIN_CREATE_STATUSES),
  internalNote: internalNote.default(""),
});

const adminRequestCreateSchema = adminRequestFields.extend({
  status: z.enum(ADMIN_CREATE_STATUSES),
  internalNote: internalNote.default(""),
});

export type AdminRequestCreate = RequestInput & {
  status: (typeof ADMIN_CREATE_STATUSES)[number];
  internalNote: string;
};

/** Ручное создание: прежнее тело или новое с `rooms` */
export function parseAdminRequestCreate(body: unknown): Parsed<AdminRequestCreate> {
  return parseRequestBody(body, adminBookingCreateSchema, adminRequestCreateSchema, (input) => ({
    ...requestOf(input),
    status: input.status,
    internalNote: input.internalNote,
  }));
}

/** Одно действие над бронью за запрос — у каждого свои правила на сервере */
export const bookingPatchSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), status: z.enum(BOOKING_STATUSES) }),
  z.object({ type: z.literal("note"), internalNote }),
  bookingInputSchema.extend({ type: z.literal("details") }),
  // Продление удержания (задача 6). Дата и время — настенные часы отеля из полей формы:
  // момент из них собирает сервер (lib/holdExtension.ts), часы браузера не участвуют.
  // expectedHoldUntil — срок, который видел администратор: вторая вкладка не перезапишет первую.
  z.object({
    type: z.literal("extend_hold"),
    date: dateString,
    time: z.string().regex(/^\d{2}:\d{2}$/, "Ожидается время в формате ЧЧ:ММ"),
    expectedHoldUntil: z.string().nullable(),
  }),
]);

const detailsRoomsSchema = requestFields.extend({
  type: z.literal("details"),
  expectedVersion: editVersionSchema,
  rooms: z
    .array(editedRoomItem)
    .min(1)
    .max(MAX_ADMIN_ROOMS)
    // Одна строка заявки — один номер правки: иначе два номера формы легли бы в одну строку
    .refine(
      (rooms) => {
        const ids = rooms.flatMap((room) => (room.rowId === undefined ? [] : [room.rowId]));
        return new Set(ids).size === ids.length;
      },
      { message: "Номер заявки указан дважды" }
    ),
});

type PatchParsed = z.infer<typeof bookingPatchSchema>;

/** Правка заявки: номера по порядку, у каждого — строка, из которой он пришёл (у нового — нет) */
export type RequestEditInput = Omit<RequestInput, "rooms"> & { rooms: (RequestRoom & { rowId?: number })[] };

export type BookingPatch =
  | Exclude<PatchParsed, { type: "details" }>
  /**
   * `legacy` — прежнее тело (один номер, без `rowId` и отпечатка) из вкладки, открытой до задачи
   * 11; `expectedVersion` — отпечаток заявки, из которой открыта форма, у нового тела обязателен
   */
  | { type: "details"; edit: RequestEditInput; legacy: true }
  | { type: "details"; edit: RequestEditInput; legacy: false; expectedVersion: RequestEditVersion };

/**
 * Действие над заявкой. Правка (`details`) — прежним телом или новым с `rooms` (задача 11); у
 * остальных действий тело прежнее.
 */
export function parseBookingPatch(body: unknown): Parsed<BookingPatch> {
  const details =
    typeof body === "object" && body !== null && (body as { type?: unknown }).type === "details";
  if (details && hasRooms(body)) {
    const parsed = detailsRoomsSchema.safeParse(body);
    if (!parsed.success) return { success: false, error: parsed.error };
    const edit = requestOf(parsed.data);
    return {
      success: true,
      data: {
        type: "details",
        legacy: false,
        expectedVersion: parsed.data.expectedVersion,
        edit: { ...edit, rooms: edit.rooms.map((room, index) => ({ ...room, rowId: parsed.data.rooms[index].rowId })) },
      },
    };
  }
  const parsed = bookingPatchSchema.safeParse(body);
  if (!parsed.success) return { success: false, error: parsed.error };
  const action = parsed.data;
  return {
    success: true,
    data: action.type === "details" ? { type: "details", legacy: true, edit: requestOf(action) } : action,
  };
}

/** Заметка о госте — единственное, что меняется в карточке гостя: контакты берутся из броней */
export const guestNotesSchema = z.object({
  notes: z.string().trim().max(2000, "Заметка длиннее 2000 символов"),
});

/** Список id удобств каталога без повторов */
const amenityIds = z
  .array(z.number().int().positive())
  .max(500)
  .refine((ids) => new Set(ids).size === ids.length, "Удобство выбрано дважды");

/** Строка необязательного поля категории: пустая — «не заполнено» (NULL), а не пустой текст */
function roomText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Не длиннее ${max} символов`)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional();
}

/** Новая категория номера: только название — остальное заполняется в черновике постепенно */
export const roomCategoryCreateSchema = z.object({
  name: z.string().trim().min(1, "Укажите название").max(80, "Не длиннее 80 символов"),
});

/** Идентификатор строки media (INTEGER PRIMARY KEY) */
const serviceMediaId = z.number().int().positive().max(2_147_483_647);

/** Текст витрины: обрезан по краям, пустой — «нет» (null) */
const showcaseText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value === null || value === "" ? null : value));

/**
 * Правка категории номера (задача 20, этап 6): только присланные поля; null или пустая строка —
 * очистить. Обязательность для публикации здесь не проверяется — её проверяет запись
 * (lib/db/rooms.ts): у черновика поле может быть пустым, у опубликованной — нет.
 */
export const roomCategoryPatchSchema = z
  .object({
    name: roomText(80),
    slug: z
      .string()
      .trim()
      .max(SLUG_MAX_LENGTH, `Не длиннее ${SLUG_MAX_LENGTH} символов`)
      .refine((value) => value === "" || SLUG_PATTERN.test(value), "Только латиница, цифры и дефисы между ними")
      .nullable()
      .optional(),
    catalogGroup: roomText(40),
    pricePerNight: z
      .number()
      .int("Цена — целое число рублей")
      .min(0, "Цена не может быть отрицательной")
      .max(ROOM_LIMITS.price)
      .nullable()
      .optional(),
    capacity: z.number().int().min(1, "Хотя бы один гость").max(ROOM_LIMITS.capacity).nullable().optional(),
    unitsCount: z.number().int().min(1, "Хотя бы один номер").max(ROOM_LIMITS.units).nullable().optional(),
    description: roomText(500),
    tagline: roomText(200),
    /** Капсула над названием на карточке номера */
    contextLabel: roomText(ROOM_CARD_CAPSULE_MAX),
    highlight: roomText(120),
    keyFeatures: z
      .array(z.string().trim().max(40, "Не длиннее 40 символов"))
      .transform((items) => items.filter((item) => item !== ""))
      .refine((items) => items.length <= ROOM_LIMITS.keyFeatures, `Не больше ${ROOM_LIMITS.keyFeatures}`)
      .optional(),
    storyHeading: roomText(120),
    longDescription: roomText(2000),
    additionalNote: roomText(1000),
    /** Выбранные удобства каталога — весь набор в порядке категории (задача 20, этап 7) */
    amenityIds: amenityIds.optional(),
    /**
     * Характеристики карточки — весь набор в выбранном порядке. Повтор типа, больше 4 и ручную без
     * значения отклоняет и запись (lib/db/rooms.ts) — здесь только форма
     */
    cardSpecs: z
      .array(
        z
          .object({
            key: z.enum(ROOM_CARD_SPEC_KEYS),
            value: z.string().trim().max(ROOM_CARD_SPEC_VALUE_MAX, `Не длиннее ${ROOM_CARD_SPEC_VALUE_MAX} символов`).nullable(),
          })
          .strict()
      )
      .max(ROOM_CARD_SPECS_MAX, `Не больше ${ROOM_CARD_SPECS_MAX}`)
      .optional(),
    /**
     * «Главное в номере» (этап 8): только меняемые поля, пустая строка — очистить. Заголовок и
     * текст у показываемого блока проверяет запись — по итоговому блоку, а не по запросу
     */
    feature: z
      .object({
        enabled: z.boolean().optional(),
        eyebrow: roomText(ROOM_FEATURE_LIMITS.eyebrow),
        heading: roomText(ROOM_FEATURE_LIMITS.heading),
        text: roomText(ROOM_FEATURE_LIMITS.text),
      })
      .strict()
      .optional(),
    /** Продажа опубликованной категории; у черновика запись откажет (`draft`) */
    isActive: z.boolean().optional(),
    /**
     * Фото категории (C7): новое состояние по порядку и `expected` — каким его видел редактор.
     * Существование, повтор, допустимость привязки и сверку expected проверяет запись по итоговому
     * состоянию (lib/db/rooms.ts)
     */
    media: z
      .object({
        items: z.array(z.object({ mediaId: serviceMediaId, alt: showcaseText(ROOM_MEDIA_ALT_MAX) }).strict()).max(ROOM_MEDIA_MAX),
        expected: z.array(z.object({ mediaId: serviceMediaId, alt: z.string().max(2000).nullable() }).strict()).max(50),
      })
      .strict()
      .optional(),
  })
  .strict();

/** Удобство каталога (задача 20, этап 7): название без учёта регистра уникально — проверяет запись */
const amenityName = z
  .string()
  .trim()
  .min(1, "Укажите название")
  .max(AMENITY_NAME_MAX, `Не длиннее ${AMENITY_NAME_MAX} символов`);
const amenityGroup = z.enum(ROOM_AMENITY_GROUP_KEYS);

export const amenityCreateSchema = z.object({ name: amenityName, group: amenityGroup }).strict();

export const amenityPatchSchema = z
  .object({ name: amenityName.optional(), group: amenityGroup.optional() })
  .strict()
  .refine((patch) => patch.name !== undefined || patch.group !== undefined, "Нечего менять");

export const amenityOrderSchema = z.object({ group: amenityGroup, ids: amenityIds }).strict();

export const roomCategorySaleSchema = z.object({ isActive: z.boolean() });

/** Продажа списком (список «Номера»): одна категория или несколько, всё или ничего (lib/db/rooms.ts, setRoomCategoriesSale) */
export const roomCategoriesSaleSchema = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(200), isActive: z.boolean() }).strict();

/** Настройка «Вид каталога по умолчанию» (`/rooms`, lib/db/roomsCatalogView.ts): только три значения, лишних ключей нет */
export const roomsCatalogViewSchema = z.object({ view: z.enum(["auto", "list", "grid"]) }).strict();

export const roomCategoryOrderSchema = z.object({
  list: z.enum(["admin", "recommended"]),
  ids: z.array(z.string().min(1).max(64)).max(500),
});

const serviceName = z.string().trim().min(1, "Укажите название").max(SERVICE_LIMITS.name);
const serviceDescription = z.string().trim().max(SERVICE_LIMITS.description, `Описание длиннее ${SERVICE_LIMITS.description} символов`);
const servicePrice = z.number().int().min(0, "Цена не может быть отрицательной").max(SERVICE_LIMITS.price);
const serviceUnit = z.enum(SERVICE_UNITS);

/**
 * Новая услуга (этап 9): создаётся выключенной — не предлагается и не показывается. Цена и способ
 * расчёта необязательны (UX «Услуг», 14 октября): окно «Новая услуга» присылает одно название, а
 * цена 0 у непредлагаемой услуги — прежнее состояние «стоимость не выбрана» (`serviceCostMode`).
 * Присланные цена и способ принимаются как раньше.
 */
export const serviceCreateSchema = z
  .object({ name: serviceName, description: serviceDescription.default(""), price: servicePrice.default(0), unit: serviceUnit.default("once") })
  .strict();



/**
 * Пункт «Что входит» (C8). `loose` — для `expected`: так, как его видел редактор, без проверки длины
 */
const serviceFeature = (loose: boolean) => {
  const text = (max: number) => (loose ? z.string().max(10_000).nullable() : showcaseText(max));
  return z
    .object({
      title: text(EXPANDED_LIMITS.featureTitle),
      description: text(EXPANDED_LIMITS.featureDescription),
      fact: text(EXPANDED_LIMITS.featureFact),
      mediaId: serviceMediaId.nullable(),
      alt: text(EXPANDED_LIMITS.alt),
    })
    .strict();
};

/**
 * Правка услуги (этап 9): только присланные поля — ядро, «предлагать гостям», витрина и показ
 * в «Ключевых услугах». Показ без текста карточки отклоняет запись (lib/db/services.ts).
 */
export const servicePatchSchema = z
  .object({
    name: serviceName.optional(),
    description: serviceDescription.optional(),
    price: servicePrice.optional(),
    unit: serviceUnit.optional(),
    isActive: z.boolean().optional(),
    bookingScope: z.enum(BOOKING_SCOPES).optional(),
    showcase: z
      .object({
        displayName: showcaseText(SERVICE_LIMITS.displayName).optional(),
        detailDescription: showcaseText(SERVICE_LIMITS.detailDescription).optional(),
        cardStatus: z.enum(CARD_STATUSES).nullable().optional(),
        schedule: showcaseText(SERVICE_LIMITS.schedule).optional(),
        details: z.array(z.string().trim().min(1).max(SERVICE_LIMITS.detail)).max(SERVICE_LIMITS.details).optional(),
        note: showcaseText(SERVICE_LIMITS.note).optional(),
      })
      .strict()
      .optional(),
    // Публичный контекст (шаг C3): правила по итоговому состоянию проверяет запись
    public: z
      .object({
        visible: z.boolean().optional(),
        representation: z.enum(SERVICE_REPRESENTATIONS).nullable().optional(),
        category: z.enum(SERVICE_CATEGORY_KEYS).nullable().optional(),
        popupEnabled: z.boolean().optional(),
        popupDescription: showcaseText(SERVICE_LIMITS.popupDescription).optional(),
        popupAction: z.enum(SERVICE_POPUP_ACTIONS).optional(),
      })
      .strict()
      .optional(),
    // Факты — весь набор по порядку; типы только из справочника. Повтор, лимит и «Стоимость» — запись
    facts: z
      .array(z.object({ key: z.enum(SERVICE_FACT_KEYS), value: z.string().trim().max(SERVICE_FACT_VALUE_MAX).nullable() }).strict())
      .max(SERVICE_FACTS_MAX)
      .optional(),
    // Фото (C7, M4): новое состояние и `expected` — каким его видел редактор. Существование,
    // повтор, допустимость привязки и сверку expected проверяет запись по итоговому состоянию
    media: z
      .object({
        items: z.array(z.object({ mediaId: serviceMediaId, alt: showcaseText(SERVICE_MEDIA_ALT_MAX) }).strict()).max(SERVICE_MEDIA_MAX),
        expected: z.array(z.object({ mediaId: serviceMediaId, alt: z.string().max(2000).nullable() }).strict()).max(50),
      })
      .strict()
      .optional(),
    // Расширенная услуга (C8): тексты страницы и промо, адрес. Обязательность для показа проверяет
    // запись по итоговому состоянию: черновик хранит пустые поля
    expanded: z
      .object({
        slug: z.string().trim().min(1).max(SLUG_MAX_LENGTH).regex(SLUG_PATTERN, "Латиница, цифры и дефисы").optional(),
        label: showcaseText(EXPANDED_LIMITS.label).optional(),
        title: showcaseText(EXPANDED_LIMITS.title).optional(),
        intro: showcaseText(EXPANDED_LIMITS.intro).optional(),
        aboutHeading: showcaseText(EXPANDED_LIMITS.aboutHeading).optional(),
        aboutText: showcaseText(EXPANDED_LIMITS.aboutText).optional(),
        featuresHeading: showcaseText(EXPANDED_LIMITS.featuresHeading).optional(),
        infoHeading: showcaseText(EXPANDED_LIMITS.infoHeading).optional(),
        cta: z.enum(SERVICE_POPUP_ACTIONS).optional(),
        promoLabel: showcaseText(EXPANDED_LIMITS.promoLabel).optional(),
        promoTitle: showcaseText(EXPANDED_LIMITS.promoTitle).optional(),
        promoTeaser: showcaseText(EXPANDED_LIMITS.promoTeaser).optional(),
      })
      .strict()
      .optional(),
    // Фото мест страницы — как фото услуги: новое состояние и `expected` по каждому месту
    pageMedia: z
      .object(
        Object.fromEntries(
          (Object.entries(PAGE_MEDIA_MAX) as [string, number][]).map(([slot, max]) => [
            slot,
            z
              .object({
                items: z.array(z.object({ mediaId: serviceMediaId, alt: showcaseText(EXPANDED_LIMITS.alt) }).strict()).max(max),
                expected: z.array(z.object({ mediaId: serviceMediaId, alt: z.string().max(2000).nullable() }).strict()).max(50),
              })
              .strict()
              .optional(),
          ])
        )
      )
      .strict()
      .optional(),
    // Пункты «Что входит» — весь список и `expected`. Пустые название и описание допустимы у черновика
    features: z
      .object({
        items: z.array(serviceFeature(false)).max(EXPANDED_LIMITS.featuresMax),
        expected: z.array(serviceFeature(true)).max(50),
      })
      .strict()
      .optional(),
    // «Полезно знать» — весь набор по порядку; правила значения — запись (как у фактов)
    infoFacts: z
      .array(z.object({ key: z.enum(SERVICE_FACT_KEYS), value: z.string().trim().max(EXPANDED_LIMITS.infoValue).nullable() }).strict())
      .max(EXPANDED_LIMITS.infoMax)
      .optional(),
  })
  .strict()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), "Нечего менять");

/** Порядок промо расширенных услуг — весь список показанных (состав сверяет запись) */
export const expandedOrderSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(50) }).strict();

/** Общий заголовок промо-блока: надзаголовок можно оставить пустым, заголовок нужен */
export const expandedIntroSchema = z
  .object({
    label: showcaseText(EXPANDED_LIMITS.introLabel),
    heading: z.string().trim().min(1, "Укажите заголовок").max(EXPANDED_LIMITS.introHeading),
  })
  .strict();

/**
 * Блок «Ключевые услуги» с экрана «Страница „Услуги“»: `order` — все ключевые по порядку, `shown` — какие из них
 * показаны, `expectedShown` — показанные, какими их видел владелец. Состав, число и данные карточек проверяет
 * запись (lib/db/services.ts, setKeyBlock)
 */
export const keyBlockSchema = z
  .object({
    order: z.array(z.string().min(1).max(64)).max(500),
    shown: z.array(z.string().min(1).max(64)).max(50),
    expectedShown: z.array(z.string().min(1).max(64)).max(50),
  })
  .strict();

/**
 * «Услуги → На главной»: весь черновик экрана одной записью (lib/db/homeCare.ts, saveHomeCare): показ,
 * тексты, фото блока и состав с порядком и своим текстом пунктов; `expectedVersion` — версия строки, которую
 * видела вкладка. Пустой текст — «нет» (запись обрезает края). Число пунктов, повтор, существование и
 * доступность новых услуг, фото и версию проверяет запись; здесь — форма и длины.
 */
export const homeCareSchema = z
  .object({
    expectedVersion: z.string().max(64),
    enabled: z.boolean(),
    eyebrow: z.string().max(HOME_CARE_LIMITS.eyebrow * 2).nullable(),
    heading: z.string().max(HOME_CARE_LIMITS.heading * 2).nullable(),
    intro: z.string().max(HOME_CARE_LIMITS.intro * 2).nullable(),
    photo: z
      .object({ mediaId: z.number().int().positive(), alt: z.string().max(HOME_CARE_LIMITS.alt * 2).nullable() })
      .strict()
      .nullable(),
    items: z
      .array(z.object({ serviceId: z.string().min(1).max(64), teaser: z.string().max(HOME_CARE_LIMITS.teaser * 2).nullable(), hidden: z.boolean().optional() }).strict())
      .max(50),
  })
  .strict();

/**
 * «Чем заняться» → «На главной»: весь выбор одной записью (lib/db/homeLeisure.ts). Число мест (не больше трёх),
 * повторы и существование мест проверяет запись под блокировкой и отвечает причиной; здесь — только форма тела.
 */
export const homeLeisureSchema = z
  .object({
    expectedVersion: z.string().max(64),
    ids: z.array(z.string().min(1).max(64)).max(50),
  })
  .strict();

/** Порядок услуг в форме заявки — весь список */
export const serviceOrderSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(500) }).strict();

/**
 * Состав блока «Ключевые услуги» целиком (шаг C4): `ids` — новый состав по порядку, `expected` —
 * показанные ключевые, какими их видел владелец при открытии страницы (защита от устаревшей вкладки).
 * Число, повтор, существование и данные карточек проверяет запись (lib/db/services.ts)
 */
export const keyCompositionSchema = z
  .object({
    ids: z.array(z.string().min(1).max(64)).max(50),
    expected: z.array(z.string().min(1).max(64)).max(50),
  })
  .strict();

/**
 * Категория обычных услуг (шаг C5): своё название на сайте (пустое или null — по умолчанию) и
 * показ. Совпадение с названием другой категории проверяет запись (lib/db/serviceCategories.ts)
 */
export const serviceCategoryPatchSchema = z
  .object({
    name: z.string().trim().max(SERVICE_CATEGORY_NAME_MAX).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => patch.name !== undefined || patch.enabled !== undefined, "Нечего менять");

/** Порядок категорий на сайте — все ключи справочника (набор проверяет запись) */
export const serviceCategoryOrderSchema = z.object({ keys: z.array(z.enum(SERVICE_CATEGORY_KEYS)).max(50) }).strict();

/** Порядок показанных обычных услуг в категории — весь их список (состав сверяет запись) */
export const categoryServiceOrderSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(500) }).strict();

export const loginSchema = z.object({
  email: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});

/**
 * Наличие по категориям на даты (GET /api/availability/stay, задача 11). Срок, прошлое и
 * горизонт ручка проверяет тем же stayDatesBlocker, что и заявка.
 */
export const stayAvailabilityQuerySchema = z.object({ checkIn: dateString, checkOut: dateString });

/**
 * Запрос ближайших свободных дат (GET /api/availability/nearest). Браузер присылает только
 * даты, число гостей (если гость его указал) и, если нужно, категорию — всё остальное считает
 * сервер. Нет `guests` — состав неизвестен, вместимость не проверяется. Предел гостей тот же,
 * что у заявки; срок проверяет ручка тем же MAX_STAY_NIGHTS, что и quoteStay.
 */
export const nearestStaysQuerySchema = z
  .object({
    checkIn: dateString,
    checkOut: dateString,
    guests: z.coerce.number().int().min(1).max(50).optional(),
    roomId: z.string().min(1).max(64).optional(),
  })
  .refine((query) => query.checkIn < query.checkOut, { message: "Выезд должен быть позже заезда", path: ["checkOut"] });

/** Настройки формы заявки: одно изменение за запрос (предел номеров, режим услуг или показ категории) */
export const bookingFormSettingsSchema = z.union([
  z.object({ maxRooms: z.number().int().min(BOOKING_ROOMS_LIMIT.min).max(BOOKING_ROOMS_LIMIT.max) }).strict(),
  z.object({ mode: z.enum(BOOKING_FORM_MODES) }).strict(),
  z.object({ category: z.enum(SERVICE_CATEGORY_KEYS), shown: z.boolean() }).strict(),
]);
