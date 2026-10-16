import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";
import { hotelPointSchema, parseCoordinates } from "@/lib/hotelContactFields";
import { saveHotelPoint } from "@/lib/hotelContacts";

/**
 * «Сохранить точку» (и «Убрать точку») из админки: пишутся ТОЛЬКО координаты. Остальные поля строки не читаются и не
 * пишутся, поэтому несохранённая основная форма в браузере не затрагивается. Версия строки (updatedAt) та же, что у формы:
 * строку изменили после открытия экрана — 409 `stale`, ничего не пишется; в ответе успеха — новая версия, с которой экран
 * продолжает (она выросла только от этой записи, чужих изменений не скрывает).
 *
 * Порядок защит — как у загрузки изображений: вход, затем источник запроса (Origin этого сайта; поэтому POST, а не PUT:
 * браузер ставит Origin на POST сам), затем тело. Координаты проверяет parseCoordinates: обе числа, широта −90…90,
 * долгота −180…180; null — убрать точку.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  }

  const parsed = hotelPointSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const point = parseCoordinates(parsed.data.coordinates);
  if (!point.ok) {
    return NextResponse.json({ error: "invalid_fields", fields: { coordinates: point.error } }, { status: 400 });
  }

  const result = saveHotelPoint(point.value, parsed.data.updatedAt);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.error === "stale" ? 409 : 404 });
  }
  return NextResponse.json({ updatedAt: result.updatedAt, coordinates: result.coordinates });
}
