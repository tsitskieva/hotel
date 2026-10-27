/**
 * Геометрия карты «Чем заняться» без Leaflet и без DOM: разведение перекрывающихся меток и допуск «вид карты отличается от
 * общего обзора». Чистые функции — их зовёт компонент карты и проверяет `check:leisure` на фикстурах.
 *
 * Разведение. Все размеры — в пикселях экрана при ТЕКУЩЕМ масштабе. Метка отеля стоит на настоящих координатах; соседняя метка
 * места, которая перекрывает домик, его подпись или уже стоящую метку, отводится в свободную сторону, а настоящее положение
 * показывает тонкая линия (рисует компонент). Результат зависит только от масштаба, состава мест и размеров метки отеля — не
 * от выбора, не от сдвига карты и не от перерисовок, поэтому метки не прыгают. Дальше от соседей, чем нужно, метка
 * не отводится: при приближении перекрытие исчезает, и она возвращается на своё место сама.
 */

export interface Px {
  x: number;
  y: number;
}

/** Радиус метки места по факту: значок 36 px вместе со светлой обводкой. От выбора размер не зависит — разведение не должно двигаться при выборе */
export const PIN_RADIUS = 18;
/** Зазор между краями меток: заметный просвет, но не «воздух» — при 5 px (на экране с учётом округления положений не меньше 4 px) метки читаются отдельными и линия остаётся короткой */
export const PIN_GAP = 5;
/** Поиск ближайшего свободного места: шаг по расстоянию от настоящей точки (px), предел и число направлений */
const SEARCH_STEP = 1;
const SEARCH_MAX = 160;
const DIRECTIONS = 72;
/** Положение внутри области обзора предпочтительно, только если оно не дальше ближайшего свободного больше чем на столько px */
const AREA_SLACK = 6;

export interface SpreadHotel {
  center: Px;
  /** Радиус значка отеля */
  radius: number;
  /** Подпись под значком: полуширина и вертикальные границы относительно центра; null — подписи нет */
  label: { halfWidth: number; top: number; bottom: number } | null;
}

/** Куда отводить метку в первую очередь: прямоугольник в пикселях (поля обзора), чтобы отведённая метка не уходила за край кадра */
export interface SpreadArea {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SpreadItem {
  id: string;
  p: Px;
}

const distance = (a: Px, b: Px) => Math.hypot(a.x - b.x, a.y - b.y);

/** Перекрывает ли метка места, стоящая в `at`, значок или подпись отеля */
function hitsHotel(at: Px, hotel: SpreadHotel): boolean {
  if (distance(at, hotel.center) < hotel.radius + PIN_RADIUS + PIN_GAP) return true;
  const label = hotel.label;
  if (!label) return false;
  const left = hotel.center.x - label.halfWidth;
  const right = hotel.center.x + label.halfWidth;
  const top = hotel.center.y + label.top;
  const bottom = hotel.center.y + label.bottom;
  const nearestX = Math.min(Math.max(at.x, left), right);
  const nearestY = Math.min(Math.max(at.y, top), bottom);
  return Math.hypot(at.x - nearestX, at.y - nearestY) < PIN_RADIUS + PIN_GAP;
}

const hitsPin = (at: Px, other: Px) => distance(at, other) < PIN_RADIUS * 2 + PIN_GAP;

/**
 * Отводы меток: id → смещение в пикселях (только у тех, кого нужно отвести). Порядок мест — порядок каталога: первое остаётся
 * на месте, следующее с ним совпавшее или перекрытое отводится на МИНИМАЛЬНОЕ смещение: ищется ближайшее к настоящей точке
 * положение, где между краями меток остаётся зазор PIN_GAP (расстояние растёт с шагом 1 px, на каждом расстоянии перебираются
 * направления). Свободно — значит не задевает домик, его подпись, уже поставленные метки и настоящие места ещё не обработанных
 * меток. Направление к центру тяжести всех точек выбирается только среди равноудалённых положений и расстояние не увеличивает;
 * положение внутри области обзора берётся, лишь если оно не дальше ближайшего больше чем на AREA_SLACK. Нет свободного
 * положения — метка остаётся на месте (на практике недостижимо).
 */
export function spreadMarkers(items: SpreadItem[], hotel: SpreadHotel | null, area?: SpreadArea): Map<string, Px> {
  const offsets = new Map<string, Px>();
  if (items.length === 0) return offsets;
  const all = [...items.map((item) => item.p), ...(hotel ? [hotel.center] : [])];
  const centroid = { x: all.reduce((sum, p) => sum + p.x, 0) / all.length, y: all.reduce((sum, p) => sum + p.y, 0) / all.length };

  // Направления по близости к «внутрь» (0, +1, −1, +2, −2 … шагов); порядок фиксирован, результат детерминирован
  const steps = Array.from({ length: DIRECTIONS }, (_, i) => (i % 2 === 0 ? i / 2 : -(i + 1) / 2));
  const inside = (at: Px) => !area || (at.x >= area.minX && at.x <= area.maxX && at.y >= area.minY && at.y <= area.maxY);

  const placed: Px[] = [];
  items.forEach((item, index) => {
    const later = items.slice(index + 1).map((other) => other.p);
    const collides = (at: Px, obstacles: Px[]) => (hotel ? hitsHotel(at, hotel) : false) || obstacles.some((other) => hitsPin(at, other));
    if (!collides(item.p, placed)) {
      placed.push(item.p);
      return;
    }
    let inward = Math.atan2(centroid.y - item.p.y, centroid.x - item.p.x);
    if (distance(centroid, item.p) < 1) inward = Math.PI / 2;
    const obstacles = [...placed, ...later];

    let nearest: { at: Px; radius: number } | null = null;
    let nearestInside: Px | null = null;
    for (let radius = SEARCH_STEP; radius <= SEARCH_MAX; radius += SEARCH_STEP) {
      // Ближе, чем ближайшее свободное положение плюс допуск, внутри области искать незачем
      if (nearest && radius > nearest.radius + AREA_SLACK) break;
      for (const step of steps) {
        const angle = inward + (step * 2 * Math.PI) / DIRECTIONS;
        const at = { x: item.p.x + radius * Math.cos(angle), y: item.p.y + radius * Math.sin(angle) };
        if (collides(at, obstacles)) continue;
        if (!nearest) nearest = { at, radius };
        if (inside(at)) {
          nearestInside = at;
          break;
        }
      }
      if (nearestInside || (nearest && !area)) break;
    }
    const chosen = nearestInside ?? nearest?.at ?? null;
    if (!chosen) {
      placed.push(item.p);
      return;
    }
    offsets.set(item.id, { x: chosen.x - item.p.x, y: chosen.y - item.p.y });
    placed.push(chosen);
  });
  return offsets;
}

/** Допуски кнопки «Вернуть общий вид»: показать — при большем расхождении, скрыть — при меньшем (без мигания из-за округления) */
export const VIEW_ZOOM_TOLERANCE = 0.05;
export const VIEW_SHOW_PX = 10;
export const VIEW_HIDE_PX = 6;

/**
 * Отличается ли текущий вид от общего обзора: масштаб и положение центра (в пикселях экрана относительно центра обзора).
 * `currentlyDiffers` даёт гистерезис: уже показанная кнопка скрывается только при возврате ближе, чем она показывается.
 */
export function viewDiffers(zoomDelta: number, centerOffsetPx: number, currentlyDiffers: boolean): boolean {
  if (Math.abs(zoomDelta) > VIEW_ZOOM_TOLERANCE) return true;
  return centerOffsetPx > (currentlyDiffers ? VIEW_HIDE_PX : VIEW_SHOW_PX);
}
