import { z } from "zod";

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате ГГГГ-ММ-ДД");

export const bookingInputSchema = z.object({
  roomId: z.string().min(1),
  checkIn: dateString,
  checkOut: dateString,
  guests: z.number().int().min(1).max(50),
  upsellIds: z.array(z.string()).default([]),
  guestName: z.string().trim().min(1, "Укажите имя").max(200),
  contactType: z.enum(["phone", "telegram"]),
  contact: z.string().trim().min(1, "Укажите телефон или Telegram").max(200),
});

export type BookingInputParsed = z.infer<typeof bookingInputSchema>;

export const statusUpdateSchema = z.object({
  status: z.enum(["confirmed", "pending", "cancelled"]),
});

export const loginSchema = z.object({
  email: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});
