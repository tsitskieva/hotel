import { recommendedOrder } from "@/lib/roomOrder";
import type { Room } from "@/types";

/** Сколько альтернатив показывает блок «Другие номера» на странице номера */
export const OTHER_ROOMS_LIMIT = 2;

/**
 * Альтернативы для страницы номера: первые `OTHER_ROOMS_LIMIT` категорий в порядке «Рекомендуемые»
 * (`recommendedOrder`, «Приоритет в рекомендациях» в админке), кроме текущей. Источник приоритета
 * один и общий с главной, каталогом и бронированием; своего подбора по цене, вместимости, датам
 * и случайности нет. Вызывающий передаёт только публично доступные категории (`getActiveRooms()`:
 * опубликованные и в продаже) — черновики и снятые с продажи сюда не попадают, поэтому на их место
 * встаёт следующая по порядку. Нет подходящих — пустой список.
 */
export function otherRoomsFor<T extends Pick<Room, "id" | "sortPriority">>(activeRooms: readonly T[], currentId: string): T[] {
  return recommendedOrder(activeRooms.filter((room) => room.id !== currentId)).slice(0, OTHER_ROOMS_LIMIT);
}
