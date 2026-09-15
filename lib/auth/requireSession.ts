import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, verifySession, type SessionPayload } from "@/lib/auth/session";

/** Читает и проверяет cookie сессии. Возвращает null, если гость не авторизован. */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  return verifySession(store.get(SESSION_COOKIE_NAME)?.value);
}

/**
 * Для API-роутов /api/admin/**: proxy.ts уже отсекает неавторизованных на уровне навигации,
 * но это быстрый оптимистичный чек, а не единственная защита — каждый роут дополнительно
 * проверяет сессию сам (Data Access Layer, не полагаемся только на proxy).
 */
export async function requireSession(): Promise<SessionPayload | null> {
  return getSession();
}
