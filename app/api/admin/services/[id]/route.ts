import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { deleteService, getServiceForAdmin, updateService } from "@/lib/db/services";
import { servicePatchSchema } from "@/lib/validation";

/**
 * Правка услуги: только присланные поля — ядро, «предлагать гостям», витрина, публичный контекст
 * и факты (шаг C3). Тело читается до обращения к базе: проверка и запись идут одним синхронным
 * куском (lib/db/services.ts).
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = servicePatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const result = updateService(id, parsed.data);
  if (!result.ok) {
    // Подробности отказа (сколько ключевых вышло бы, что не так с фактами) — для текста владельцу
    const { ok, ...body } = result;
    void ok;
    return NextResponse.json(body, { status: result.error === "not_found" ? 404 : 400 });
  }
  return NextResponse.json({ service: getServiceForAdmin(id) });
}

/**
 * Удаление насовсем — только если услуга не встречалась ни в одной записи и её не показывает блок,
 * которым админка пока не управляет; иначе — «не предлагать гостям». Тело не читается: между
 * проверкой и удалением нет await (гонка с заявкой — lib/db/services.ts, deleteService).
 */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const result = deleteService(id);
  if (result === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (result !== "ok") return NextResponse.json({ error: result }, { status: 409 });
  return NextResponse.json({ ok: true });
}
