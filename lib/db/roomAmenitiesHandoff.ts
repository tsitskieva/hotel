import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import {
  ROOM_AMENITY_GROUPS,
  amenityNameKey,
  isRoomAmenityGroup,
  roomAmenityGroupTitle,
  type RoomAmenityGroupKey,
} from "@/lib/roomAmenityGroups";
import type { Room } from "@/types";

/**
 * Переключение удобств номеров на каталог в базе (задача 20, этап 7). Вызывается из lib/db.ts
 * при каждом открытии базы, после переключения категорий (связям нужны категории), и по той же
 * причине НЕ ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'room_amenities' в legacy_handoff. Она одна решает, сделан ли переход:
 * - метка есть — функция выходит, конфиг не читается никогда. Правки владельца, в том числе
 *   удаление всех удобств, переход не трогает. Пустые таблицы признаком не служат;
 * - метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (с повторной проверкой метки под
 *   блокировкой: базу разом открывают воркеры сборки и `db:ensure-admin`), таблицы amenities и
 *   room_category_amenities приводятся ровно к удобствам конфига (`amenityCategories`
 *   категорий), затем ставится метка. Это и есть финальный прогон части `room_amenities`
 *   переноса этапа 4, которая удалена вместе с этим переходом.
 *
 * Корректность не зависит от того, кто первым откроет базу: сборка, `db:ensure-admin`, процесс
 * сайта или скрипт. До метки в эти таблицы писал только перенос этапа 4 (админки удобств не
 * было), поэтому приведение к конфигу ничего владельца не теряет: на сервере, где перенос не
 * запускали, таблицы наполняются; на базе после переноса — сходятся (id сохраняются, поиск по
 * названию); на новой базе — наполняются вместе с категориями. Старый код (до этапа 7) таблицы
 * не читает и удобства не пишет, поэтому переносить его правки, как у категорий, не нужно.
 *
 * Отказ (противоречие в конфиге) — исключение: транзакция откатывается целиком (ни строк, ни
 * метки), открытие базы падает. На сервере это остановит сборку до перезапуска.
 */

const MARKER_KEY = "room_amenities";

export interface DesiredAmenity {
  name: string;
  group: RoomAmenityGroupKey;
  /** Позиция внутри своей группы, 0…n-1 */
  sortOrder: number;
}

export interface DesiredAmenities {
  amenities: DesiredAmenity[];
  links: { categoryId: string; names: string[] }[];
}

export class AmenityHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[amenities] переключение на каталог удобств остановлено, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

/**
 * Общий порядок, согласованный со всеми последовательностями: A раньше B в одной из них — A
 * раньше B в результате. Равные — по первому появлению. Противоречие общим порядком не выразить —
 * это отказ, а не молча выбранный вариант (как в переносе этапа 4).
 */
function mergeOrder(sequences: string[][], label: string, reasons: string[]): string[] {
  const firstSeen = new Map<string, number>();
  const after = new Map<string, Set<string>>();
  for (const sequence of sequences) {
    sequence.forEach((item, index) => {
      if (!firstSeen.has(item)) firstSeen.set(item, firstSeen.size);
      if (!after.has(item)) after.set(item, new Set());
      if (index > 0) after.get(sequence[index - 1]!)!.add(item);
    });
  }
  const indegree = new Map([...firstSeen.keys()].map((item) => [item, 0]));
  for (const targets of after.values()) for (const t of targets) indegree.set(t, indegree.get(t)! + 1);

  const result: string[] = [];
  const ready = () =>
    [...indegree].filter(([, d]) => d === 0).map(([item]) => item).sort((a, b) => firstSeen.get(a)! - firstSeen.get(b)!);
  for (let next = ready(); next.length > 0; next = ready()) {
    const item = next[0]!;
    result.push(item);
    indegree.delete(item);
    for (const t of after.get(item)!) if (indegree.has(t)) indegree.set(t, indegree.get(t)! - 1);
  }
  if (indegree.size > 0) reasons.push(`${label}: порядок в разных категориях противоречит друг другу (${[...indegree.keys()].join(", ")})`);
  return result;
}

/**
 * Каталог и связи из конфига. Сайт до этапа 7 показывал группы категории в порядке конфига с
 * его названиями, а теперь — в фиксированном порядке с названиями из кода; если это не одно и то
 * же, страница изменилась бы сама — это отказ. Удобства сводятся только при точном совпадении
 * названия; два названия, различающихся лишь регистром или пробелами по краям, каталог не
 * допускает, а сводить их молча нельзя — тоже отказ.
 */
