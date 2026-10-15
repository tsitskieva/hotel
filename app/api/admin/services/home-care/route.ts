import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { saveHomeCare } from "@/lib/db/homeCare";
import { homeCareSchema } from "@/lib/validation";

/**
 * «Услуги → На главной»: весь черновик экрана одной записью (lib/db/homeCare.ts, saveHomeCare).
 * Тело читается до обращения к базе. Версия устарела (другая вкладка) — 409 `stale`; недопустимый
 * состав, текст или фото — 400 с причиной; отказ ничего не пишет. Услуги и заявку запись не трогает.
 */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = homeCareSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const { expectedVersion, ...input } = parsed.data;
  const result = saveHomeCare(input, expectedVersion);
  if (!result.ok) {
    const { ok, ...body } = result;
    void ok;
    return NextResponse.json(body, { status: result.error === "stale" ? 409 : 400 });
  }
  return NextResponse.json({ ok: true, version: result.version });
}
