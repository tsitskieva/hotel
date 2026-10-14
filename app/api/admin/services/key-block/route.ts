import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { setKeyBlock } from "@/lib/db/services";
import { keyBlockSchema } from "@/lib/validation";

/**
 * Блок «Ключевые услуги» с экрана «Страница „Услуги“»: полный порядок всех ключевых и подмножество показанных
 * — одной операцией (lib/db/services.ts, setKeyBlock). Тело читается до обращения к базе. Показанные изменились с
 * открытия страницы — 409 `stale`; недопустимый состав — 400 с причиной; отказ ничего не пишет.
 */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = keyBlockSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = setKeyBlock(parsed.data.order, parsed.data.shown, parsed.data.expectedShown);
  if (!result.ok) {
    const { ok, ...body } = result;
    void ok;
    return NextResponse.json(body, { status: result.error === "stale" ? 409 : 400 });
  }
  return NextResponse.json({ ok: true });
}
