import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { getServiceById, setServiceActive, updateService } from "@/lib/db/services";
import { servicePatchSchema } from "@/lib/validation";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!getServiceById(id)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const parsed = servicePatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const action = parsed.data;
  // Услуга не удаляется физически: на неё ссылаются upsell_ids уже созданных броней,
  // и их суммы должны оставаться объяснимыми.
  const service =
    action.type === "active"
      ? setServiceActive(id, action.isActive)
      : updateService(id, {
          name: action.name,
          description: action.description,
          price: action.price,
          unit: action.unit,
        });

  return NextResponse.json({ service });
}
