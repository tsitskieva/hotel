import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { reorderExpanded } from "@/lib/db/services";
import { expandedOrderSchema } from "@/lib/validation";

/**
 * Порядок промо расширенных услуг на странице «Услуги» (C8) — весь список показанных. Не зависит
 * от порядка заявки, ключевых и обычных. Состав изменился с момента открытия страницы — 409 `stale`
 */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = expandedOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  if (reorderExpanded(parsed.data.ids) === "stale") {
    return NextResponse.json({ error: "stale" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
