import type { ReactNode } from "react";
import { SERVICE_CATEGORY_NAME_MAX, serviceCategoryType, type ServiceCategoryKey } from "@/lib/serviceCategories";
import { serviceFactType, type ServiceFactKey } from "@/lib/serviceFacts";
import { EXPANDED_LIMITS, EXPANDED_PROBLEM_TEXT, type ExpandedProblem } from "@/lib/serviceExpanded";
import { SERVICE_PUBLIC_LIMITS, SERVICE_REPRESENTATION_LABELS, type ServiceRepresentation } from "@/lib/serviceFields";

/** Общее для списка услуг и редактора (задача 20, этап 9; публичный контекст — шаг C3) */

/** Почему услугу нельзя удалить: она в истории заявок — правило lib/db/services.ts, deleteService */
export const HAS_HISTORY_TEXT =
  "Удалить услугу нельзя: она есть в заявках или бронированиях, включая отменённые и отклонённые. Чтобы история оставалась понятной, такую услугу нельзя удалить полностью.";

/** Почему услугу нельзя удалить: она выбрана в блоке «Сервис и забота» на главной */
export const ON_HOME_TEXT =
  "Удалить услугу нельзя: она выбрана в блоке «Сервис и забота» на главной (в том числе выключенном). Сначала уберите её с главной в разделе «Услуги» → «На главной».";

/** Состав блока «Ключевые услуги» — одна фраза для отказа и подсказки редактора */
export const KEY_COMPOSITION_TEXT = `В блоке «Ключевые услуги» на сайте может быть 0 или от ${SERVICE_PUBLIC_LIMITS.keyMin} до ${SERVICE_PUBLIC_LIMITS.keyMax} услуг.`;

/** Отказ записи состава «Ключевых услуг» словами владельца; `title` — заголовок услуги по id */
export function keyCompositionErrorText(data: Record<string, unknown>, title: (id: string) => string): string {
  const name = typeof data.id === "string" ? `«${title(data.id)}»` : "";
  switch (data.error) {
    case "stale":
      return "Состав блока изменили в другой вкладке или на странице услуги. Обновите страницу и выберите состав заново.";
    case "key_count_invalid":
      return `${KEY_COMPOSITION_TEXT} Сейчас выбрано: ${String(data.count)}.`;
    case "duplicate":
      return `Услуга ${name} выбрана дважды.`;
    case "not_found":
      return `Услуги ${name} больше нет — обновите страницу.`;
    case "key_teaser_required":
      return `У ${name} нет текста карточки — заполните его на странице услуги.`;
    case "key_teaser_too_long":
      return `У ${name} текст карточки длиннее ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов — сократите его на странице услуги.`;
    case "key_facts_too_many":
      return `У ${name} фактов больше ${SERVICE_PUBLIC_LIMITS.keyCardFacts} — уберите лишние на странице услуги.`;
    case "key_image_required":
      return `У ${name} нет фото — ключевой услуге оно нужно.`;
    default:
      return "Не удалось сохранить состав. Попробуйте ещё раз.";
  }
}

/** Чего не хватает расширенной для показа — одной фразой */
export function expandedProblemsText(problems: readonly ExpandedProblem[], missingImage: readonly number[] = []): string {
  const items = problems.map((problem) =>
    problem === "feature_image_required" && missingImage.length > 0
      ? `${EXPANDED_PROBLEM_TEXT[problem]} — нет у ${missingImage.length === 1 ? "пункта" : "пунктов"} ${missingImage.join(", ")}`
      : EXPANDED_PROBLEM_TEXT[problem]
  );
  return `Для показа на сайте не хватает: ${items.join("; ")}.`;
}

/** Отказ записи фактов словами владельца */
function factsErrorText(problem: { code?: string; key?: ServiceFactKey } | undefined, max = 4): string {
  const label = problem?.key ? `«${serviceFactType(problem.key).label}»` : "";
  switch (problem?.code) {
    case "too_many":
      return `Фактов может быть не больше ${max}.`;
    case "duplicate":
      return `Факт ${label} выбран дважды — оставьте один.`;
    case "value_missing":
      return `Заполните значение факта ${label} или уберите его.`;
    case "value_too_long":
      return `Значение факта ${label} слишком длинное.`;
    case "price_value_required":
      return "Услуга не предлагается в заявке — у факта «Стоимость» нет цены из заявки. Укажите стоимость для сайта сами или уберите этот факт.";
    default:
      return "Проверьте факты.";
  }
}

