import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { toISODate } from "@/lib/dates";
import { getGuestById, updateGuestNotes } from "@/lib/db/guests";
import { guestNotesSchema } from "@/lib/validation";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const guestId = Number(id);
  if (!Number.isInteger(guestId)) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }
  if (!getGuestById(guestId, toISODate(new Date()))) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const parsed = guestNotesSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  return NextResponse.json({ guest: updateGuestNotes(guestId, parsed.data.notes) });
}
