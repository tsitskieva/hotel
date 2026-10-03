import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { reorderAmenityGroup } from "@/lib/db/amenities";
import { amenityOrderSchema } from "@/lib/validation";

/** Новый порядок удобств одной группы целиком. Состав группы изменился — отказ */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = amenityOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  if (reorderAmenityGroup(parsed.data.group, parsed.data.ids) === "stale") {
    return NextResponse.json({ error: "stale" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
