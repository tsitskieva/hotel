import { z } from "zod";
import { DEPARTMENT_CONTACTS_MAX, DEPARTMENT_CONTACT_LIMITS } from "@/lib/departmentContactLimits";
import { parseHotelEmail, parseHotelPhone } from "@/lib/hotelContactFields";

/**
 * Проверка и приведение полей контакта подразделения (таблица hotel_department_contacts). Без базы:
 * правило одно для записи (lib/db/hotelDepartmentContacts.ts) и ручек админки; редактор в браузере берёт
 * только пределы (lib/departmentContactLimits.ts). Телефон и почта разбираются теми же правилами, что основные контакты отеля
 * (lib/hotelContactFields.ts), поэтому номер выглядит везде одинаково.
 */

export { DEPARTMENT_CONTACTS_MAX, DEPARTMENT_CONTACT_LIMITS };

/** Поле, к которому относится ошибка; `channel` — «нет ни телефона, ни почты» */
export type DepartmentContactField = "name" | "phone" | "email" | "hours" | "channel";

/** Значения контакта после проверки: пустое необязательное — null */
export interface DepartmentContactValue {
  name: string;
  phone: string | null;
  email: string | null;
  hours: string | null;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export const NEED_CHANNEL_ERROR = "Укажите телефон или почту — хотя бы один способ связи";

export function parseDepartmentName(input: string): Parsed<string> {
  const value = input.trim();
  if (!value) return { ok: false, error: "Укажите название подразделения" };
  if (value.length > DEPARTMENT_CONTACT_LIMITS.name) {
    return { ok: false, error: `Не длиннее ${DEPARTMENT_CONTACT_LIMITS.name} символов` };
  }
  return { ok: true, value };
}

export function parseDepartmentPhone(input: string): Parsed<string | null> {
  if (!input.trim()) return { ok: true, value: null };
  return parseHotelPhone(input);
}

export function parseDepartmentEmail(input: string): Parsed<string | null> {
  if (!input.trim()) return { ok: true, value: null };
  return parseHotelEmail(input);
}

/** Часы работы — свободный текст; расписанием не служат. Переводы строк и повторные пробелы схлопываются */
export function parseDepartmentHours(input: string): Parsed<string | null> {
  const value = input.replace(/\s+/g, " ").trim();
  if (!value) return { ok: true, value: null };
  if (value.length > DEPARTMENT_CONTACT_LIMITS.hours) {
    return { ok: false, error: `Не длиннее ${DEPARTMENT_CONTACT_LIMITS.hours} символов` };
  }
  return { ok: true, value };
}

export type DepartmentContactCheck =
  | { ok: true; value: DepartmentContactValue }
  | { ok: false; errors: Partial<Record<DepartmentContactField, string>> };

export interface DepartmentContactInput {
  name: string;
  phone: string;
  email: string;
  hours: string;
}

/** Проверить все поля разом: ошибки — по полям, значение — только если ошибок нет */
export function checkDepartmentContact(input: DepartmentContactInput): DepartmentContactCheck {
  const name = parseDepartmentName(input.name);
  const phone = parseDepartmentPhone(input.phone);
  const email = parseDepartmentEmail(input.email);
  const hours = parseDepartmentHours(input.hours);

  const errors: Partial<Record<DepartmentContactField, string>> = {};
  if (!name.ok) errors.name = name.error;
  if (!phone.ok) errors.phone = phone.error;
  if (!email.ok) errors.email = email.error;
  if (!hours.ok) errors.hours = hours.error;
  // «Нужен канал» — только когда оба поля пусты: неверный номер уже назван своей ошибкой
  if (phone.ok && email.ok && phone.value === null && email.value === null) errors.channel = NEED_CHANNEL_ERROR;
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      name: (name as { value: string }).value,
      phone: (phone as { value: string | null }).value,
      email: (email as { value: string | null }).value,
      hours: (hours as { value: string | null }).value,
    },
  };
}

/** Частичная правка: проверяются только присланные поля; правило «нужен канал» — по итоговой записи (запись) */
export type DepartmentContactPatchCheck =
  | { ok: true; value: Partial<DepartmentContactValue> }
  | { ok: false; errors: Partial<Record<DepartmentContactField, string>> };

export function checkDepartmentContactPatch(input: Partial<DepartmentContactInput>): DepartmentContactPatchCheck {
  const value: Partial<DepartmentContactValue> = {};
  const errors: Partial<Record<DepartmentContactField, string>> = {};
  const take = <K extends "name" | "phone" | "email" | "hours">(
    key: K,
    parse: (raw: string) => Parsed<DepartmentContactValue[K]>
  ) => {
    const raw = input[key];
    if (raw === undefined) return;
    const parsed = parse(raw);
    if (parsed.ok) value[key] = parsed.value;
    else errors[key] = parsed.error;
  };
  take("name", parseDepartmentName);
  take("phone", parseDepartmentPhone);
  take("email", parseDepartmentEmail);
  take("hours", parseDepartmentHours);
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value };
}

const text = z.string().max(DEPARTMENT_CONTACT_LIMITS.input);
/** Версия списка — строка из `hotel_department_contacts_state` */
const version = z.string().min(1).max(20);

/** Тела запросов админки: ровно эти поля, лишний ключ отклоняется целиком */
export const departmentContactCreateSchema = z.strictObject({
  version,
  name: text,
  phone: text,
  email: text,
  hours: text,
});

export const departmentContactPatchSchema = z.strictObject({
  version,
  name: text.optional(),
  phone: text.optional(),
  email: text.optional(),
  hours: text.optional(),
});

export const departmentContactDeleteSchema = z.strictObject({ version });

export const departmentContactOrderSchema = z.strictObject({
  version,
  ids: z.array(z.number().int().positive()).max(DEPARTMENT_CONTACTS_MAX),
});
