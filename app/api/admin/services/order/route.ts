import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { reorderServices } from "@/lib/db/services";
import { serviceOrderSchema } from "@/lib/validation";

/** Порядок услуг в форме заявки — весь список. Состав изменился с момента открытия страницы — отказ */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = serviceOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  if (reorderServices(parsed.data.ids) === "stale") {
    return NextResponse.json({ error: "stale" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
