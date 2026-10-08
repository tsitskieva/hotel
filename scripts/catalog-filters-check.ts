import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { recommendedOrder } from "@/lib/roomOrder";
import { sortRooms } from "@/components/rooms-catalog/catalogFilters";
import type { ResolvedRoom } from "@/types";

/**
 * Проверка порядка и фильтров каталога `/rooms` (задача 11, фильтры и сортировка каталога).
 *
 *   npm run check:catalog-filters
 *
 * Раздел 1 — канонический порядок «Рекомендуемые» (`lib/roomOrder.ts`): тот, что видят главная
 * (первые три), подборка на `/booking` и список в админке. Он сверяется с эталоном — замороженной
 * копией сравнения, которым эти страницы пользовались до развязки (`sortRooms(rooms,
 * "recommended", [])` из каталога), — на синтетических наборах и на категориях копии рабочей базы.
 * Эталон здесь навсегда: правка каталога его не меняет, поэтому любое расхождение — изменение
 * порядка на тех страницах. Рабочая база только читается (копия во временной папке ОС).
 * Любой провал — код 1.
 */

type Ordered = Pick<ResolvedRoom, "id" | "sortPriority">;

/** Эталон: сравнение «Рекомендуемых» до развязки, при пустом списке занятых — дословно */
function frozenRecommended<T extends Ordered>(rooms: T[]): T[] {
  const configOrder = new Map(rooms.map((room, index) => [room.id, index]));
  return [...rooms].sort((a, b) => {
    const priorityA = a.sortPriority ?? Number.MAX_SAFE_INTEGER;
    const priorityB = b.sortPriority ?? Number.MAX_SAFE_INTEGER;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return (configOrder.get(a.id) ?? 0) - (configOrder.get(b.id) ?? 0);
  });
}

let failures = 0;
let total = 0;

function check(name: string, ok: boolean, detail?: unknown) {
  total += 1;
  if (ok) return;
  failures += 1;
  console.error(`ПРОВАЛ: ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

const ids = (rooms: readonly Ordered[]) => rooms.map((room) => room.id).join(",");

function room(id: string, sortPriority?: number): Ordered {
  return sortPriority === undefined ? { id } : { id, sortPriority };
}

/** Тот же набор через эталон, новую функцию и (пока она есть) сортировку каталога */
function sameAsFrozen(name: string, rooms: Ordered[], expected?: string) {
  const snapshot = JSON.stringify(rooms);
  const result = recommendedOrder(rooms);
  check(`${name}: как эталон`, ids(result) === ids(frozenRecommended(rooms)), { got: ids(result), frozen: ids(frozenRecommended(rooms)) });
  if (expected !== undefined) check(`${name}: ожидаемый порядок`, ids(result) === expected, ids(result));
  check(`${name}: вход не изменён`, JSON.stringify(rooms) === snapshot);
  check(`${name}: новый массив`, rooms.length === 0 || result !== rooms);
  // Пока каталог `/rooms` сортирует старой функцией, эталон сверяется и с ней самой:
  // убедиться, что заморожено именно то, чем пользовались страницы
  const live = sortRooms(rooms as ResolvedRoom[], "recommended", []);
  check(`${name}: эталон = текущий sortRooms`, ids(live) === ids(frozenRecommended(rooms)), { live: ids(live) });
}

// ── 1. Канонический порядок: синтетика ─────────────────────────────────────────────────────

sameAsFrozen("пустой список", [], "");
sameAsFrozen("один элемент без приоритета", [room("a")], "a");
sameAsFrozen("один элемент с приоритетом", [room("a", 3)], "a");
sameAsFrozen("все без приоритета — входной порядок", [room("c"), room("a"), room("b")], "c,a,b");
sameAsFrozen("равные приоритеты — входной порядок", [room("c", 2), room("a", 2), room("b", 2)], "c,a,b");
sameAsFrozen("разные приоритеты", [room("c", 3), room("a", 1), room("b", 2)], "a,b,c");
sameAsFrozen(
  "частично заданные: с приоритетом раньше, без — в конце по входу",
  [room("x"), room("c", 3), room("y"), room("a", 1), room("z")],
  "a,c,x,y,z"
);
sameAsFrozen(
  "ничьи внутри приоритета и среди пустых устойчивы",
  [room("p2a", 2), room("n1"), room("p1a", 1), room("p2b", 2), room("n2"), room("p1b", 1)],
  "p1a,p1b,p2a,p2b,n1,n2"
);
sameAsFrozen("приоритет 0 и отрицательный — раньше положительных", [room("b", 1), room("z", 0), room("m", -2), room("n")], "m,z,b,n");

{
  // Перебор: детерминированный генератор, 3000 наборов до 12 категорий
  let seed = 20261008;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  let mismatches = 0;
  let mutated = 0;
  for (let n = 0; n < 3000; n += 1) {
    const size = Math.floor(next() * 13);
    const rooms = Array.from({ length: size }, (_, index) => {
      const roll = next();
      return room(`r${index}`, roll < 0.4 ? undefined : Math.floor(roll * 6) - 1);
    }).sort(() => next() - 0.5);
    const snapshot = JSON.stringify(rooms);
    if (ids(recommendedOrder(rooms)) !== ids(frozenRecommended(rooms))) mismatches += 1;
    if (JSON.stringify(rooms) !== snapshot) mutated += 1;
  }
  check("перебор 3000 наборов: как эталон", mismatches === 0, { mismatches });
  check("перебор 3000 наборов: вход не изменён", mutated === 0, { mutated });
}

{
  // Неизменяемый вход (readonly / frozen) принимается и не трогается
  const frozenInput = Object.freeze([room("b", 2), room("a", 1)]);
  check("замороженный вход сортируется без ошибки", ids(recommendedOrder(frozenInput)) === "a,b");
}

// ── 2. Канонический порядок на категориях рабочей базы (копия) ───────────────────────────────

async function realData() {
  const source = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
  if (!fs.existsSync(source)) {
    console.log(`Раздел 2 пропущен: нет базы ${source}`);
    return;
  }
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-catalog-filters-"));
  const copyPath = path.join(workDir, "hotel.db");
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    fs.writeFileSync(copyPath, db.serialize());
  } finally {
    db.close();
  }
  process.env.DATABASE_PATH = copyPath;
  try {
    const { getRooms, getActiveRooms } = await import("@/lib/rooms");
    const all = getRooms();
    const onSale = all.filter((r) => r.isActive);
    sameAsFrozen(`админка: все опубликованные (${all.length})`, all);
    sameAsFrozen(`/booking: в продаже (${onSale.length})`, onSale);
    sameAsFrozen(`главная: getActiveRooms (${getActiveRooms().length})`, getActiveRooms());
    check(
      "главная: первые три совпадают с эталоном",
      ids(recommendedOrder(getActiveRooms()).slice(0, 3)) === ids(frozenRecommended(getActiveRooms()).slice(0, 3))
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

realData()
  .then(() => {
    console.log(failures === 0 ? `Порядок каталога: все ${total} проверок прошли.` : `Провалов: ${failures} из ${total}.`);
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
