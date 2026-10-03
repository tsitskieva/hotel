import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { NoRoomBaselineError, saveRoomCore } from "@/lib/db/rooms";
import { getRoomById } from "@/lib/rooms";
import { roomOverrideSchema } from "@/lib/validation";

/**
 * Меняются только цена, описание и продаётся ли номер — пишутся в room_categories (с зеркалом
 * для отката, lib/db/rooms.ts). Остальные поля категории в этой форме не редактируются.
 * null в цене или описании — вернуть исходное значение, зафиксированное при переключении на базу.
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

  try {
    if (!saveRoomCore(id, parsed.data)) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
  } catch (error) {
    if (error instanceof NoRoomBaselineError) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    throw error;
  }
  return NextResponse.json({ room: getRoomById(id) });
}
