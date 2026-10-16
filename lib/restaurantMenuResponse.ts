import { contentDisposition, isDownloadRequest } from "@/lib/documentFile";
import { MENU_FILE_NAME, type RestaurantMenuSlot } from "@/lib/restaurantMenu";
import type { MenuFile } from "@/lib/db/restaurantMenu";

/**
 * Публичная выдача PDF-меню — ответ ручки /restaurant/menu/<slot>.pdf. Вынесен из ручки, чтобы зависимости (доступность,
 * чтение файла) подставлялись: так проверка `npm run check:restaurant` доказывает порядок защит на выключенных студией позиции и
 * разделе без правки конфига. Модуль без базы и без Next.
 *
 * Порядок: строгая проверка имени до базы → ДОСТУПНОСТЬ (раздел «Ресторан» включён студией и позиция предусмотрена студией) →
 * наличие файла → только потом ETag/304 → файл. Недоступная позиция получает 404 ДО любого ответа о файле, включая 304 по
 * старому ETag, и до чтения базы; её файл при этом не удаляется — вернётся, если студия включит позицию снова.
 */

export interface MenuServeDeps {
  /** Раздел «Ресторан» включён студией */
  restaurantAvailable: () => boolean;
  /** Позиция предусмотрена студией (config/restaurant.config.ts, `menu.items`) */
  slotInUse: (slot: RestaurantMenuSlot) => boolean;
  head: (slot: RestaurantMenuSlot) => { sha256: string; bytes: number } | null;
  file: (slot: RestaurantMenuSlot) => MenuFile | null;
  /** Подпись позиции для имени файла при скачивании */
  label: (slot: RestaurantMenuSlot) => string;
}

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

/** If-None-Match: список тегов (слабый префикс W/ не важен) или «*» */
function matches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((part) => {
    const tag = part.trim().replace(/^W\//, "");
    return tag === "*" || tag === etag;
  });
}

export function serveRestaurantMenu(request: Request, fileName: string, deps: MenuServeDeps, withBody: boolean): Response {
  const match = MENU_FILE_NAME.exec(fileName);
  if (!match) return notFound();
  const slot = match[1] as RestaurantMenuSlot;

  // Доступность — до любого ответа о файле, включая 304
  if (!deps.restaurantAvailable() || !deps.slotInUse(slot)) return notFound();

  const head = deps.head(slot);
  if (!head) return notFound();
  const etag = `"${head.sha256}"`;
  const base = { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };
  if (matches(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers: { ...base, ETag: etag } });

  // Между двумя чтениями файл могли удалить или заменить: решает второе
  const doc = deps.file(slot);
  if (!doc) return notFound();
  const headers = {
    ...base,
    ETag: `"${doc.sha256}"`,
    "Content-Type": "application/pdf",
    "Content-Length": String(doc.content.length),
    "Content-Disposition": contentDisposition(deps.label(slot), isDownloadRequest(new URL(request.url).searchParams) ? "attachment" : "inline"),
  };
  return new Response(withBody ? new Uint8Array(doc.content) : null, { status: 200, headers });
}
