import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { deleteRoomCategory, getRoomCategoryForAdmin, updateRoomCategory } from "@/lib/db/rooms";
import { roomCategoryPatchSchema } from "@/lib/validation";

/**
 * Правка категории номера (задача 20, этап 6): только присланные поля. Тело читается до
 * обращения к базе: проверка записей и запись идут одним синхронным куском (lib/db/rooms.ts).
 * Фото (C7): `media` с `expected` — несовпадение с базой это 409 `media_conflict` без записи (в
 * ответе `current` — актуальный список); остальные отказы по фото — 400.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = roomCategoryPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = updateRoomCategory(id, parsed.data);
  if (!result.ok) {
    const { error, ...details } = result;
    const status =
      error === "not_found"
        ? 404
        : error === "slug_locked" ||
            error === "required_missing" ||
            error === "feature_incomplete" ||
            error === "card_specs_invalid" ||
            error === "media_missing" ||
            error === "media_trashed" ||
            error === "media_duplicate" ||
            error === "media_too_many"
          ? 400
          : 409;
    return NextResponse.json({ error, ...details }, { status });
  }
  return NextResponse.json({ category: getRoomCategoryForAdmin(id) });
}

/** Удаление — только без истории броней; иначе категорию снимают с продажи */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const result = deleteRoomCategory(id);
  if (result === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (result === "has_history") return NextResponse.json({ error: "has_history" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
