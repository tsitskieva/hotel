import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { departmentContactsResponse } from "@/lib/departmentContactApi";
import { checkDepartmentContact, departmentContactCreateSchema } from "@/lib/departmentContactFields";
import { saveNewDepartmentContact } from "@/lib/hotelDepartmentContacts";

/**
 * Добавить контакт подразделения (в конец списка). Тело — ровно поля формы и версия списка, с которой открыт
 * экран; лишний ключ — 400. Предел пяти, устаревшая версия и правила полей проверяет запись
 * (lib/db/hotelDepartmentContacts.ts) в одной транзакции.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = departmentContactCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const { version, ...fields } = parsed.data;
  const checked = checkDepartmentContact(fields);
  if (!checked.ok) return NextResponse.json({ error: "invalid_fields", fields: checked.errors }, { status: 400 });

  return departmentContactsResponse(saveNewDepartmentContact(checked.value, version), 201);
}
