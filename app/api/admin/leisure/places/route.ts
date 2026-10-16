import { NextRequest, NextResponse } from "next/server";
import { failureResponse, guardAdminWrite, placeCreateSchema } from "@/lib/leisureApi";
import { createLeisurePlace } from "@/lib/leisurePlaces";
import type { LeisureCategoryKey, LeisureKind } from "@/types/leisure";

/**
 * Новый объект каталога «Чем заняться»: название, тип и основная категория — создаётся скрытым черновиком в конце каталога
 * (дописывает его редактор). Без сессии — 401, чужой Origin — 403; версия каталога устарела — 409; отказ ничего не пишет.
 */
export async function POST(request: NextRequest) {
  const denied = await guardAdminWrite(request);
  if (denied) return denied;

  const parsed = placeCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const { expectedCatalogVersion, title, kind, primaryCategory } = parsed.data;
  const result = createLeisurePlace({ title, kind: kind as LeisureKind, primaryCategory: primaryCategory as LeisureCategoryKey }, expectedCatalogVersion);
  if (!result.ok) return failureResponse(result);
  return NextResponse.json({ ok: true, id: result.id, catalogVersion: result.catalogVersion }, { status: 201 });
}