export function deriveRoomAmenities(rooms: Room[]): DesiredAmenities {
  const reasons: string[] = [];
  const itemSequences = new Map<RoomAmenityGroupKey, string[][]>();
  const groupOfItem = new Map<string, string>();
  const links: DesiredAmenities["links"] = [];
  const seenRooms = new Set<string>();
  const fixedOrder = ROOM_AMENITY_GROUPS.map((group) => group.key as string);

  for (const room of rooms) {
    if (seenRooms.has(room.id)) reasons.push(`категория ${room.id} указана в конфиге дважды`);
    seenRooms.add(room.id);
    const keys: string[] = [];
    const names: string[] = [];
    for (const group of room.amenityCategories) {
      const key = group.icon as string;
      if (!isRoomAmenityGroup(key)) {
        reasons.push(`категория ${room.id}: группа удобств «${group.title}» с неизвестным ключом ${key}`);
        continue;
      }
      if (keys.includes(key)) reasons.push(`категория ${room.id}: группа удобств ${key} указана дважды`);
      keys.push(key);
      if (group.title !== roomAmenityGroupTitle(key)) {
        reasons.push(`категория ${room.id}: группа ${key} называется «${group.title}», а сайт называет её «${roomAmenityGroupTitle(key)}» (lib/roomAmenityGroups.ts)`);
      }
      for (const item of group.items) {
        const other = groupOfItem.get(item);
        if (other && other !== key) reasons.push(`удобство «${item}» стоит в разных группах (${other} и ${key}): у удобства одна группа`);
        groupOfItem.set(item, key);
        if (names.includes(item)) reasons.push(`категория ${room.id}: удобство «${item}» указано дважды`);
        names.push(item);
      }
      if (!itemSequences.has(key)) itemSequences.set(key, []);
      itemSequences.get(key)!.push(group.items);
    }
    const shown = keys.filter((key) => room.amenityCategories.find((g) => g.icon === key)!.items.length > 0);
    const fixed = fixedOrder.filter((key) => shown.includes(key));
    if (shown.join() !== fixed.join()) {
      reasons.push(`категория ${room.id}: группы удобств идут в порядке ${shown.join(", ")}, а сайт показывает их в порядке ${fixed.join(", ")}`);
    }
    links.push({ categoryId: room.id, names });
  }

  const amenities: DesiredAmenity[] = [];
  for (const { key } of ROOM_AMENITY_GROUPS) {
    mergeOrder(itemSequences.get(key) ?? [], `порядок удобств группы ${key}`, reasons).forEach((name, index) =>
      amenities.push({ name, group: key, sortOrder: index })
    );
  }

  const byKey = new Map<string, string>();
  for (const { name } of amenities) {
    const other = byKey.get(amenityNameKey(name));
    if (other !== undefined) reasons.push(`удобства «${other}» и «${name}» различаются только регистром или пробелами: сведите их в конфиге`);
    else byKey.set(amenityNameKey(name), name);
  }

  if (reasons.length > 0) throw new AmenityHandoffRefusal([...new Set(reasons)]);
  return { amenities, links };
}

/** Таблицы — ровно как в модели. Вызывать в транзакции записи */
function applyModel(database: Database.Database, model: DesiredAmenities): string[] {
  const log: string[] = [];
  const ids = new Map<string, number>();
  const find = database.prepare("SELECT id, group_key, sort_order FROM amenities WHERE name = ?");
  for (const amenity of model.amenities) {
    const row = find.get(amenity.name) as { id: number; group_key: string; sort_order: number } | undefined;
    if (!row) {
      const result = database
        .prepare("INSERT INTO amenities (name, group_key, sort_order) VALUES (?, ?, ?)")
        .run(amenity.name, amenity.group, amenity.sortOrder);
      ids.set(amenity.name, Number(result.lastInsertRowid));
      continue;
    }
    ids.set(amenity.name, row.id);
    if (row.group_key !== amenity.group || row.sort_order !== amenity.sortOrder) {
      database.prepare("UPDATE amenities SET group_key = ?, sort_order = ? WHERE id = ?").run(amenity.group, amenity.sortOrder, row.id);
    }
  }

  const exists = database.prepare("SELECT 1 FROM room_categories WHERE id = ?");
  let linked = 0;
  for (const { categoryId, names } of model.links) {
    if (!exists.get(categoryId)) {
      if (names.length > 0) log.push(`категории ${categoryId} нет в базе (удалена) — её удобства не привязываются`);
      continue;
    }
    database.prepare("DELETE FROM room_category_amenities WHERE category_id = ?").run(categoryId);
    const insert = database.prepare("INSERT INTO room_category_amenities (category_id, amenity_id) VALUES (?, ?)");
    for (const name of names) insert.run(categoryId, ids.get(name)!);
    linked += names.length;
  }

  const configIds = new Set(model.links.map((link) => link.categoryId));
  const foreign = (database.prepare("SELECT DISTINCT category_id FROM room_category_amenities ORDER BY category_id").all() as {
    category_id: string;
  }[])
    .map((row) => row.category_id)
    .filter((id) => !configIds.has(id));
  if (foreign.length > 0) log.push(`связи категорий не из конфига оставлены как есть: ${foreign.join(", ")}`);

  // Удобство не из конфига: только если его не держит ни одна категория
  const wanted = new Set(model.amenities.map((a) => a.name));
  for (const { id, name } of database.prepare("SELECT id, name FROM amenities ORDER BY id").all() as { id: number; name: string }[]) {
    if (wanted.has(name)) continue;
    if (database.prepare("SELECT 1 FROM room_category_amenities WHERE amenity_id = ?").get(id)) {
      log.push(`удобства «${name}» нет в конфиге, но его держит категория не из конфига — оставлено`);
      continue;
    }
    database.prepare("DELETE FROM amenities WHERE id = ?").run(id);
  }

  const broken = database.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new AmenityHandoffRefusal([`нарушены внешние ключи (${broken.length})`]);

  log.unshift(`удобств в каталоге: ${model.amenities.length}, связей с категориями: ${linked}`);
  return log;
}

/** Переход сделан: метка есть */
export function amenitiesSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

/**
 * Переключить удобства на каталог в базе, если это ещё не сделано. `rooms` — источник для
 * первого переключения; по умолчанию конфиг этого отеля (параметр — для `npm run check:rooms`).
 */
export function handoffRoomAmenities(database: Database.Database, rooms: Room[] = siteConfig.rooms): void {
  if (amenitiesSwitched(database)) return;

  const log = database
    .transaction(() => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (amenitiesSwitched(database)) return [];
      const lines = applyModel(database, deriveRoomAmenities(rooms));
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString() });
      return ["переключение на каталог удобств", ...lines];
    })
    .immediate();

  if (log.length > 0) console.info(`[amenities] ${log.join("; ")}`);
}
