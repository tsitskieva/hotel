import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { hideAllExpanded } from "@/lib/db/services";

/**
 * «Скрыть весь блок» особых возможностей: показ выключается у всех показанных расширенных одной
 * транзакцией. Представление, содержимое и заявка не меняются. Тело не читается.
 */
export async function POST() {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ ok: true, hidden: hideAllExpanded() });
}
