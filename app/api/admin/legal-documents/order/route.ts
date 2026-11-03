import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure, guardWrite, storageFailure } from "@/lib/documentApi";
import { orderSiteDocuments } from "@/lib/siteDocuments";

/** Порядок документов на сайте. `expected` — порядок, который видел владелец: документы изменили в другой вкладке — 409 */
const orderSchema = z.strictObject({ expected: z.array(z.string().max(64)).max(200), order: z.array(z.string().max(64)).max(200) });

export async function PUT(request: NextRequest) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const parsed = orderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);
  try {
    const result = orderSiteDocuments(parsed.data.expected, parsed.data.order);
    if (!result.ok) return failure(result.error, result.error === "stale" ? 409 : 400);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return storageFailure(error);
  }
}
