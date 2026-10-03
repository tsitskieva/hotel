import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { createRoomCategoryDraft, getRoomCategoryForAdmin } from "@/lib/db/rooms";
import { roomCategoryCreateSchema } from "@/lib/validation";

/** «Добавить категорию»: черновик по одному названию, остальное заполняется постепенно */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = roomCategoryCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const { id } = createRoomCategoryDraft(parsed.data.name);
  return NextResponse.json({ category: getRoomCategoryForAdmin(id) }, { status: 201 });
}
