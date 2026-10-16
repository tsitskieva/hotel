import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";
import { saveHotelSocialLinks } from "@/lib/hotelSocialLinks";
import { checkSocialLinks, socialLinksSaveSchema } from "@/lib/socialLinkFields";

/**
 * Сохранение списка соцсетей отеля из админки — ЦЕЛИКОМ: владелец правит общий черновик, одно явное «Сохранить» заменяет
 * сохранённый список. Порядок защит — как у загрузки изображений: вход, затем источник запроса (Origin этого сайта;
 * поэтому POST), затем тело; лишний ключ — 400.
 *
 * Ссылки проверяются до обращения к базе по правилам своей платформы (lib/socialLinkFields.ts): ошибки — по платформам, ничего
 * не пишется. Запись — одна транзакция с версией списка: устарел экран — 409 `stale`, в ответе актуальный список и версия,
 * чтобы владелец увидел правду и сам решил, что сохранять; введённый им черновик остаётся в браузере.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  }

  const parsed = socialLinksSaveSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const checked = checkSocialLinks(parsed.data.items);
  if (!checked.ok) {
    return NextResponse.json({ error: "invalid_fields", fields: checked.errors, ...(checked.list ? { list: checked.list } : {}) }, { status: 400 });
  }

  const result = saveHotelSocialLinks(checked.items, parsed.data.version);
  if (!result.ok) {
    const { ok: _ok, ...body } = result;
    void _ok;
    return NextResponse.json(body, { status: result.error === "stale" ? 409 : 400 });
  }
  return NextResponse.json({ items: result.items, version: result.version });
}
