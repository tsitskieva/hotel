import { db } from "@/lib/db";

/** Что администратор поменял у типа номера; NULL — значение берётся из конфига */
export interface RoomOverride {
  roomId: string;
  pricePerNight: number | null;
  description: string | null;
  isActive: boolean;
  updatedAt: string;
}

interface RoomOverrideRow {
  room_id: string;
  price_per_night: number | null;
  description: string | null;
  is_active: number;
  updated_at: string;
}

function rowToOverride(row: RoomOverrideRow): RoomOverride {
  return {
    roomId: row.room_id,
    pricePerNight: row.price_per_night,
    description: row.description,
    isActive: Boolean(row.is_active),
    updatedAt: row.updated_at,
  };
}

export function listRoomOverrides(): Map<string, RoomOverride> {
  const rows = db.prepare("SELECT * FROM room_overrides").all() as RoomOverrideRow[];
  return new Map(rows.map((row) => [row.room_id, rowToOverride(row)]));
}

export interface RoomOverrideInput {
  /** null — вернуть цену из конфига */
  pricePerNight: number | null;
  /** null — вернуть описание из конфига */
  description: string | null;
  isActive: boolean;
}

export function saveRoomOverride(roomId: string, input: RoomOverrideInput): RoomOverride {
  db.prepare(
    `INSERT INTO room_overrides (room_id, price_per_night, description, is_active)
     VALUES (@roomId, @pricePerNight, @description, @isActive)
     ON CONFLICT (room_id) DO UPDATE SET
       price_per_night = excluded.price_per_night,
       description = excluded.description,
       is_active = excluded.is_active,
       updated_at = datetime('now')`
  ).run({ roomId, ...input, isActive: input.isActive ? 1 : 0 });

  return listRoomOverrides().get(roomId)!;
}
