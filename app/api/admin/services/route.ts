import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { createServiceUnique, getServiceForAdmin, listServicesForAdmin } from "@/lib/db/services";
import { serviceCreateSchema } from "@/lib/validation";

export async function GET() {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ services: listServicesForAdmin() });
}

/**
 * «Добавить услугу» (этап 9): создаётся выключенной — не предлагается в форме заявки и не
 * показывается в «Ключевых услугах», пока владелец сам не включит. Достаточно названия; повтор
 * названия (без учёта регистра и пробелов) — 409 `name_taken`
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = serviceCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  // Название уже занято — 409 с услугой, которая его носит (проверка и вставка — одна транзакция)
  const result = createServiceUnique(parsed.data);
  if (!result.ok) {
    const { ok, ...body } = result;
    void ok;
    return NextResponse.json(body, { status: 409 });
  }
  return NextResponse.json({ service: getServiceForAdmin(result.service.id) }, { status: 201 });
}
