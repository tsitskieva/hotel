import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { checkHotelContactsEdit, hotelContactsEditSchema } from "@/lib/hotelContactFields";
import { getHotelContactsForAdmin, saveHotelContacts } from "@/lib/hotelContacts";

/**
 * Сохранение контактов и адреса отеля из админки: поля основной формы одной записью (лишний ключ — 400, в том числе
 * координаты, район и страница ВКонтакте: точку ставит отдельное действие `/api/admin/hotel-contacts/point`, соцсети — свой
 * список). Тело читается и проверяется до обращения к базе; запись сверяет версию формы (updatedAt): строку изменили
 * после открытия формы (другая вкладка, сохранение точки) — 409 `stale`, ничего не пишется. Точка, район и прежнее поле VK
 * записью не затрагиваются. После записи сайт обновляется сам (saveHotelContacts, lib/hotelContacts.ts).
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
  const checked = checkHotelContactsEdit(fields);
  if (!checked.ok) {
    return NextResponse.json({ error: "invalid_fields", fields: checked.errors }, { status: 400 });
  }

  const result = saveHotelContacts(checked.value, updatedAt);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.error === "stale" ? 409 : 404 });
  }
  return NextResponse.json(getHotelContactsForAdmin());
}
