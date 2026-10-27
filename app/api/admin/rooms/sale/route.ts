import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";
import { setRoomCategoriesSale } from "@/lib/db/rooms";
import { roomCategoriesSaleSchema } from "@/lib/validation";

/**
 * Продажа нескольких опубликованных категорий сразу (список «Номера»): снять с продажи или вернуть. Одна транзакция —
 * либо все, либо никто. Черновик в списке — 409 `draft`; возврат категории без обязательных полей — 400 `required_missing`
 * с перечнем; публикацию, адрес, цены, фото, номера и брони запись не меняет.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isSameOrigin(request)) return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });

  const parsed = roomCategoriesSaleSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const result = setRoomCategoriesSale(parsed.data.ids, parsed.data.isActive);
  if (!result.ok) {
    const { ok, ...body } = result;
    void ok;
    const status = result.error === "not_found" ? 404 : result.error === "draft" ? 409 : 400;
    return NextResponse.json(body, { status });
  }
  return NextResponse.json({ ok: true, changed: result.changed, unchanged: result.unchanged });
}
