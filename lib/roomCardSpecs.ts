/**
 * Характеристики первого уровня на карточке категории номера: фиксированная библиотека типов.
 * Владелец выбирает для категории 0–4 типа и их порядок (room_category_specs), но не заводит свои
 * типы и не меняет подписи и иконки. Иконка — по ключу (components/room-card/RoomCardIcons.tsx).
 *
 * Вместимость берёт значение из системной вместимости категории при чтении: вводить его нельзя,
 * иначе карточка могла бы разойтись с бронированием. У остальных типов, включая Площадь, значение
 * вводит владелец («31 м²»); поле площади категории карточка не читает. Оснащение номера (кондиционер, мини-бар, сейф…) —
 * не характеристики, а удобства второго уровня (lib/db/amenities.ts).
 *
 * Модуль без БД: его читают сайт (lib/rooms.ts), запись (lib/db/rooms.ts), проверка ручки и редактор.
 */

export type RoomCardSpecKey =
  | "area"
  | "capacity"
  | "view"
  | "rooms"
  | "floor"
  | "balcony"
  | "feature"
  | "beds"
  | "location";

export interface RoomCardSpecType {
  key: RoomCardSpecKey;
  label: string;
  /** Откуда значение: из системной вместимости или вводит владелец */
  source: "capacity" | "manual";
  /** Подсказка в редакторе: что сюда писать (у автоматических — откуда значение) */
  hint: string;
}

export const ROOM_CARD_SPEC_TYPES: readonly RoomCardSpecType[] = [
  { key: "area", label: "Площадь", source: "manual", hint: "Например: 31 м², 42 м²" },
  { key: "capacity", label: "Вместимость", source: "capacity", hint: "Берётся из системной вместимости категории" },
  { key: "view", label: "Вид", source: "manual", hint: "Например: на море, на горы, на город, на сад, на бассейн" },
  { key: "rooms", label: "Количество комнат", source: "manual", hint: "Например: 1 комната, 2 комнаты, спальня + гостиная" },
  { key: "floor", label: "Этаж", source: "manual", hint: "Например: 3 этаж, верхний этаж, мансардный этаж" },
  { key: "balcony", label: "Балкон / терраса", source: "manual", hint: "Например: балкон, терраса, французский балкон, 2 балкона" },
  {
    key: "feature",
    label: "Особенность номера",
    source: "manual",
    hint: "Например: панорамный, угловой, двухуровневый, с отдельной спальней. Про само пространство — оснащение отмечайте в удобствах",
  },
  { key: "beds", label: "Спальные места", source: "manual", hint: "Например: King Size, 2 односпальные, King Size + диван" },
  { key: "location", label: "Расположение", source: "manual", hint: "Например: главный корпус, отдельный корпус, у бассейна, рядом с пляжем" },
];

export const ROOM_CARD_SPEC_KEYS = ROOM_CARD_SPEC_TYPES.map((type) => type.key) as [RoomCardSpecKey, ...RoomCardSpecKey[]];

/** Сколько характеристик может быть у категории */
export const ROOM_CARD_SPECS_MAX = 4;
/** Длина ручного значения */
export const ROOM_CARD_SPEC_VALUE_MAX = 30;
/** Длина капсулы над названием (поле context_label) — прежний предел поля, чтобы сохранённые значения не стали ошибкой */
export const ROOM_CARD_CAPSULE_MAX = 60;

/** Примеры капсулы для редактора — только подсказка, список не закрытый */
export const ROOM_CARD_CAPSULE_EXAMPLES = [
  "Завтрак включён",
  "Новая категория",
  "Популярный выбор",
  "Для семей",
  "Лучший вид",
  "−5% при проживании от 5 ночей",
] as const;

export function isRoomCardSpecKey(value: string): value is RoomCardSpecKey {
  return (ROOM_CARD_SPEC_KEYS as readonly string[]).includes(value);
}

export function roomCardSpecType(key: RoomCardSpecKey): RoomCardSpecType {
  return ROOM_CARD_SPEC_TYPES.find((type) => type.key === key)!;
}

export function isAutoSpec(key: RoomCardSpecKey): boolean {
  return roomCardSpecType(key).source !== "manual";
}

/** Выбор характеристики в редакторе и в записи: у автоматической значения нет */
export interface RoomCardSpecChoice {
  key: RoomCardSpecKey;
  value: string | null;
}

