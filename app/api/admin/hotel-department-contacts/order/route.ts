import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { departmentContactsResponse } from "@/lib/departmentContactApi";
import { departmentContactOrderSchema } from "@/lib/departmentContactFields";
import { saveDepartmentContactsOrder } from "@/lib/hotelDepartmentContacts";

/** Новый порядок — полный список id; состав изменился — 409 `stale` без записи */
export async function PUT(request: NextRequest) {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = departmentContactOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  return departmentContactsResponse(saveDepartmentContactsOrder(parsed.data.ids, parsed.data.version));
}
