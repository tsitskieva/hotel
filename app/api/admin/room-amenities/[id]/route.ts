import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { deleteAmenity, updateAmenity } from "@/lib/db/amenities";
import { amenityPatchSchema } from "@/lib/validation";

function amenityId(raw: string): number | null {
  return /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null;
}

/** Переименовать или перенести в другую группу — сразу во всех категориях, где удобство выбрано */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const id = amenityId((await params).id);
  const parsed = amenityPatchSchema.safeParse(await request.json().catch(() => null));
  if (id === null) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = updateAmenity(id, parsed.data);
  if (!result.ok) {
    const { error, ...details } = result;
    return NextResponse.json({ error, ...details }, { status: error === "not_found" ? 404 : 409 });
  }
  return NextResponse.json({ amenity: result.amenity });
}

/** Удалить можно только удобство, не выбранное ни в одной категории; иначе — список категорий */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const id = amenityId((await params).id);
  if (id === null) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const result = deleteAmenity(id);
  if (!result.ok) {
    const { error, ...details } = result;
    return NextResponse.json({ error, ...details }, { status: error === "not_found" ? 404 : 409 });
  }
  return NextResponse.json({ ok: true });
}