/** Отказ ручки услуг словами владельца */
export function serviceErrorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "price_choice_required":
      return "Выберите стоимость услуги в заявке: бесплатно или платно с ценой больше 0 ₽.";
    case "scope_not_allowed":
      return "Услуга считается с человека, поэтому она всегда на номер: на всю заявку её не поставить.";
    case "public_representation_required":
      return "Чтобы показывать услугу на сайте, выберите представление: обычная, ключевая или расширенная.";
    case "public_category_required":
      return "Обычную услугу на сайте нужно отнести к категории — выберите её.";
    case "key_teaser_required":
      return "Ключевой услуге нужен текст карточки — заполните его или не показывайте услугу на сайте.";
    case "key_teaser_too_long":
      return `Текст ключевой карточки — не больше ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов. Сократите его или не показывайте услугу ключевой.`;
    case "promo_teaser_too_long":
      return `Текст промо расширенной услуги — не больше ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов. Сократите его.`;
    case "key_facts_too_many":
      return `У ключевой услуги — не больше ${SERVICE_PUBLIC_LIMITS.keyCardFacts} фактов. Уберите лишние.`;
    case "popup_not_for_key":
      return "У ключевой услуги нет окна подробностей. Чтобы оно было, сделайте услугу обычной.";
    case "key_image_required":
      return "Ключевой услуге нужно фото, а у этой услуги его не будет. Добавьте фото или выберите другое представление, либо не показывайте услугу на сайте.";
    case "media_conflict":
      return "Фото этой услуги изменили в другой вкладке. Ничего не сохранено. Нажмите «Показать актуальные фото» — набранный текст останется — и повторите правки фото.";
    case "media_missing":
      return "Одного из фото больше нет на сервере. Загрузите его заново.";
    case "media_trashed":
      return "Это фото уже удалено из хранилища (оно долго не использовалось). Загрузите его заново.";
    case "media_duplicate":
      return "Одно и то же фото добавлено дважды — оставьте одно.";
    case "media_too_many":
      return "Слишком много фото у одной услуги. Уберите лишние.";
    case "popup_description_required":
      return "Чтобы показывать подробности, заполните их текст — или выключите подробности.";
    case "key_count_invalid":
      return `${KEY_COMPOSITION_TEXT} После этого сохранения их стало бы ${String(data.count)}. Состав блока целиком меняется в разделе «Услуги» → «Страница „Услуги“», блок «Ключевые услуги»: там можно выбрать сразу несколько услуг.`;
    case "expanded_limit":
      return `Расширенных услуг на сайте может быть не больше ${SERVICE_PUBLIC_LIMITS.expandedMax}. Скройте одну из них или выберите другое представление.`;
    case "facts_invalid":
      return factsErrorText(data.problem as { code?: string; key?: ServiceFactKey } | undefined);
    case "info_facts_invalid":
      return `«Полезно знать»: ${factsErrorText(data.problem as { code?: string; key?: ServiceFactKey } | undefined, EXPANDED_LIMITS.infoMax)}`;
    case "expanded_incomplete":
      return `${expandedProblemsText(Array.isArray(data.problems) ? (data.problems as ExpandedProblem[]) : [], Array.isArray(data.missingImage) ? (data.missingImage as number[]) : [])} Ничего не сохранено: дополните страницу или не показывайте услугу на сайте.`;
    case "expanded_conflict":
      return "Фото или пункты страницы этой услуги изменили в другой вкладке. Ничего не сохранено. Нажмите «Показать актуальные» — набранный текст останется — и повторите правки фото и пунктов.";
    case "slug_locked":
      return "Адрес страницы уже закреплён: услуга показывалась на сайте, ссылки на неё могли разойтись.";
    case "slug_taken":
      return "Такой адрес уже у другой услуги — выберите другой.";
    case "features_too_many":
      return `Пунктов может быть не больше ${EXPANDED_LIMITS.featuresMax}.`;
    case "showcase_incomplete":
      return "Чтобы показывать карточку в «Ключевых услугах», заполните текст карточки — или выключите показ.";
    case "has_history":
      return `${HAS_HISTORY_TEXT} Если она больше не нужна, выключите «Предлагать гостям в форме заявки».`;
    case "on_home":
      return `${ON_HOME_TEXT} Чтобы гости не могли её добавить, выключите «Предлагать гостям в форме заявки».`;
    case "name_taken":
      return "Услуга с таким названием уже существует.";
    case "stale":
      return "Список изменился — обновите страницу и повторите.";
    case "not_found":
      return "Услуга не найдена — возможно, её удалили. Обновите страницу.";
    case "invalid_input":
      return "Проверьте заполнение полей.";
    default:
      return "Не удалось сохранить. Попробуйте ещё раз.";
  }
}

