import { NextRequest, NextResponse } from "next/server";
import { failure, guardWrite, storageFailure } from "@/lib/documentApi";
import { isBreakfastEnabled, saveRestaurantHours } from "@/lib/restaurant";
import { hoursSaveSchema } from "@/lib/restaurantApi";

/**
 * Сохранение часов работы ресторана и завтрака из админки — ОБА поля одним черновиком, одним явным «Сохранить». Порядок защит — как у
 * остальных ручек админки: вход (401) → источник запроса, Origin этого сайта (403; поэтому POST) → тело (лишний ключ — 400). Запись —
 * одна транзакция с версией: устарел экран — 409 `stale`, в ответе актуальные значения и версия, введённый черновик остаётся в
 * браузере; слишком длинный текст — 400 `invalid_fields` (ничего не записано).
 *
 * Часы завтрака принимаются, только если студия включила завтрак (config/restaurant.config.ts): иначе 400. Не переданное поле не меняется.
 */
export async function POST(request: NextRequest) {
  const denied = await guardWrite(request);
  if (denied) return denied;

  const parsed = hoursSaveSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);
  const { version, restaurant, breakfast } = parsed.data;
  if (breakfast !== undefined && !isBreakfastEnabled()) return failure("breakfast_disabled", 400);

  try {
    const result = saveRestaurantHours({ restaurant, ...(breakfast !== undefined ? { breakfast } : {}) }, version);
    if (!result.ok) {
      const { ok: _ok, ...body } = result;
      void _ok;
      return NextResponse.json(body, { status: result.error === "stale" ? 409 : 400 });
    }
    return NextResponse.json({ restaurant: result.restaurant, breakfast: result.breakfast, version: result.version });
  } catch (error) {
    return storageFailure(error);
  }
}
