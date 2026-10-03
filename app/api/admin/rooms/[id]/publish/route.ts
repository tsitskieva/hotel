import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { getRoomCategoryForAdmin, publishRoomCategory } from "@/lib/db/rooms";

/** Первая публикация черновика: сразу в продаже; не хватает обязательных полей — их список */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const result = publishRoomCategory(id);
  if (!result.ok) {
    const { error, ...details } = result;
    const status = error === "not_found" ? 404 : error === "required_missing" ? 400 : 409;
    return NextResponse.json({ error, ...details }, { status });
  }
  return NextResponse.json({ category: getRoomCategoryForAdmin(id) });
}
