/**
 * Расчёт и состояния перетаскивания порядка в админке (общий механизм `useDragReorder`,
 * components/admin/services/reorder.tsx). Модуль без React и DOM — его правила проверяет
 * `npm run check:drag-reorder`; хук только собирает события указателя и применяет результат.
 *
 * Идея: строки списка одной высоты не нужны — по измеренным прямоугольникам считается, куда встанет
 * поднятая строка и на сколько сдвинется каждая соседняя, чтобы освободить ей место. Результат
 * перестановки тот же, что у `moveTo` (lib/reorderList.ts): строка переносится на место `target`.
 *
 * Жизнь одного переноса: `dragging` (строка идёт за указателем) → `drop` (строка встаёт на своё место,
 * сохранение ещё не отправлено) → `committed` (сохранение отправлено ровно один раз, строки держатся на
 * новых местах, пока список не придёт новым порядком) → состояние снимается без анимации, когда порядок
 * в данных изменился, или возвращается на место с анимацией (`cancel`), если запись закончилась без
 * изменения порядка (отказ) или отмены. Отмена Escape / pointercancel и отпускание на прежнем месте
 * записи не вызывают.
 */

export interface RowRect {
  id: string;
  /** Верх строки в координатах документа (не окна): прокрутка во время переноса не сбивает расчёт */
  top: number;
  height: number;
}

export interface DragLayout {
  id: string;
  from: number;
  /** Куда встанет поднятая строка */
  target: number;
  /** Сдвиг поднятой строки за указателем, ограниченный пределами списка */
  dy: number;
  /** Сдвиг поднятой строки до её нового места (куда она «опустится» после отпускания) */
  slot: number;
  /** Сдвиг остальных строк, освобождающих место */
  offsets: Record<string, number>;
  /** Новый порядок; null — строка осталась на месте */
  next: string[] | null;
}

export function computeLayout(rects: readonly RowRect[], id: string, rawDy: number): DragLayout | null {
  const from = rects.findIndex((rect) => rect.id === id);
  if (from < 0) return null;
  const first = rects[0]!;
  const last = rects[rects.length - 1]!;
  const me = rects[from]!;
  const dy = Math.min(last.top + last.height - (me.top + me.height), Math.max(first.top - me.top, rawDy));
  // Сосед уступает место, когда поднятая строка заходит за его середину краем, идущим первым: так строку любой
  // высоты можно довести до конца списка, а обмен происходит, когда строки перекрываются наполовину
  const top = me.top + dy;
  const bottom = top + me.height;
  let target = from;
  rects.forEach((rect, index) => {
    const middle = rect.top + rect.height / 2;
    if (index > from && bottom > middle) target += 1;
    if (index < from && top < middle) target -= 1;
  });

  // Новые места: строки по очереди занимают прежние «ячейки» списка с теми же промежутками между ними
  const order = rects.filter((_, index) => index !== from);
  order.splice(target, 0, me);
  const gaps = rects.slice(1).map((rect, index) => rect.top - (rects[index]!.top + rects[index]!.height));
  const offsets: Record<string, number> = {};
  let place = first.top;
  order.forEach((rect, index) => {
    offsets[rect.id] = place - rect.top;
    place += rect.height + (gaps[index] ?? 0);
  });
  const slot = offsets[id]!;
  delete offsets[id];
  return { id, from, target, dy, slot, offsets, next: target === from ? null : order.map((rect) => rect.id) };
}

export interface DragState {
  id: string;
  /** Состав списка в момент начала: сменился состав — состояние устарело и не применяется */
  key: string;
  phase: "dragging" | "settling";
  /** Сдвиг поднятой строки и остальных строк (нет в списке — 0) */
  dy: number;
  offsets: Record<string, number>;
  /** Порядок, который нужно сохранить, когда строка встанет на место; null — сохранять нечего */
  commit: string[] | null;
  /** Сохранение отправлено (ровно один раз) */
  committed: boolean;
  /** Видели, что список заблокирован на время записи (признак того, что запись началась) */
  sawBusy: boolean;
  /** Строки возвращаются на прежние места, затем состояние снимается */
  ending: boolean;
}

export function startDrag(layout: DragLayout, key: string): DragState {
  return { id: layout.id, key, phase: "dragging", dy: layout.dy, offsets: layout.offsets, commit: null, committed: false, sawBusy: false, ending: false };
}

export function moveDrag(state: DragState, layout: DragLayout): DragState {
  return { ...state, dy: layout.dy, offsets: layout.offsets };
}

/** Отпускание: строка садится на новое место; запись — только если место изменилось */
export function dropDrag(state: DragState, layout: DragLayout): DragState {
  if (layout.next === null) return cancelDrag(state);
  return { ...state, phase: "settling", dy: layout.slot, offsets: layout.offsets, commit: layout.next, committed: false, sawBusy: false, ending: false };
}

/** Отмена (Escape, pointercancel), запись не закончилась изменением порядка, перенос устарел: всё возвращается на места */
export function cancelDrag(state: DragState): DragState {
  return { ...state, phase: "settling", dy: 0, offsets: {}, commit: null, committed: false, sawBusy: false, ending: true };
}

/**
 * Строка села на место: пора отправлять сохранение. Отправляется ровно один раз (после этого `committed`), и
 * только если состав списка тот же и список не заблокирован; иначе перенос отменяется без записи.
 */
export function fireCommit(state: DragState, key: string, disabled: boolean): { state: DragState; save: string[] | null } {
  if (state.phase !== "settling" || !state.commit || state.committed) return { state, save: null };
  if (state.key !== key || disabled) return { state: cancelDrag(state), save: null };
  return { state: { ...state, committed: true }, save: state.commit };
}

/** Применяется ли состояние сейчас: состав списка тот же, а во время самого переноса список не заблокирован */
export function isLive(state: DragState, key: string, disabled: boolean): boolean {
  return state.key === key && (state.phase === "settling" || !disabled);
}

/** Сохранение отправлено и ждёт ответа (строки держатся на новых местах) */
function isPinned(state: DragState): boolean {
  return state.phase === "settling" && state.committed && !state.ending;
}

/**
 * Список заблокировали (запись началась) и разблокировали, а порядок в данных не изменился — запись
 * закончилась отказом: строки возвращаются на прежние места. Если порядок изменился, состояние уже не
 * живое (`isLive`) и сюда не приходит.
 */
export function busyChanged(state: DragState, wasDisabled: boolean, disabled: boolean): DragState {
  if (!isPinned(state)) return state;
  if (!wasDisabled && disabled) return { ...state, sawBusy: true };
  if (wasDisabled && !disabled && state.sawBusy) return cancelDrag(state);
  return state;
}

/** Сохранение отправлено, но список так и не заблокировался: вызов отброшен (например, занято) — откат */
export function commitIgnored(state: DragState): DragState {
  return isPinned(state) && !state.sawBusy ? cancelDrag(state) : state;
}
