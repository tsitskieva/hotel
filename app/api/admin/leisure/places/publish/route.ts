import { NextRequest, NextResponse } from "next/server";
import { failureResponse, guardAdminWrite, placePublishSchema } from "@/lib/leisureApi";
import { saveLeisurePublished } from "@/lib/leisurePlaces";

/**
 * Показ объектов каталога на сайте — один или несколько, одной записью. Версия любого объекта устарела — 409 `stale`; публикация, в
 * которой есть неполный объект, — 400 `incomplete_places` с перечнем неполных, и не записывается никто; скрытие ничего, кроме показа, не меняет.
 */
export async function POST(request: NextRequest) {
  const denied = await guardAdminWrite(request);
  if (denied) return denied;

  const parsed = placePublishSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const result = saveLeisurePublished(parsed.data.places, parsed.data.published);
  if (!result.ok) return failureResponse(result);
  return NextResponse.json({ ok: true, changed: result.changed, unchanged: result.unchanged });
}
