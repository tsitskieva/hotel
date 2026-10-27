import { SERVICE_FACTS_MAX, SERVICE_FACT_VALUE_MAX, serviceFactType, type ServiceFactKey } from "@/lib/serviceFacts";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import { SERVICE_PUBLIC_LIMITS, type ServicePopupAction, type ServiceRepresentation } from "@/lib/serviceFields";

/**
 * Правила публичного контекста услуги (задача «Страница услуг», шаг C3), которым не нужна база:
 * их проверяет и редактор (подсказки до сохранения), и запись (lib/db/services.ts — окончательно,
 * по итоговому состоянию, внутри транзакции). Правила, которым нужна база (есть ли фото, сколько
 * показано ключевых и расширенных), — в lib/db/services.ts.
 *
 * Контекст заявки (is_active, цена, способ расчёта) и публичный (показ, представление, категория,
 * факты, pop-up) независимы: один не включает и не выключает другой. Единственная связь — факт
 * «Стоимость»: у предлагаемой в заявке услуги его значение строится из её цены, второй цены нет.
 */

/** Публичный контекст услуги, как его пишет запись */
export interface ServicePublicState {
  /** Показывать на сайте */
  visible: boolean;
  representation: ServiceRepresentation | null;
  category: ServiceCategoryKey | null;
  popupEnabled: boolean;
  popupDescription: string | null;
  popupAction: ServicePopupAction;
}

/** Факт услуги: значение null — у «Стоимости» предлагаемой в заявке услуги (берётся из цены) */
export interface ServiceFactChoice {
  key: ServiceFactKey;
  value: string | null;
}

export type ServicePublicProblem =
  /** Показ на сайте без представления */
  | "public_representation_required"
  /** Обычная на сайте без категории */
  | "public_category_required"
  /** Ключевая на сайте без текста карточки */
  | "key_teaser_required"
  /** Ключевая на сайте с текстом карточки длиннее SERVICE_PUBLIC_LIMITS.cardTeaserMax */
  | "key_teaser_too_long"
  /** Ключевая на сайте без фото */
  | "key_image_required"
  /** Подробности включены без текста */
  | "popup_description_required";

/**
 * Что мешает сохранить публичный контекст (по итоговому состоянию). Скрытая услуга хранит что
 * угодно — требования только к показанной. Пустой список — можно.
 *
 * `checkTeaserLength` — длину текста ключевой проверять сейчас: услугу показывают ключевой впервые.
 * Уже показанная ключевая с прежним длинным текстом остаётся показанной (правки не упираются в текст,
 * который владелец не трогал); новый или изменённый текст запись проверяет сама, до этой функции.
 * Подробности (окно) бывают только у обычной: у ключевой их нет, что бы ни хранилось в колонках.
 */
export function servicePublicProblems(
  state: ServicePublicState,
  card: { teaser: string | null; hasImage: boolean; checkTeaserLength?: boolean }
): ServicePublicProblem[] {
  const problems: ServicePublicProblem[] = [];
  if (state.representation !== "key" && state.popupEnabled && !state.popupDescription?.trim()) problems.push("popup_description_required");
  if (!state.visible) return problems;
  if (state.representation === null) problems.push("public_representation_required");
  if (state.representation === "ordinary" && state.category === null) problems.push("public_category_required");
  if (state.representation === "key") {
    if (!card.teaser?.trim()) problems.push("key_teaser_required");
    else if (card.checkTeaserLength !== false && cardTeaserTooLong(card.teaser)) problems.push("key_teaser_too_long");
    if (!card.hasImage) problems.push("key_image_required");
  }
  return problems;
}

/**
 * Короткое описание карточки длиннее общего лимита — и текст карточки ключевой, и текст промо
 * расширенной (длина — как у поля в браузере, после обрезки краёв)
 */
export function cardTeaserTooLong(teaser: string | null | undefined): boolean {
  return (teaser?.trim().length ?? 0) > SERVICE_PUBLIC_LIMITS.cardTeaserMax;
}

/** Фактов («тегов») у ключевой карточки больше, чем можно */
export function keyFactsTooMany(count: number): boolean {
  return count > SERVICE_PUBLIC_LIMITS.keyCardFacts;
}

/** Допустимое число показанных ключевых: 0 или от keyMin до keyMax */
export function keyCountAllowed(count: number): boolean {
  return count === 0 || (count >= SERVICE_PUBLIC_LIMITS.keyMin && count <= SERVICE_PUBLIC_LIMITS.keyMax);
}

export type ServiceFactsProblem =
  | { code: "too_many" }
  | { code: "duplicate"; key: ServiceFactKey }
  | { code: "value_missing"; key: ServiceFactKey }
  | { code: "value_too_long"; key: ServiceFactKey }
  /** «Стоимость» у услуги, которая не предлагается в заявке, без своего значения */
  | { code: "price_value_required" };

/**
 * Что не так с набором фактов при данном «предлагается в заявке»; null — можно писать.
 * У предлагаемой услуги «Стоимость» не вводится (значение — из цены), у непредлагаемой — вводится.
 */
export function serviceFactsProblem(
  facts: readonly ServiceFactChoice[],
  isActive: boolean,
  /** Свой набор с тем же справочником (C8, «Полезно знать») — свои лимиты; по умолчанию — факты услуги */
  limits: { max: number; valueMax: number } = { max: SERVICE_FACTS_MAX, valueMax: SERVICE_FACT_VALUE_MAX }
): ServiceFactsProblem | null {
  if (facts.length > limits.max) return { code: "too_many" };
  const seen = new Set<ServiceFactKey>();
  for (const fact of facts) {
    if (seen.has(fact.key)) return { code: "duplicate", key: fact.key };
    seen.add(fact.key);
    const auto = isActive && serviceFactType(fact.key).source === "booking_price";
    if (auto) continue;
    const value = fact.value?.trim() ?? "";
    if (value === "") return fact.key === "price" ? { code: "price_value_required" } : { code: "value_missing", key: fact.key };
    if (value.length > limits.valueMax) return { code: "value_too_long", key: fact.key };
  }
  return null;
}

/**
 * Набор, который кладёт запись: значения обрезаны; у «Стоимости» предлагаемой услуги значения нет —
 * своя цена строкой не хранится, иначе она разошлась бы с ценой заявки
 */
export function normalizeServiceFacts(facts: readonly ServiceFactChoice[], isActive: boolean): ServiceFactChoice[] {
  return facts.map((fact) => ({
    key: fact.key,
    value: isActive && serviceFactType(fact.key).source === "booking_price" ? null : (fact.value?.trim() ?? null),
  }));
}

/**
 * Стоимость услуги в заявке — явный выбор владельца (шаг C3): «Бесплатно» — цена 0, «Платно» —
 * цена больше 0 и способ расчёта. Отдельной колонки нет: у предлагаемой услуги цена 0 однозначно
 * значит «бесплатно». У непредлагаемой 0 — ещё не решено (так создаёт услугу перенос возможностей
 * отеля, C2): при включении в заявку владелец выбирает сам, запись без явной цены отклоняет
 * (`price_choice_required`, lib/db/services.ts). null — не выбрано.
 */
export type ServiceCostMode = "free" | "paid";

export function serviceCostMode(isActive: boolean, price: number): ServiceCostMode | null {
  if (price > 0) return "paid";
  return isActive ? "free" : null;
}
