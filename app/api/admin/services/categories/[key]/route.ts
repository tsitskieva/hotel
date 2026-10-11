import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { updateServiceCategory } from "@/lib/db/serviceCategories";
import { serviceCategoryPatchSchema } from "@/lib/validation";

/** Название и показ системной категории на сайте (шаг C5). Услуги категории не меняются */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { key } = await params;
  const parsed = serviceCategoryPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = updateServiceCategory(key, parsed.data);
  if (!result.ok) {
    const { ok, ...body } = result;
    void ok;
    return NextResponse.json(body, { status: result.error === "not_found" ? 404 : 400 });
  }
  return NextResponse.json({ ok: true });
}
