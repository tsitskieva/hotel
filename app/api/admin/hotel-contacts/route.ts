import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { checkHotelContacts, hotelContactsEditSchema } from "@/lib/hotelContactFields";
import { getHotelContactsForAdmin, saveHotelContacts } from "@/lib/hotelContacts";

/**
 * Сохранение контактов, адреса и точки отеля на карте из админки: весь набор разом, одной записью
 * (лишний ключ — 400). Адрес и точка — независимые поля: ни одно не меняет другое. Тело читается
 * и проверяется до обращения к базе; запись
 * сверяет версию формы (updatedAt): строку изменили после открытия формы — 409 `stale`, ничего не
 * пишется. После записи сайт обновляется сам (saveHotelContacts, lib/hotelContacts.ts).
 */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = hotelContactsEditSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const { updatedAt, ...fields } = parsed.data;
  const checked = checkHotelContacts(fields);
  if (!checked.ok) {
    return NextResponse.json({ error: "invalid_fields", fields: checked.errors }, { status: 400 });
  }

  const result = saveHotelContacts(checked.value, updatedAt);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.error === "stale" ? 409 : 404 });
  }
  return NextResponse.json(getHotelContactsForAdmin());
}
