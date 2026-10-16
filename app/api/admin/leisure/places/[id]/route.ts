import { NextRequest, NextResponse } from "next/server";
import { failureResponse, guardAdminWrite, placeDeleteSchema, placePatchSchema } from "@/lib/leisureApi";
import { removeLeisurePlace, saveLeisurePlace } from "@/lib/leisurePlaces";
import type { LeisurePlacePatch } from "@/lib/db/leisurePlaces";

type Params = { params: Promise<{ id: string }> };

/**
 * Сохранить объект целиком (весь черновик редактора): тексты, факты, фото и их порядок, авторство, координаты, действия и показ —
 * одной записью. Версия объекта устарела — 409 `stale`; значения неверны — 400 `invalid` с перечнем; публикация неполного — 400
 * `incomplete` с перечнем недостающего (прежнее состояние объекта не меняется); любой отказ ничего не пишет.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const denied = await guardAdminWrite(request);
  if (denied) return denied;

  const { id } = await params;
  const parsed = placePatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const { expectedRevision, ...patch } = parsed.data;
  const result = saveLeisurePlace(id, patch as unknown as LeisurePlacePatch, expectedRevision);
  if (!result.ok) return failureResponse(result);
  return NextResponse.json({ ok: true, revision: result.revision });
}

/** Удалить объект; из выбора главной он убирается в той же транзакции (`removedFromHome`), остальные сохраняют порядок */
export async function DELETE(request: NextRequest, { params }: Params) {
  const denied = await guardAdminWrite(request);
  if (denied) return denied;

  const { id } = await params;
  const parsed = placeDeleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const result = removeLeisurePlace(id, parsed.data.expectedRevision);
  if (!result.ok) return failureResponse(result);
  return NextResponse.json({ ok: true, catalogVersion: result.catalogVersion, removedFromHome: result.removedFromHome });
}
