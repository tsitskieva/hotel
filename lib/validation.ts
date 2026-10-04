import { z } from "zod";
import { siteConfig } from "@/config/site.config";
import { parseGuestPhone } from "@/lib/phone";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import { ADMIN_CREATE_STATUSES, BOOKING_STATUSES } from "@/lib/bookingLifecycle";
import { AMENITY_NAME_MAX, ROOM_AMENITY_GROUP_KEYS } from "@/lib/roomAmenityGroups";
import { ROOM_FEATURE_LIMITS, ROOM_LIMITS } from "@/lib/roomCategoryFields";
import { CARD_STATUSES, SERVICE_LIMITS, SERVICE_UNITS } from "@/lib/serviceFields";
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "@/lib/slug";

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

const internalNote = z.string().trim().max(2000, "Заметка длиннее 2000 символов");

/** Ручное создание брони администратором: звонок или гость без записи */
export const adminBookingCreateSchema = bookingInputSchema.extend({
  status: z.enum(ADMIN_CREATE_STATUSES),
  internalNote: internalNote.default(""),
});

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
    area: z
      .number()
      .gt(0, "Площадь больше нуля")
      .max(ROOM_LIMITS.area)
      .refine((value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9, "Не больше одного знака после запятой")
      .nullable()
      .optional(),
    layoutLabel: roomText(40),
    layoutDetail: roomText(80),
    description: roomText(500),
    tagline: roomText(200),
    contextLabel: roomText(60),
    highlight: roomText(120),
    signatureValue: roomText(60),
    signatureLabel: roomText(60),
    keyFeatures: z
      .array(z.string().trim().max(40, "Не длиннее 40 символов"))
      .transform((items) => items.filter((item) => item !== ""))
      .refine((items) => items.length <= ROOM_LIMITS.keyFeatures, `Не больше ${ROOM_LIMITS.keyFeatures}`)
      .optional(),
    storyHeading: roomText(120),
    longDescription: roomText(2000),
    additionalNote: roomText(1000),
    /** Выбранные удобства каталога — весь набор (задача 20, этап 7) */
    amenityIds: amenityIds.optional(),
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

export const roomCategoryOrderSchema = z.object({
  list: z.enum(["admin", "recommended"]),
  ids: z.array(z.string().min(1).max(64)).max(500),
});

const serviceName = z.string().trim().min(1, "Укажите название").max(SERVICE_LIMITS.name);
const serviceDescription = z.string().trim().max(SERVICE_LIMITS.description, `Описание длиннее ${SERVICE_LIMITS.description} символов`);
const servicePrice = z.number().int().min(0, "Цена не может быть отрицательной").max(SERVICE_LIMITS.price);
const serviceUnit = z.enum(SERVICE_UNITS);

/** Новая услуга (этап 9): создаётся выключенной — не предлагается и не показывается */
export const serviceCreateSchema = z
  .object({ name: serviceName, description: serviceDescription.default(""), price: servicePrice, unit: serviceUnit })
  .strict();

/** Текст витрины: обрезан по краям, пустой — «нет» (null) */
const showcaseText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value === null || value === "" ? null : value));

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
    featured: z.boolean().optional(),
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
  })
  .strict()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), "Нечего менять");

/** Порядок услуг в форме заявки — весь список */
export const serviceOrderSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(500) }).strict();

/** Порядок «Ключевых услуг» — весь блок: `service:<id>` или `amenity:<id>` */
export const featuredOrderSchema = z
  .object({ keys: z.array(z.string().regex(/^(service:.{1,64}|amenity:\d{1,12})$/)).max(500) })
  .strict();

export const loginSchema = z.object({
  email: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});

/**
 * Запрос ближайших свободных дат (GET /api/availability/nearest). Браузер присылает только
 * даты, число гостей и, если нужно, категорию — всё остальное считает сервер. Предел гостей тот
 * же, что у заявки; срок проверяет ручка тем же MAX_STAY_NIGHTS, что и quoteStay.
 */
export const nearestStaysQuerySchema = z
  .object({
    checkIn: dateString,
    checkOut: dateString,
    guests: z.coerce.number().int().min(1).max(50),
    roomId: z.string().min(1).max(64).optional(),
  })
  .refine((query) => query.checkIn < query.checkOut, { message: "Выезд должен быть позже заезда", path: ["checkOut"] });
