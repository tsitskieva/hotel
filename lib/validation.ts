import { z } from "zod";
import { ADMIN_CREATE_STATUSES, BOOKING_STATUSES } from "@/lib/bookingLifecycle";

/** ГГГГ-ММ-ДД и существующая календарная дата: «2026-02-30» не пройдёт */
const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате ГГГГ-ММ-ДД")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Такой даты нет");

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
  contactType: z.enum(["phone", "telegram"]),
  contact: z.string().trim().min(1, "Укажите телефон или Telegram").max(200),
});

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
]);

/** Заметка о госте — единственное, что меняется в карточке гостя: контакты берутся из броней */
export const guestNotesSchema = z.object({
  notes: z.string().trim().max(2000, "Заметка длиннее 2000 символов"),
});

export const loginSchema = z.object({
  email: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});
