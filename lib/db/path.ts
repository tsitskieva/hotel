import path from "node:path";

/**
 * Где лежит файл базы. Отдельным модулем без побочных эффектов: его импортируют и lib/db.ts
 * (который при загрузке открывает соединение и гоняет миграции), и scripts/clear-bookings.ts,
 * которому соединение lib/db.ts как раз не подходит — см. комментарий в самом скрипте.
 */
export const DB_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
