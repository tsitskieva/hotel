import { isMenuSlotInUse, isRestaurantAvailable, menuSlotLabel, readPublicMenuFile, readPublicMenuHead } from "@/lib/restaurant";
import { serveRestaurantMenu, type MenuServeDeps } from "@/lib/restaurantMenuResponse";

// Меню меняется владельцем в любой момент: ответ не кэшируется самим Next
export const dynamic = "force-dynamic";

/**
 * Публичная выдача PDF-меню: /restaurant/menu/<slot>.pdf (main, breakfast, bar). Адрес держится за позицией, а не за версией
 * файла: замена меняет содержимое под тем же адресом, старые версии не хранятся. Отдельного флага публикации нет — позиция с
 * файлом отдаётся, без файла (не загружена или удалена) — 404. Порядок защит (имя → доступность раздела и позиции → файл → ETag/304
 * → содержимое), два режима адреса (просмотр и `?download=1`) и 404 для позиции, которую студия отключила, — в
 * lib/restaurantMenuResponse.ts. Это не `documents`: /documents/<id>.pdf меню не отдаёт, а эта ручка не отдаёт юридические документы.
 */

const deps: MenuServeDeps = {
  restaurantAvailable: isRestaurantAvailable,
  slotInUse: isMenuSlotInUse,
  head: readPublicMenuHead,
  file: readPublicMenuFile,
  label: menuSlotLabel,
};

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  return serveRestaurantMenu(request, (await params).file, deps, true);
}

export async function HEAD(request: Request, { params }: { params: Promise<{ file: string }> }) {
  return serveRestaurantMenu(request, (await params).file, deps, false);
}
