/**
 * Типизированные факты публичной услуги: фиксированный справочник разработчика. Владелец
 * выбирает для услуги 0–4 типа, вводит значение и задаёт порядок (service_facts), но не заводит
 * свои типы и не выбирает иконку: иконка — у типа. Ключ — стабильный: на него ссылается
 * service_facts.fact_key.
 *
 * «Стоимость» у услуги, которая предлагается в форме заявки, не вводится: значение строится из
 * цены и способа расчёта услуги при чтении (одна цена на сайте и в заявке, CLAUDE.md, правило 5),
 * а service_facts.value у неё пустое. У услуги, которая в заявке не участвует, — обычное ручное
 * значение. Лимит 4, непустое ручное значение и правило «Стоимости» держит запись.
 *
 * Модуль без БД: его будут читать сайт, запись, проверка ручки и редактор.
 */

export type ServiceFactKey =
  | "hours"
  | "price"
  | "booking"
  | "capacity"
  | "location"
  | "duration"
  | "age"
  | "availability"
  | "restriction"
  | "bring";

/**
 * Иконка типа факта. clock и wallet уже нарисованы (components/services/ServiceIcons.tsx);
 * остальные рисуются там же, когда факты начнёт показывать сайт.
 */
export type ServiceFactIcon =
  | "clock"
  | "wallet"
  | "booking"
  | "capacity"
  | "location"
  | "duration"
  | "age"
  | "availability"
  | "restriction"
  | "bring";

export interface ServiceFactType {
  key: ServiceFactKey;
  label: string;
  icon: ServiceFactIcon;
  /**
   * Откуда значение: вводит владелец или — у предлагаемой в заявке услуги — цена и способ
   * расчёта услуги
   */
  source: "manual" | "booking_price";
}

export const SERVICE_FACT_TYPES: readonly ServiceFactType[] = [
  { key: "hours", label: "Время работы", icon: "clock", source: "manual" },
  { key: "price", label: "Стоимость", icon: "wallet", source: "booking_price" },
  { key: "booking", label: "Предварительная запись / заявка", icon: "booking", source: "manual" },
  { key: "capacity", label: "Вместимость", icon: "capacity", source: "manual" },
  { key: "location", label: "Расположение", icon: "location", source: "manual" },
  { key: "duration", label: "Продолжительность", icon: "duration", source: "manual" },
  { key: "age", label: "Возрастные ограничения", icon: "age", source: "manual" },
  { key: "availability", label: "Доступность", icon: "availability", source: "manual" },
  { key: "restriction", label: "Ограничение", icon: "restriction", source: "manual" },
  { key: "bring", label: "Что взять с собой", icon: "bring", source: "manual" },
];

export const SERVICE_FACT_KEYS = SERVICE_FACT_TYPES.map((type) => type.key) as [ServiceFactKey, ...ServiceFactKey[]];

/** Сколько фактов может быть у услуги */
export const SERVICE_FACTS_MAX = 4;
/** Длина ручного значения — прежний предел короткого факта и расписания */
export const SERVICE_FACT_VALUE_MAX = 80;

export function isServiceFactKey(value: string): value is ServiceFactKey {
  return (SERVICE_FACT_KEYS as readonly string[]).includes(value);
}

export function serviceFactType(key: ServiceFactKey): ServiceFactType {
  return SERVICE_FACT_TYPES.find((type) => type.key === key)!;
}
