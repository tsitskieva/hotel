import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { getExpandedIntro, setExpandedIntro } from "@/lib/db/services";
import { expandedIntroSchema } from "@/lib/validation";

/**
 * Общий заголовок промо-блока расширенных услуг (C8): надзаголовок и заголовок, одни на все услуги.
 * Сайт показывает их, когда опубликовано несколько расширенных
 */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = expandedIntroSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  setExpandedIntro(parsed.data);
  return NextResponse.json({ intro: getExpandedIntro() });
}
