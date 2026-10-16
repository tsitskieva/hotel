import { NextRequest, NextResponse } from "next/server";
import { failureResponse, guardAdminWrite, placeOrderSchema } from "@/lib/leisureApi";
import { saveLeisureOrder } from "@/lib/leisurePlaces";

/** Порядок каталога: полный список id; состав изменился с тех пор, как вкладка его видела, — 409 */
export async function PUT(request: NextRequest) {
  const denied = await guardAdminWrite(request);
  if (denied) return denied;

  const parsed = placeOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const result = saveLeisureOrder(parsed.data.ids, parsed.data.expectedCatalogVersion);
  if (!result.ok) return failureResponse(result);
  return NextResponse.json({ ok: true, catalogVersion: result.catalogVersion });
}
