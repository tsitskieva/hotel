import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { reorderServiceCategories } from "@/lib/db/serviceCategories";
import { serviceCategoryOrderSchema } from "@/lib/validation";

/** Порядок категорий списка «Ещё для вашего комфорта» на сайте — все категории разом (шаг C5) */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = serviceCategoryOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  if (reorderServiceCategories(parsed.data.keys) === "invalid") {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
