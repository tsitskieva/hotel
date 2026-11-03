import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";

/**
 * Общее для ручек /api/admin/legal-documents/**, /api/admin/legal-details и меню ресторана: вход, источник запроса и вид
 * ответа с отказом. Ручки с изменением вызывают `guardWrite` первым делом — чужой запрос не занимает
 * ни слот загрузки, ни чтение тела.
 */

/** null — можно продолжать; иначе готовый ответ: 401 без входа, 403 без своего Origin */
export async function guardWrite(request: NextRequest): Promise<NextResponse | null> {
  if (!(await requireSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isSameOrigin(request)) return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  return null;
}

export const failure = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status });

/** Версия из query (`?revision=3`); не целое неотрицательное — null */
export function revisionParam(request: NextRequest): number | null {
  const raw = request.nextUrl.searchParams.get("revision");
  return raw !== null && /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

/** Сбой записи в базу (диск, блокировка): транзакция уже откатилась, прежние данные целы */
export function storageFailure(error: unknown): NextResponse {
  console.error("[documents] ошибка записи:", error);
  return failure("storage_error", 500, { message: "Не удалось сохранить. Прежние данные не изменены. Повторите позже; если ошибка повторяется, сообщите разработчику." });
}
