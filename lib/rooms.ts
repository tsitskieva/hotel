import { siteConfig } from "@/config/site.config";
import { listRoomOverrides } from "@/lib/db/rooms";
import type { ResolvedRoom } from "@/types";

/**
 * Номера = структура из config/site.config.ts + то, что администратор поменял в админке
 * (цена, описание, снят ли номер с продажи) из таблицы room_overrides.
 *
 * Почему так, а не всё в БД: фото, галерея, удобства и количество номеров меняются при реskin
 * под конкретный отель, и их удобнее держать в одном файле конфига. Меняется же в работе отеля
 * только цена и описание — за них отвечает база, и сайт с админкой берут их отсюда, а не из
 * конфига напрямую, иначе цены разошлись бы.
 */
export function getRooms(): ResolvedRoom[] {
  const overrides = listRoomOverrides();

  return siteConfig.rooms.map((room) => {
    const override = overrides.get(room.id);
    return {
      ...room,
      pricePerNight: override?.pricePerNight ?? room.pricePerNight,
      description: override?.description ?? room.description,
      isActive: override?.isActive ?? true,
      /** Цена или описание отличаются от конфига — админка показывает это как «изменено» */
      isCustomised: Boolean(override && (override.pricePerNight !== null || override.description !== null)),
    };
  });
}

/** Номера, которые сейчас предлагаются гостю */
export function getActiveRooms(): ResolvedRoom[] {
  return getRooms().filter((room) => room.isActive);
}

export function getRoomById(id: string): ResolvedRoom | undefined {
  return getRooms().find((room) => room.id === id);
}