/** Характеристика, готовая к показу */
export interface RoomCardSpec {
  key: RoomCardSpecKey;
  label: string;
  value: string;
}

function guestsGenitive(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  return mod10 === 1 && mod100 !== 11 ? "гостя" : "гостей";
}

/** «31 м²», «24,5 м²» — так переход переносит площадь категории в ручное значение */
export function formatArea(area: number): string {
  return `${area.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} м²`;
}

/** «до 2 гостей», «до 1 гостя» */
export function formatCapacity(capacity: number): string {
  return `до ${capacity} ${guestsGenitive(capacity)}`;
}

/**
 * Значения для показа. Вместимость — из системного поля; без него (только у черновика)
 * характеристика не выводится. Ручная без значения и неизвестный ключ — не выводятся: пустых
 * элементов на карточке не бывает. Порядок — как выбран.
 */
export function resolveRoomCardSpecs(
  choices: readonly { key: string; value: string | null }[],
  fields: { capacity: number | null }
): RoomCardSpec[] {
  const result: RoomCardSpec[] = [];
  for (const choice of choices) {
    if (!isRoomCardSpecKey(choice.key)) continue;
    const type = roomCardSpecType(choice.key);
    let value: string | null;
    if (type.source === "capacity") value = fields.capacity !== null ? formatCapacity(fields.capacity) : null;
    else value = choice.value?.trim() || null;
    if (value) result.push({ key: type.key, label: type.label, value });
    if (result.length === ROOM_CARD_SPECS_MAX) break;
  }
  return result;
}

export type RoomCardSpecsProblem =
  | { code: "too_many" }
  | { code: "duplicate"; key: RoomCardSpecKey }
  | { code: "value_missing"; key: RoomCardSpecKey };

/** Что не так с набором характеристик перед записью; null — можно писать */
export function roomCardSpecsProblem(choices: readonly RoomCardSpecChoice[]): RoomCardSpecsProblem | null {
  if (choices.length > ROOM_CARD_SPECS_MAX) return { code: "too_many" };
  const seen = new Set<RoomCardSpecKey>();
  for (const choice of choices) {
    if (seen.has(choice.key)) return { code: "duplicate", key: choice.key };
    seen.add(choice.key);
    if (!isAutoSpec(choice.key) && !choice.value?.trim()) return { code: "value_missing", key: choice.key };
  }
  return null;
}

/** Набор, который запись кладёт в базу: у автоматических значение не хранится */
export function normalizeRoomCardSpecs(choices: readonly RoomCardSpecChoice[]): RoomCardSpecChoice[] {
  return choices.map((choice) => ({ key: choice.key, value: isAutoSpec(choice.key) ? null : choice.value?.trim() ?? null }));
}

// ── Системная капсула /booking ───────────────────────────────────────────────────────────────

/**
 * Остаток номеров категории на выбранные даты (ответ /api/availability/stay) → системная капсула
 * карточки. null — системной нет (даты не выбраны, проверка идёт или свободно 3 и больше), тогда
 * карточка показывает капсулу владельца. В базе не хранится.
 */
export function availabilityCapsule(free: number | null): { kind: "none" | "last"; free: number } | null {
  if (free === null) return null;
  if (free <= 0) return { kind: "none", free: 0 };
  if (free <= 2) return { kind: "last", free };
  return null;
}

/** Капсула над названием карточки: системная — остаток номеров, владельца — `contextLabel` */
export interface RoomCardCapsule {
  text: string;
  tone: "owner" | "alert" | "muted";
}

/**
 * Какая капсула стоит на карточке. Приоритет: системная по остатку (только на /booking, когда
 * наличие на даты известно) → капсула владельца → никакой. `free` — null, если наличие не известно.
 */
export function roomCardCapsule(
  free: number | null,
  ownerLabel: string,
  texts: { fewLeft: (params: { free: number }) => string; noneLeft: string }
): RoomCardCapsule | null {
  const left = availabilityCapsule(free);
  if (left?.kind === "none") return { text: texts.noneLeft, tone: "muted" };
  if (left?.kind === "last") return { text: texts.fewLeft({ free: left.free }), tone: "alert" };
  const owner = ownerLabel.trim();
  return owner ? { text: owner, tone: "owner" } : null;
}