/**
 * Отказ при добавлении или снятии услуги с формы заявки (экран «Форма заявки»): те же правила записи,
 * но два отказа здесь нужны другими словами — владелец не в редакторе услуги и ничего не вводит
 */
export function bookingActionErrorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "price_choice_required":
      return "У услуги не выбрана стоимость в заявке — бесплатно или платно. Выберите её на странице услуги.";
    case "facts_invalid":
    case "info_facts_invalid": {
      const problem = data.problem as { code?: string } | undefined;
      if (problem?.code === "price_value_required") {
        return "Услугу нельзя убрать из заявки, пока у неё есть факт «Стоимость» без своего значения: на сайте нечем будет заменить цену из заявки. Укажите стоимость для сайта или уберите этот факт на странице услуги.";
      }
      return serviceErrorText(data);
    }
    default:
      return serviceErrorText(data);
  }
}

/** Отказ записи категории или порядка в ней словами владельца */
export function serviceCategoryErrorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "name_taken":
      return `Так уже называется другая категория${typeof data.key === "string" ? ` («${serviceCategoryType(data.key as ServiceCategoryKey).defaultName}»)` : ""}. Выберите другое название.`;
    case "name_too_long":
      return `Название — не длиннее ${SERVICE_CATEGORY_NAME_MAX} символов.`;
    case "stale":
      return "Услуги в категории изменились — обновите страницу и повторите.";
    case "not_found":
      return "Категория не найдена. Обновите страницу.";
    case "invalid_input":
      return "Не удалось сохранить: список устарел. Обновите страницу.";
    default:
      return "Не удалось сохранить. Попробуйте ещё раз.";
  }
}

const BADGE = "inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium";

/** Название категории на сайте и её показ — для подписей в админке */
export interface CategoryLabel {
  name: string;
  enabled: boolean;
}

/** Как услуга показана на сайте — коротко для списка и заголовка */
export function publicSummary(
  state: {
    visible: boolean;
    representation: ServiceRepresentation | null;
    category: ServiceCategoryKey | null;
  },
  category?: CategoryLabel
): string {
  if (!state.visible) return "Не показывается на сайте";
  if (state.representation === null) return "На сайте";
  const label = SERVICE_REPRESENTATION_LABELS[state.representation];
  if (state.representation === "ordinary" && state.category) {
    const name = category?.name ?? serviceCategoryType(state.category).defaultName;
    return `На сайте: ${label.toLowerCase()} · ${name}${category && !category.enabled ? " (категория скрыта)" : ""}`;
  }
  return `На сайте: ${label.toLowerCase()}`;
}

/** Где услуга сейчас: в форме заявки и на сайте — два независимых состояния */
export function ServiceBadges({
  isActive,
  publicState,
  category,
}: {
  isActive: boolean;
  publicState: { visible: boolean; representation: ServiceRepresentation | null; category: ServiceCategoryKey | null };
  /** Категория обычной услуги: название владельца и показ */
  category?: CategoryLabel;
}) {
  return (
    <>
      <span className={`${BADGE} ${isActive ? "bg-green-100 text-green-800" : "bg-black/5 text-black/60"}`}>
        {isActive ? "Предлагается в заявке" : "Не предлагается в заявке"}
      </span>
      <span className={`${BADGE} ${publicState.visible ? "bg-accent-soft text-accent-deep" : "bg-black/5 text-black/60"}`}>
        {publicSummary(publicState, category)}
      </span>
    </>
  );
}

/** Раздел формы услуги и поле с подписью и подсказкой (редактор услуги, C3; страница расширенной, C8) */
export function Group({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {intro && <p className="mt-1 text-sm opacity-60 max-w-3xl">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Текст ошибки у поля в редакторе услуги: он виден, в отличие от общего правила форм, иначе на нажатие «Сохранить» владелец
 * не получает ответа. Живой регион есть всегда: появившийся вместе с текстом скринридер часто не озвучивает.
 */
export function FieldError({ id, text }: { id: string; text?: string | null }) {
  return (
    <p id={id} aria-live="polite" className="text-sm text-red-700">
      {text && <span className="mt-1 block">{text}</span>}
    </p>
  );
}

export function Field({
  id,
  label,
  hint,
  problem,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  problem?: string;
  /** Пометка «обязательно» у подписи (обязательность для показа на сайте или для записи) */
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0 scroll-mt-6">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {required && <span className="ml-1.5 text-xs font-normal opacity-60">обязательно</span>}
      </label>
      {children}
      {/* Есть всегда: на него ссылается aria-describedby поля */}
      <div id={`${id}-hint`}>
        <p className={hint ? "text-xs opacity-60" : "sr-only"}>{hint}</p>
        <FieldError id={`${id}-problem`} text={problem} />
      </div>
    </div>
  );
}
