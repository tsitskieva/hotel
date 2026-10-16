import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { departmentContactId, departmentContactsResponse } from "@/lib/departmentContactApi";
import {
  checkDepartmentContactPatch,
  departmentContactDeleteSchema,
  departmentContactPatchSchema,
} from "@/lib/departmentContactFields";
import { removeDepartmentContact, saveDepartmentContactPatch } from "@/lib/hotelDepartmentContacts";

type Params = { params: Promise<{ id: string }> };

/** Изменить присланные поля контакта; остальные остаются как в базе */
export async function PATCH(request: NextRequest, { params }: Params) {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const id = departmentContactId((await params).id);
  const parsed = departmentContactPatchSchema.safeParse(await request.json().catch(() => null));
  if (id === null) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const { version, ...fields } = parsed.data;
  const checked = checkDepartmentContactPatch(fields);
  if (!checked.ok) return NextResponse.json({ error: "invalid_fields", fields: checked.errors }, { status: 400 });

  return departmentContactsResponse(saveDepartmentContactPatch(id, checked.value, version));
}

/** Удалить контакт; используемый другим разделом сайта — 409 `in_use` */
export async function DELETE(request: NextRequest, { params }: Params) {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const id = departmentContactId((await params).id);
  const parsed = departmentContactDeleteSchema.safeParse(await request.json().catch(() => null));
  if (id === null) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  return departmentContactsResponse(removeDepartmentContact(id, parsed.data.version));
}
