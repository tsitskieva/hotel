import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { deleteService, getServiceForAdmin, updateService } from "@/lib/db/services";
import { servicePatchSchema } from "@/lib/validation";

/**
 * Правка услуги: только присланные поля — ядро, «предлагать гостям», витрина, публичный контекст,
 * факты (шаг C3), фото (C7, M4: состав, порядок, подписи; сверяются с `expected` в той же транзакции,
 * несовпадение — 409 `media_conflict` без записи) и страница расширенной услуги (C8: тексты, адрес,
 * фото мест и пункты со своим `expected` — 409 `expanded_conflict`, факты «Полезно знать»). Тело читается до обращения к базе: проверка и запись идут одним синхронным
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
    // Фото (или фото и пункты страницы расширенной) изменили в другой вкладке — 409 с актуальными; ничего не записано
    const status =
      result.error === "not_found" ? 404 : result.error === "media_conflict" || result.error === "expanded_conflict" || result.error === "slug_taken" ? 409 : 400;
    return NextResponse.json(body, { status });
  }
  return NextResponse.json({ service: getServiceForAdmin(id) });
}

/**
 * Удаление насовсем — только если услуга не встречалась ни в одной записи и не выбрана в блоке
 * «Сервис и забота» на главной (даже выключенном); иначе — «не предлагать гостям». Тело не читается: между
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
