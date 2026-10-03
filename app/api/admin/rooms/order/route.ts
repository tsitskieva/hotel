import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { reorderRoomCategories } from "@/lib/db/rooms";
import { roomCategoryOrderSchema } from "@/lib/validation";

/**
 * Новый порядок целиком: «Порядок в списке» (list: admin) или «Приоритет в рекомендациях»
 * (list: recommended). Состав списка изменился с момента открытия страницы — отказ.
 */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = roomCategoryOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  if (reorderRoomCategories(parsed.data.list, parsed.data.ids) === "stale") {
    return NextResponse.json({ error: "stale" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
