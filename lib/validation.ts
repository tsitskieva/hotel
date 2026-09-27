import { z } from "zod";
import { siteConfig } from "@/config/site.config";
import { parseGuestPhone } from "@/lib/phone";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import { ADMIN_CREATE_STATUSES, BOOKING_STATUSES } from "@/lib/bookingLifecycle";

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

/**
 * Правка типа номера в админке. null в цене или описании — «вернуть значение из конфига»:
 * структура номера остаётся в config/site.config.ts, база хранит только отличия.
 */
export const roomOverrideSchema = z.object({
  pricePerNight: z.number().int().min(0, "Цена не может быть отрицательной").max(10_000_000).nullable(),
  description: z.string().trim().max(500, "Описание длиннее 500 символов").nullable(),
  isActive: z.boolean(),
});

const serviceFields = {
  name: z.string().trim().min(1, "Укажите название").max(120),
  description: z.string().trim().max(500, "Описание длиннее 500 символов").default(""),
  price: z.number().int().min(0, "Цена не может быть отрицательной").max(10_000_000),
  unit: z.enum(["once", "per_night", "per_person", "per_person_per_night"]),
};

export const serviceCreateSchema = z.object(serviceFields);

/** Одно действие за запрос: правка данных услуги либо снятие с предложения и возврат */
export const servicePatchSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("details"), ...serviceFields }),
  z.object({ type: z.literal("active"), isActive: z.boolean() }),
]);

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
