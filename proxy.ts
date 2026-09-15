import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME, verifySession } from "@/lib/auth/session";

/**
 * Быстрый оптимистичный чек авторизации перед рендером /admin/**. Не единственная защита:
 * каждый app/api/admin/** роут и серверный компонент дополнительно проверяет сессию сам
 * через lib/auth/requireSession.ts (proxy — это UX-редирект, не Data Access Layer).
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isLoginPage = pathname === "/admin/login";

  const session = verifySession(request.cookies.get(SESSION_COOKIE_NAME)?.value);

  if (!session && !isLoginPage) {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }

  if (session && isLoginPage) {
    return NextResponse.redirect(new URL("/admin", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*"],
};
