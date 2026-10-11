import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { reorderCategoryServices } from "@/lib/db/services";
import { isServiceCategoryKey } from "@/lib/serviceCategories";
import { categoryServiceOrderSchema } from "@/lib/validation";

/**
 * Порядок показанных обычных услуг внутри категории (шаг C5) — весь их список. Состав изменился с
 * открытия страницы — 409 `stale`. Тело читается до обращения к базе.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { key } = await params;
  const parsed = categoryServiceOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }
  if (!isServiceCategoryKey(key)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (reorderCategoryServices(key, parsed.data.ids) === "stale") {
    return NextResponse.json({ error: "stale" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
