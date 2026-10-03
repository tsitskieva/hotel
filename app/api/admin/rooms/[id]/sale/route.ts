import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { getRoomCategoryForAdmin, setRoomCategorySale } from "@/lib/db/rooms";
import { roomCategorySaleSchema } from "@/lib/validation";

/** Снять опубликованную категорию с продажи или вернуть в продажу. Записи не меняются */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = roomCategorySaleSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = setRoomCategorySale(id, parsed.data.isActive);
  if (result === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (result === "draft") return NextResponse.json({ error: "draft" }, { status: 409 });
  return NextResponse.json({ category: getRoomCategoryForAdmin(id) });
}
