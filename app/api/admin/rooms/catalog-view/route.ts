import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";
import { getRoomsCatalogViewSetting, setRoomsCatalogViewSetting } from "@/lib/db/roomsCatalogView";
import { roomsCatalogViewSchema } from "@/lib/validation";

/**
 * «Вид каталога по умолчанию» для `/rooms` («Номера» → «Категории»): «Автоматически» / «Список» / «Сетка».
 * Меняет только начальный вид каталога на сайте; категории, публикацию, продажу и выбор гостя не трогает.
 * Вход → Origin → строгое тело; ответ — сохранённое значение.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isSameOrigin(request)) return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });

  const parsed = roomsCatalogViewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  setRoomsCatalogViewSetting(parsed.data.view);
  return NextResponse.json({ ok: true, view: getRoomsCatalogViewSetting() });
}
