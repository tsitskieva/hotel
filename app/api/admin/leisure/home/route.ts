import { NextRequest, NextResponse } from "next/server";
import { saveHomeLeisure } from "@/lib/db/homeLeisure";
import { guardAdminWrite } from "@/lib/leisureApi";
import { homeLeisureSchema } from "@/lib/validation";

/**
 * «Чем заняться» → «На главной»: весь выбор объектов одной записью (lib/db/homeLeisure.ts, saveHomeLeisure). Без сессии — 401,
 * чужой Origin — 403. Тело читается до обращения к базе. Версия устарела (другая вкладка, в том числе вернувшая прежний состав) —
 * 409 `stale`; больше трёх, повтор, неизвестный или скрытый новый объект — 400 с причиной; отказ ничего не пишет. Содержимое
 * объектов и каталог запись не трогает.
 */
export async function PUT(request: NextRequest) {
  const denied = await guardAdminWrite(request);
  if (denied) return denied;

  const parsed = homeLeisureSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });

  const result = saveHomeLeisure(parsed.data.ids, parsed.data.expectedVersion);
  if (!result.ok) {
    const { ok, ...body } = result;
    void ok;
    return NextResponse.json(body, { status: result.error === "stale" ? 409 : 400 });
  }
  return NextResponse.json({ ok: true, version: result.version });
}
