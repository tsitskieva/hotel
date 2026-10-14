import { isDeepStrictEqual } from "node:util";
import {
  busyChanged,
  cancelDrag,
  commitIgnored,
  computeGridLayout,
  computeLayout,
  dropDrag,
  fireCommit,
  isLive,
  moveDrag,
  startDrag,
  type GridRect,
  type RowRect,
} from "@/lib/dragReorder";
import { moveTo, reorderByIds } from "@/lib/reorderList";

/**
 * Проверка общего механизма перетаскивания порядка в админке (lib/dragReorder.ts; хук и ручка —
 * components/admin/services/reorder.tsx):
 *
 *   npm run check:drag-reorder
 *
 * Раздел 1 — расчёт: результат переноса тот же, что у `moveTo` (lib/reorderList.ts), для любого места «откуда → куда» на
 * строках разной высоты и с промежутками (поднятая строка стоит на своей будущей ячейке); строку любой высоты можно
 * довести до конца списка; сдвиги соседей и посадка поднятой строки дают ровно ту раскладку, которую
 * получит список с новым порядком (поэтому после смены данных нет скачка); перенос ограничен пределами списка;
 * на прежнем месте порядок не меняется. Раздел 2 — состояния: сохранение отправляется ровно один раз на отпускание и не
 * отправляется при отмене, возврате на прежнее место, смене состава списка или блокировке; запись без изменения порядка
 * возвращает строки на места; вызов, который список не заблокировал, откатывается; перенос устаревает при смене
 * состава (фильтр, обновление) и при блокировке.
 *
 * Раздел 3 — сетка (плитки фото): в несколько столбцов вертикальный расчёт строк не годится, поэтому у сетки свой
 * (`computeGridLayout`). Для любой пары «откуда → куда» (сетки с неполной последней строкой, один столбец, одна строка, плитки
 * разной высоты) плитка, поставленная на ячейку нужного места, даёт тот же порядок, что `moveTo`, а соседи и посадка совпадают с
 * раскладкой нового порядка по ячейкам (без скачка); перенос ограничен рамкой сетки; небольшой сдвиг порядка не меняет; стрелки
 * ←/→ в порядке «по строкам» — это `moveTo` на ±1. Раздел 4 — `reorderByIds`: порядок черновика по списку идентификаторов,
 * пришедшие во время переноса элементы остаются в конце.
 *
 * Разметка и события указателя хука здесь не проверяются (в проекте нет среды DOM): их нужно смотреть в браузере.
 * Любой провал — код 1.
 */

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) return;
  failures += 1;
  console.error(`ПРОВАЛ: ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

function stack(heights: number[], gap: number, top = 100): RowRect[] {
  let y = top;
  return heights.map((height, index) => {
    const rect = { id: String.fromCharCode(97 + index), top: y, height };
    y += height + gap;
    return rect;
  });
}

const LISTS: [string, RowRect[]][] = [
  ["одинаковые строки без промежутков", stack([40, 40, 40, 40, 40], 0)],
  ["разная высота и промежуток 8", stack([40, 96, 40, 64, 40, 120], 8)],
  ["две строки", stack([50, 70], 6)],
];

// ── 1. Расчёт ───────────────────────────────────────────────────────────────────────────────

for (const [label, rects] of LISTS) {
  const ids = rects.map((r) => r.id);
  for (let from = 0; from < rects.length; from += 1) {
    for (let to = 0; to < rects.length; to += 1) {
      const me = rects[from]!;
      // Поднятая строка стоит ровно на своей будущей ячейке: ячейки идут с теми же промежутками, что в списке
      const gapsAll = rects.slice(1).map((r, i) => r.top - (rects[i]!.top + rects[i]!.height));
      const others = rects.filter((_, i) => i !== from);
      const arranged = [...others.slice(0, to), me, ...others.slice(to)];
      let cell = rects[0]!.top;
      let landing = me.top;
      arranged.forEach((r, i) => {
        if (r.id === me.id) landing = cell;
        cell += r.height + (gapsAll[i] ?? 0);
      });
      const layout = computeLayout(rects, me.id, landing - me.top);
      const expected = from === to ? null : moveTo(ids, from, to);
      check(`${label}: ${from}→${to} даёт тот же порядок, что moveTo`, layout !== null && layout.target === to && isDeepStrictEqual(layout.next, expected), layout && { target: layout.target, next: layout.next });
      if (!layout) continue;

      // Раскладка списка с новым порядком, посчитанная независимо
      const order = layout.next ?? ids;
      const gaps = rects.slice(1).map((r, i) => r.top - (rects[i]!.top + rects[i]!.height));
      let y = rects[0]!.top;
      const final = new Map<string, number>();
      order.forEach((id, i) => {
        final.set(id, y);
        y += rects.find((r) => r.id === id)!.height + (gaps[i] ?? 0);
      });
      const landed = rects.every((r) => {
        const shift = r.id === me.id ? layout.slot : (layout.offsets[r.id] ?? 0);
        return Math.abs(r.top + shift - final.get(r.id)!) < 1e-9;
      });
      check(`${label}: ${from}→${to} соседи и посадка совпадают с раскладкой нового порядка (без скачка)`, landed);
      check(`${label}: ${from}→${to} в offsets нет поднятой строки`, !(me.id in layout.offsets));
    }
  }
}

{
  const rects = stack([40, 96, 40, 64], 8);
  const top = computeLayout(rects, "c", -10_000)!;
  const bottom = computeLayout(rects, "b", 10_000)!;
  check("перенос ограничен верхом списка", top.target === 0 && top.dy === rects[0]!.top - rects[2]!.top, top);
  const last = rects[3]!;
  check("перенос ограничен низом списка", bottom.target === 3 && bottom.dy === last.top + last.height - (rects[1]!.top + rects[1]!.height), bottom);
  check("без сдвига строка остаётся на месте и записи нет", computeLayout(rects, "b", 0)!.next === null && computeLayout(rects, "b", 3)!.next === null);
  check("неизвестная строка — нет расчёта", computeLayout(rects, "zzz", 5) === null);
  const small = computeLayout(rects, "a", 20)!;
  check("небольшой сдвиг вниз не меняет порядок, пока край не зашёл за середину соседа", small.next === null);
}

// ── 2. Состояния ────────────────────────────────────────────────────────────────────────────

const RECTS = stack([40, 40, 40, 40], 0);
const KEY = "a\u0000b\u0000c\u0000d";
const layoutOf = (id: string, dy: number) => computeLayout(RECTS, id, dy)!;

{
  const down = layoutOf("a", 85); // низ a (140) + 85 = 225 → за серединами b (160) и c (200), но не d (240)
  let state = startDrag(layoutOf("a", 10), KEY);
  state = moveDrag(state, down);
  check("в руке: фаза dragging, записи нет", state.phase === "dragging" && state.commit === null && !state.committed);
  const dropped = dropDrag(state, down);
  check("отпускание на новом месте: посадка, запись ждёт, но ещё не отправлена", dropped.phase === "settling" && dropped.commit !== null && !dropped.committed && !dropped.ending, dropped);
  check("порядок к записи — как у moveTo", isDeepStrictEqual(dropped.commit, moveTo(["a", "b", "c", "d"], 0, 2)), dropped.commit);

  const first = fireCommit(dropped, KEY, false);
  check("запись отправляется один раз", first.save !== null && first.state.committed);
  const second = fireCommit(first.state, KEY, false);
  check("повторный запуск таймера записи не отправляет второй раз", second.save === null && second.state === first.state);

  check("пока запись идёт и порядок не пришёл, строки держатся на новых местах", isLive(first.state, KEY, true) && isLive(first.state, KEY, false));
  const busy = busyChanged(first.state, false, true);
  check("список заблокировался — запись началась", busy.sawBusy && !busy.ending);
  const newKey = "b\u0000c\u0000a\u0000d";
  check("пришёл новый порядок — состояние больше не применяется (снимается без анимации, скачка нет)", !isLive(busy, newKey, true) && !isLive(busy, newKey, false));
  const failed = busyChanged(busy, true, false);
  check("запись закончилась отказом, порядок прежний — строки возвращаются на места", failed.ending && failed.dy === 0 && Object.keys(failed.offsets).length === 0 && failed.commit === null && isLive(failed, KEY, false));
  check("после отката запись не отправляется снова", fireCommit(failed, KEY, false).save === null);
  check("без заблокировки списка и без ошибки состояние не откатывается", busyChanged(first.state, true, false) === first.state);

  const ignored = commitIgnored(first.state);
  check("вызов отброшен (список не заблокировался) — откат", ignored.ending && ignored.dy === 0);
  check("если список заблокировался, таймер «отброшено» не откатывает", commitIgnored(busy) === busy);
}

{
  const state = startDrag(layoutOf("b", 10), KEY);
  const same = dropDrag(state, layoutOf("b", 3));
  check("отпускание на прежнем месте: возврат без записи", same.ending && same.commit === null && fireCommit(same, KEY, false).save === null);
  const cancelled = cancelDrag(moveDrag(state, layoutOf("b", 90)));
  check("отмена (Escape, pointercancel): возврат без записи", cancelled.ending && cancelled.commit === null && cancelled.dy === 0 && fireCommit(cancelled, KEY, false).save === null);
}

{
  const state = startDrag(layoutOf("a", 10), KEY);
  const dropped = dropDrag(moveDrag(state, layoutOf("a", 85)), layoutOf("a", 85));
  const changed = fireCommit(dropped, "x\u0000y", false);
  check("состав списка сменился до записи (фильтр, обновление): записи нет, перенос отменён", changed.save === null && changed.state.ending, changed.state);
  const blocked = fireCommit(dropped, KEY, true);
  check("список заблокировали до записи: записи нет, перенос отменён", blocked.save === null && blocked.state.ending);
  check("перенос в руке устаревает при блокировке и при смене состава", !isLive(state, KEY, true) && !isLive(state, "x", false) && isLive(state, KEY, false));
  check("busyChanged не трогает перенос в руке", busyChanged(state, false, true) === state);
}

// ── 3. Сетка ────────────────────────────────────────────────────────────────────────────────

function grid(count: number, columns: number, width: number, height: number, gap: number, heights?: number[]): GridRect[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String.fromCharCode(97 + index),
    left: 40 + (index % columns) * (width + gap),
    top: 100 + Math.floor(index / columns) * (height + gap),
    width,
    height: heights ? heights[index % heights.length]! : height,
  }));
}

const GRIDS: [string, GridRect[]][] = [
  ["4 столбца, 10 плиток (неполная последняя строка)", grid(10, 4, 150, 120, 12)],
  ["3 столбца, 7 плиток", grid(7, 3, 180, 130, 16)],
  ["2 столбца, 5 плиток", grid(5, 2, 160, 120, 12)],
  ["один столбец (узкий экран)", grid(4, 1, 200, 110, 12)],
  ["одна строка", grid(3, 3, 150, 120, 12)],
  ["плитки разной высоты", grid(6, 3, 160, 100, 12, [100, 140, 100])],
];

for (const [label, rects] of GRIDS) {
  const ids = rects.map((r) => r.id);
  for (let from = 0; from < rects.length; from += 1) {
    for (let to = 0; to < rects.length; to += 1) {
      const me = rects[from]!;
      const cell = rects[to]!;
      // Центр поднятой плитки — в центре ячейки нужного места
      const dx = cell.left + cell.width / 2 - (me.left + me.width / 2);
      const dy = cell.top + cell.height / 2 - (me.top + me.height / 2);
      const layout = computeGridLayout(rects, me.id, dx, dy);
      const expected = from === to ? null : moveTo(ids, from, to);
      check(`${label}: ${from}→${to} даёт тот же порядок, что moveTo`, layout !== null && layout.target === to && isDeepStrictEqual(layout.next, expected), layout && { target: layout.target, next: layout.next });
      if (!layout) continue;

      // Раскладка сетки с новым порядком, посчитанная независимо: i-е место — прежняя ячейка i
      const order = layout.next ?? ids;
      const landed = order.every((id, place) => {
        const tile = rects.find((r) => r.id === id)!;
        const shiftX = id === me.id ? (layout.slotX ?? NaN) : (layout.offsetsX?.[id] ?? NaN);
        const shiftY = id === me.id ? layout.slot : (layout.offsets[id] ?? NaN);
        return Math.abs(tile.left + shiftX - rects[place]!.left) < 1e-9 && Math.abs(tile.top + shiftY - rects[place]!.top) < 1e-9;
      });
      check(`${label}: ${from}→${to} соседи и посадка совпадают с ячейками нового порядка (без скачка)`, landed);
      check(`${label}: ${from}→${to} в offsets нет поднятой плитки`, !(me.id in layout.offsets) && !(me.id in (layout.offsetsX ?? {})));
    }
  }
}

{
  const rects = grid(10, 4, 150, 120, 12);
  const toEnd = computeGridLayout(rects, "b", 100_000, 100_000)!;
  const toStart = computeGridLayout(rects, "g", -100_000, -100_000)!;
  const last = rects[9]!;
  const me = rects[1]!;
  check("перенос ограничен низом и правым краем сетки: плитка не уходит за рамку", toEnd.target === 9 && me.left + toEnd.dx! + me.width <= 40 + 4 * 150 + 3 * 12 + 1e-9 && me.top + toEnd.dy + me.height <= last.top + last.height + 1e-9, toEnd);
  check("перенос ограничен верхом и левым краем", toStart.target === 0 && rects[6]!.left + toStart.dx! >= 40 - 1e-9 && rects[6]!.top + toStart.dy >= 100 - 1e-9, toStart);
  check("без сдвига и при небольшом сдвиге плитка остаётся на месте, записи нет", computeGridLayout(rects, "f", 0, 0)!.next === null && computeGridLayout(rects, "f", 30, -20)!.next === null);
  check("неизвестная плитка — нет расчёта", computeGridLayout(rects, "zzz", 5, 5) === null);
  // В пустой ячейке неполной последней строки плитка встаёт на последнее место, а не пропадает
  const empty = computeGridLayout(rects, "a", 3 * (150 + 12), 2 * (120 + 12))!;
  check("в пустой ячейке последней строки — на последнее место", empty.target === 9 && empty.next !== null && empty.next[9] === "a", empty);
  // Вертикальный расчёт строк для сетки не годится: плитки одной строки стоят «в столбик» друг над другом по высоте,
  // и без всякого сдвига он видит перенос; сдвиг вправо по той же строке он не различает
  const asRows = rects.map((r) => ({ id: r.id, top: r.top, height: r.height }));
  check("контроль: вертикальный расчёт на сетке выдаёт перенос там, где плитку не сдвигали (поэтому у сетки свой)", computeLayout(asRows, "a", 0)!.next !== null && computeGridLayout(rects, "a", 0, 0)!.next === null);
  check("сдвиг вправо по строке сетка видит", computeGridLayout(rects, "a", 3 * (150 + 12), 0)!.target === 3);
  // Стрелки ←/→ ручки: сдвиг на одно место по порядку «по строкам» — то же, что moveTo на ±1
  check("стрелки ←/→: на одно место по строкам", isDeepStrictEqual(moveTo(rects.map((r) => r.id), 3, 4), ["a", "b", "c", "e", "d", "f", "g", "h", "i", "j"]));
}

{
  const rects = grid(6, 3, 160, 120, 12);
  const g = computeGridLayout(rects, "a", 2 * (160 + 12) + 4, 0)!;
  const vertical = startDrag(computeLayout(stack([40, 40], 0), "a", 10)!, "k");
  check("состояние переноса в сетке несёт горизонталь; у списка в один столбец поля не появляются", startDrag(g, "k").dx === g.dx && startDrag(g, "k").offsetsX === g.offsetsX && !("dx" in vertical) && !("offsetsX" in vertical));
  const dropped = dropDrag(startDrag(g, "k"), g);
  check("отпускание: плитка садится на ячейку нового места по обеим осям", dropped.phase === "settling" && dropped.dy === g.slot && dropped.dx === g.slotX && dropped.commit !== null);
  const cancelled = cancelDrag(moveDrag(startDrag(g, "k"), g));
  check("отмена возвращает плитки на места по обеим осям", cancelled.ending && cancelled.dy === 0 && cancelled.dx === 0 && Object.keys(cancelled.offsetsX ?? { x: 1 }).length === 0);
  check("запись отправляется один раз и для сетки", fireCommit(dropped, "k", false).save !== null && fireCommit(fireCommit(dropped, "k", false).state, "k", false).save === null);
}

// ── 4. Порядок черновика по идентификаторам ─────────────────────────────────────────────────

{
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const idOf = (item: { id: string }) => item.id;
  check("порядок по списку идентификаторов", isDeepStrictEqual(reorderByIds(items, ["c", "a", "b"], idOf).map(idOf), ["c", "a", "b"]));
  check("пришедшее во время переноса остаётся в конце", isDeepStrictEqual(reorderByIds([...items, { id: "d" }], ["c", "a", "b"], idOf).map(idOf), ["c", "a", "b", "d"]));
  check("исчезнувший идентификатор не воскресает", isDeepStrictEqual(reorderByIds(items, ["c", "x", "a"], idOf).map(idOf), ["c", "a", "b"]));
  check("входной список не меняется", isDeepStrictEqual(items.map(idOf), ["a", "b", "c"]));
}

if (failures > 0) {
  console.log(`\nПРОВАЛ (${failures}).`);
  process.exitCode = 1;
} else {
  console.log("Всё в порядке.");
}
