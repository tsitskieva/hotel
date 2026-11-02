import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";
import { getBookingFormSettings, setBookingFormCategoryShown, setBookingFormMode, setMaxRoomsPerRequest } from "@/lib/db/bookingFormSettings";
import { bookingFormSettingsSchema } from "@/lib/validation";

/**
 * Настройки формы заявки («Услуги» → «Форма заявки»): предел номеров, режим показа услуг, показ категории — одно
 * изменение за запрос. Вход → Origin → строгое тело; ответ — сохранённые настройки.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isSameOrigin(request)) return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });

  const parsed = bookingFormSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const change = parsed.data;
  if ("maxRooms" in change) setMaxRoomsPerRequest(change.maxRooms);
  else if ("mode" in change) setBookingFormMode(change.mode);
  else setBookingFormCategoryShown(change.category, change.shown);

  return NextResponse.json({ ok: true, settings: getBookingFormSettings() });
}
