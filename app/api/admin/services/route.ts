import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { createService, getServiceForAdmin, listServicesForAdmin } from "@/lib/db/services";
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
 * показывается в «Ключевых услугах», пока владелец сам не включит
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

  const { id } = createService(parsed.data);
  return NextResponse.json({ service: getServiceForAdmin(id) }, { status: 201 });
}
