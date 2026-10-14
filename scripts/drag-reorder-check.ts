import { isDeepStrictEqual } from "node:util";
import {
  busyChanged,
  cancelDrag,
  commitIgnored,
  computeLayout,
  dropDrag,
  fireCommit,
  isLive,
  moveDrag,
  startDrag,
  type RowRect,
} from "@/lib/dragReorder";
import { moveTo } from "@/lib/reorderList";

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

if (failures > 0) {
  console.log(`\nПРОВАЛ (${failures}).`);
  process.exitCode = 1;
} else {
  console.log("Всё в порядке.");
}
