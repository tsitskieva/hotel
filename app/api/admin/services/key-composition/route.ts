import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { setKeyComposition } from "@/lib/db/services";
import { keyCompositionSchema } from "@/lib/validation";

/**
 * Состав и порядок блока «Ключевые услуги» целиком — одной операцией (шаг C4). Тело читается до
 * обращения к базе: проверка и запись идут одним синхронным куском (lib/db/services.ts). Состав
 * изменился с открытия страницы — 409 `stale`; недопустимый состав — 400 с причиной.
 */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = keyCompositionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = setKeyComposition(parsed.data.ids, parsed.data.expected);
  if (!result.ok) {
    const { ok, ...body } = result;
    void ok;
    return NextResponse.json(body, { status: result.error === "stale" ? 409 : 400 });
  }
  return NextResponse.json({ ok: true });
}
