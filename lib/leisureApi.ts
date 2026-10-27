import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";
import type { LeisureWriteError } from "@/lib/db/leisurePlaces";
import { LEISURE_CATEGORIES, LEISURE_CTA, LEISURE_FACT_PLACEMENTS, LEISURE_FACT_TYPES, LEISURE_TRAVEL_MODES } from "@/lib/leisureFields";

/**
 * Общее для ручек /api/admin/leisure/**: защита изменяющих запросов, форма тела (zod, strict) и соответствие результатов записи
 * HTTP-кодам. Защита: сессия (401 без неё), затем `Origin` этого сайта (403): cookie сессии `SameSite=Lax`, и запрос с соседнего
 * поддомена иначе прошёл бы с ней (lib/auth/sameOrigin.ts). Тело читается до обращения к базе; смысл (лимиты, полнота,
 * версия) проверяет запись под блокировкой — здесь только форма.
 */

export async function guardAdminWrite(request: Request): Promise<NextResponse | null> {
  const session = await requireSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isSameOrigin(request)) return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });
  return null;
}

const text = (max: number) => z.string().max(max);
const category = z.enum(LEISURE_CATEGORIES.map((c) => c.key) as [string, ...string[]]);

const fact = z
  .object({
    type: z.enum(LEISURE_FACT_TYPES as [string, ...string[]]),
    placement: z.enum(LEISURE_FACT_PLACEMENTS.map((p) => p.value) as [string, ...string[]]),
    text: text(400),
    minutes: z.number().int().nullable(),
    minutesMax: z.number().int().nullable(),
    mode: z.enum(LEISURE_TRAVEL_MODES.map((m) => m.value) as [string, ...string[]]).nullable(),
    approx: z.boolean(),
  })
  .strict();

const credit = z
  .object({ author: text(600), license: text(300), licenseUrl: text(1000), sourceUrl: text(1000), changes: text(600) })
  .strict();

const cardLink = z.union([
  z.object({ kind: z.literal("section"), key: text(40) }).strict(),
  z.object({ kind: z.literal("service"), id: text(80) }).strict(),
]);

export const placePatchSchema = z
  .object({
    expectedRevision: z.number().int().min(1),
    kind: z.enum(["external", "hotel"]),
    title: text(600),
    summary: text(2000),
    description: text(12000),
    note: text(600),
    primaryCategory: category,
    extraCategories: z.array(category).max(8),
    coordinates: z.object({ lat: z.number(), lng: z.number() }).strict().nullable(),
    cardLink: cardLink.nullable(),
    cta: z.enum(LEISURE_CTA.map((c) => c.kind) as [string, ...string[]]),
    facts: z.array(fact).max(30),
    photos: z.array(z.object({ mediaId: z.number().int().positive(), alt: text(1000).nullable() }).strict()).max(30),
    credits: z.array(z.object({ mediaId: z.number().int().positive(), credit: credit.nullable() }).strict()).max(30),
    published: z.boolean(),
  })
  .strict();

export const placeCreateSchema = z
  .object({
    expectedCatalogVersion: z.string().max(64),
    title: text(600),
    kind: z.enum(["external", "hotel"]),
    primaryCategory: category,
  })
  .strict();

export const placeDeleteSchema = z.object({ expectedRevision: z.number().int().min(1) }).strict();

export const placePublishSchema = z
  .object({
    published: z.boolean(),
    places: z.array(z.object({ id: z.string().min(1).max(64), expectedRevision: z.number().int().min(1) }).strict()).min(1).max(200),
  })
  .strict();

export const placeOrderSchema = z.object({ expectedCatalogVersion: z.string().max(64), ids: z.array(z.string().min(1).max(64)).max(200) }).strict();

/** Отказ записи → HTTP: устаревшая версия — 409, объекта нет — 404, остальное — 400; тело — причина без служебного `ok` */
export function failureResponse(result: LeisureWriteError): NextResponse {
  const { ok, ...body } = result;
  void ok;
  const status = result.error === "stale" || result.error === "order_mismatch" ? 409 : result.error === "not_found" ? 404 : 400;
  return NextResponse.json(body, { status });
}
