import { NextResponse } from "next/server";
import type { DepartmentContactsWrite } from "@/lib/db/hotelDepartmentContacts";

/**
 * Ответ ручек контактов подразделений (app/api/admin/hotel-department-contacts/**). Успех — актуальный
 * список и версия; отказ — код ошибки и тоже актуальный список и версия: редактор показывает правду и при
 * этом не теряет введённого. Статусы: 400 — поля, 404 — контакта нет, 409 — устарело, предел, используется.
 */
export function departmentContactsResponse(result: DepartmentContactsWrite, successStatus = 200): NextResponse {
  if (result.ok) {
    return NextResponse.json({ id: result.id ?? null, contacts: result.contacts, version: result.version }, { status: successStatus });
  }
  const { ok: _ok, ...body } = result;
  void _ok;
  const status = result.error === "invalid_fields" ? 400 : result.error === "not_found" ? 404 : 409;
  return NextResponse.json(body, { status });
}

/** Адрес вида /…/12 → 12; всё остальное — null */
export function departmentContactId(raw: string): number | null {
  return /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null;
}
