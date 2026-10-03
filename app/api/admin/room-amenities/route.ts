import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { createAmenity } from "@/lib/db/amenities";
import { amenityCreateSchema } from "@/lib/validation";

/**
 * Новое удобство каталога (задача 20, этап 7) — в конец своей группы. Название без учёта
 * регистра и пробелов по краям уникально: проверка и запись — одна транзакция (lib/db/amenities.ts).
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = amenityCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = createAmenity(parsed.data);
  if (!result.ok) {
    const { error, ...details } = result;
    return NextResponse.json({ error, ...details }, { status: 409 });
  }
  return NextResponse.json({ amenity: result.amenity }, { status: 201 });
}
