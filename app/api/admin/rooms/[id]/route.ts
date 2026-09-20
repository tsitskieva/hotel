import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { saveRoomOverride } from "@/lib/db/rooms";
import { getRoomById } from "@/lib/rooms";
import { roomOverrideSchema } from "@/lib/validation";

/**
 * Меняются только цена, описание и продаётся ли номер. Фото, вместимость, количество номеров и
 * удобства — структура из config/site.config.ts, через админку их не трогают: это данные реskin'а
 * под конкретный отель, а не ежедневная работа.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!getRoomById(id)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const parsed = roomOverrideSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  saveRoomOverride(id, parsed.data);
  return NextResponse.json({ room: getRoomById(id) });
}
