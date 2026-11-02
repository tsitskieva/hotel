import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import {
  EXPANDED_LIMITS,
  EXPANDED_PROBLEM_TEXT,
  expandedProblems,
  featuresWithoutImage,
  infoFactsProblem,
  PAGE_MEDIA_SLOTS,
  resolveTitle,
  sameFeatures,
  type ExpandedCta,
  type ExpandedProblem,
  type ExpandedTexts,
  type PageMediaSlot,
  type ServiceFeature,
} from "@/lib/serviceExpanded";
import { serviceFactType, type ServiceFactKey } from "@/lib/serviceFacts";
import {
  bookingScopeSelectable,
  SERVICE_LIMITS,
  SERVICE_PUBLIC_LIMITS,
  type ServicePopupAction,
  type ServiceRepresentation,
  type ServiceShowcaseFields,
} from "@/lib/serviceFields";
import { buildMediaPatch, normalizeAlt, sameMediaState, toPhotoForms, type PhotoForm, type ServiceMediaImage } from "@/lib/serviceMedia";
import {
  keyCountAllowed,
  cardTeaserTooLong,
  keyFactsTooMany,
  serviceCostMode,
  serviceFactsProblem,
  servicePublicProblems,
  type ServiceCostMode,
  type ServiceFactChoice,
  type ServicePublicState,
} from "@/lib/servicePublicRules";
import { SLUG_PATTERN } from "@/lib/slug";
import type { ServiceExpandedAdmin, ServiceFeatureAdmin } from "@/lib/db/services";
import type { BookingScope, ServiceStatus, ServiceUnit } from "@/types";

/**
 * Черновик редактора услуги без разметки и без базы (только типы из lib/db/services — стираются):
 * из черновика и того, что отдал сервер, получаются PATCH (только изменённое), блокеры сохранения,
 * рекомендации и состояние секций. Редактор, панель «Сохранить» и проверка `check:service-editor`
 * считают одним кодом.
 *
 * Правила готовности не дублируются: используются те же `servicePublicProblems`, `expandedProblems`,
 * `serviceFactsProblem`, `infoFactsProblem`, что и у записи (lib/db/services.ts). Решает всё равно
 * сервер: локальный список блокеров — подсказка до отправки, а не гарантия успешного PATCH.
 *
 * Два разных вывода:
 * - `blockers` — то, что запись отклонит независимо от показа на сайте или при показе (поэтому
 *   неполный черновик скрытой услуги блокеров не даёт);
 * - `gaps` / состояние секций — чего не хватает для показа; рекомендация, а не запрет.
 */

// ── Типы формы ───────────────────────────────────────────────────────────────────────────────

/** Услуга для редактора — из lib/db/services.ts (ServiceAdmin) */
export interface EditableService {
  id: string;
  name: string;
  description: string;
  price: number;
  unit: ServiceUnit;
  isActive: boolean;
  /** Явный выбор «на номер / на всю заявку»; null — действует правило (lib/serviceFields.ts) */
  bookingScopeChoice: BookingScope | null;
  showcase: ServiceShowcaseFields;
  public: ServicePublicState;
  facts: ServiceFactChoice[];
  images: ServiceMediaImage[];
  /** Страница и промо расширенной услуги (C8) */
  expanded: ServiceExpandedAdmin;
  usedInBookings: boolean;
  onHome: boolean;
}

/** Факт в форме: у «Стоимости» предлагаемой услуги значение не вводится (пустая строка) */
export interface FactForm {
  key: ServiceFactKey;
  value: string;
}

type TextKey = Exclude<keyof ExpandedTexts, "cta">;

/** Пункт в форме: `key` — только для React и фокуса */
export interface FeatureForm {
  key: number;
  title: string;
  description: string;
  fact: string;
  photo: PhotoForm | null;
}

export interface ExpandedForm {
  slug: string;
  texts: Record<TextKey, string>;
  cta: ExpandedCta;
  photos: Record<PageMediaSlot, PhotoForm[]>;
  features: FeatureForm[];
  infoFacts: FactForm[];
}

/** Фото мест и пункты так, как их отдал сервер: база для сравнения и `expected` правки */
export interface ExpandedBase {
  pageMedia: Record<PageMediaSlot, ServiceMediaImage[]>;
  features: ServiceFeatureAdmin[];
}

export interface ServiceDraft {
  name: string;
  description: string;
  /** Бесплатно или платно; "" — не выбрано (непредлагаемая услуга с ценой 0, см. serviceCostMode) */
  costMode: ServiceCostMode | "";
  /** Цена платной услуги; у бесплатной не вводится */
  price: string;
  unit: ServiceUnit;
  isActive: boolean;
  bookingScope: BookingScope | null;
  visible: boolean;
  representation: ServiceRepresentation | "";
  category: ServiceCategoryKey | "";
  cardStatus: ServiceStatus | "";
  displayName: string;
  detailDescription: string;
  facts: FactForm[];
  popupEnabled: boolean;
  popupDescription: string;
  popupAction: ServicePopupAction;
  /** Фото по порядку: первое — главное. Правятся в форме, пишутся по «Сохранить» */
  photos: PhotoForm[];
  expanded: ExpandedForm;
}

/** Фото и пункты, на которые опирается черновик (`expected` правки) */
export interface DraftBases {
  media: ServiceMediaImage[];
  expanded: ExpandedBase;
}

export type EditorTab = "basic" | "booking" | "site";
export type ExpandedSubtab = "promo" | "page";

export const EXPANDED_SECTIONS = ["first", "about", "features", "gallery", "info", "cta"] as const;
export type ExpandedSection = (typeof EXPANDED_SECTIONS)[number];

export const EXPANDED_SECTION_TITLES: Record<ExpandedSection, string> = {
  first: "Первый экран",
  about: "Об услуге",
  features: "Возможности",
  gallery: "Галерея",
  info: "Полезно знать",
  cta: "Финальная кнопка",
};

/** Рекомендуемая длина текстов, определяющих высоту первого экрана и промо (символы). Не правило записи */
export const ADVICE = { title: 50, intro: 180, aboutText: 700, promoTitle: 50 } as const;

// ── Перенос между сервером и формой ──────────────────────────────────────────────────────────

export const TEXT_KEYS: TextKey[] = ["label", "title", "intro", "aboutHeading", "aboutText", "featuresHeading", "infoHeading", "promoLabel", "promoTitle", "promoTeaser"];

let featureCounter = 0;

/** Новый ключ пункта в форме (React и фокус) */
export const nextFeatureKey = () => ++featureCounter;

export const featureForms = (features: ServiceFeatureAdmin[]): FeatureForm[] =>
  features.map((feature) => ({
    key: nextFeatureKey(),
    title: feature.title ?? "",
    description: feature.description ?? "",
    fact: feature.fact ?? "",
    photo: feature.mediaId !== null && feature.path ? { mediaId: feature.mediaId, path: feature.path, alt: feature.alt ?? "" } : null,
  }));

export function toExpandedDraft(expanded: ServiceExpandedAdmin): ExpandedForm {
  return {
    slug: expanded.slug ?? "",
    texts: Object.fromEntries(TEXT_KEYS.map((key) => [key, expanded.texts[key] ?? ""])) as Record<TextKey, string>,
    cta: expanded.texts.cta,
    photos: Object.fromEntries(PAGE_MEDIA_SLOTS.map((slot) => [slot, toPhotoForms(expanded.pageMedia[slot])])) as Record<PageMediaSlot, PhotoForm[]>,
    features: featureForms(expanded.features),
    infoFacts: expanded.infoFacts.map((fact) => ({ key: fact.key, value: fact.value ?? "" })),
  };
}

export function toDraft(service: EditableService): ServiceDraft {
  return {
    name: service.name,
    description: service.description,
    costMode: serviceCostMode(service.isActive, service.price) ?? "",
    price: service.price > 0 ? String(service.price) : "",
    unit: service.unit,
    isActive: service.isActive,
    bookingScope: service.bookingScopeChoice,
    visible: service.public.visible,
    representation: service.public.representation ?? "",
    category: service.public.category ?? "",
    cardStatus: service.showcase.cardStatus ?? "",
    displayName: service.showcase.displayName ?? "",
    detailDescription: service.showcase.detailDescription ?? "",
    facts: service.facts.map((fact) => ({ key: fact.key, value: fact.value ?? "" })),
    popupEnabled: service.public.popupEnabled,
    popupDescription: service.public.popupDescription ?? "",
    popupAction: service.public.popupAction,
    photos: toPhotoForms(service.images),
    expanded: toExpandedDraft(service.expanded),
  };
}

export const basesOf = (service: EditableService): DraftBases => ({
  media: service.images,
  expanded: { pageMedia: service.expanded.pageMedia, features: service.expanded.features },
});

/** Фото мест и пункты из состояния сервера, тексты формы — как есть */
export function withCurrentMedia(form: ExpandedForm, base: ExpandedBase): ExpandedForm {
  return {
    ...form,
    photos: Object.fromEntries(PAGE_MEDIA_SLOTS.map((slot) => [slot, toPhotoForms(base.pageMedia[slot])])) as Record<PageMediaSlot, PhotoForm[]>,
    features: featureForms(base.features),
  };
}

const stateOfImages = (images: ServiceMediaImage[]) => images.map(({ mediaId, alt }) => ({ mediaId, alt }));
const featureState = (features: ServiceFeatureAdmin[]): ServiceFeature[] =>
  features.map(({ title, description, fact, mediaId, alt }) => ({ title, description, fact, mediaId, alt }));

/**
 * 409 `expanded_conflict`: берём актуальное только там, где сервер ушёл от базы, на которую опирался
 * черновик (отдельные места фото и список пунктов). Остальные места, тексты и их `expected` остаются.
 * `replaced` — что именно заменено (для сообщения)
 */
export function takeCurrentExpanded(
  form: ExpandedForm,
  base: ExpandedBase,
  current: ExpandedBase
): { form: ExpandedForm; base: ExpandedBase; replaced: (PageMediaSlot | "features")[] } {
  const nextBase: ExpandedBase = { pageMedia: { ...base.pageMedia }, features: base.features };
  const nextForm: ExpandedForm = { ...form, photos: { ...form.photos } };
  const replaced: (PageMediaSlot | "features")[] = [];
  for (const slot of PAGE_MEDIA_SLOTS) {
    if (sameMediaState(stateOfImages(base.pageMedia[slot]), stateOfImages(current.pageMedia[slot]))) continue;
    nextBase.pageMedia[slot] = current.pageMedia[slot];
    nextForm.photos[slot] = toPhotoForms(current.pageMedia[slot]);
    replaced.push(slot);
  }
  if (!sameFeatures(featureState(base.features), featureState(current.features))) {
    nextBase.features = current.features;
    nextForm.features = featureForms(current.features);
    replaced.push("features");
  }
  return { form: nextForm, base: nextBase, replaced };
}

// ── Значения для записи ──────────────────────────────────────────────────────────────────────

/** Текст, как его хранит база: обрезан по краям, пустой — null */
export function textValue(raw: string): string | null {
  const value = raw.trim();
  return value === "" ? null : value;
}

/** Факты формы так, как их пишет запись: у «Стоимости» предлагаемой услуги значения нет */
export function factChoices(facts: FactForm[], isActive: boolean): ServiceFactChoice[] {
  return facts.map((fact) => ({
    key: fact.key,
    value: isActive && serviceFactType(fact.key).source === "booking_price" ? null : textValue(fact.value),
  }));
}

export const featureOf = (form: FeatureForm): ServiceFeature => ({
  title: textValue(form.title),
  description: textValue(form.description),
  fact: textValue(form.fact),
  mediaId: form.photo?.mediaId ?? null,
  alt: form.photo ? normalizeAlt(form.photo.alt) : null,
});

// ── Результат ────────────────────────────────────────────────────────────────────────────────

export type ProblemKey =
  | "name"
  | "cost"
  | "price"
  | "representation"
  | "category"
  | "detailDescription"
  | "image"
  | "popupDescription"
  | "promoTeaser"
  | "keyFacts"
  | "composition"
  | "expanded"
  | "slug";

/** Куда «Перейти» ведёт, чтобы показать проблему */
export interface Reveal {
  subtab?: ExpandedSubtab;
  section?: ExpandedSection;
  /** Открыть блок «Подробности» обычной услуги: поле лежит внутри него */
  details?: boolean;
}

export interface Blocker {
  id: string;
  tab: EditorTab;
  text: string;
  /** id элемента, на который ставится фокус */
  anchor?: string;
  reveal?: Reveal;
  /**
   * Общее условие готовности, которое не выражается ошибкой одного поля (нет обязательного фото, не заполнен раздел, состав блока).
   * Такие блокеры остаются видимым сообщением; ошибки конкретных полей видны только у самих полей.
   */
  general?: boolean;
}

export type SectionStatus = "filled" | "missing" | "optional-empty" | "off";

export interface SectionState {
  status: SectionStatus;
  /** «Заполнено» / «Нужно заполнить» / «Не добавлено» / «Выключена» / «Включена» */
  label: string;
  summary: string;
  problems: ExpandedProblem[];
}

export const SECTION_OF_PROBLEM: Record<ExpandedProblem, ExpandedSection | "promo"> = {
  hero_image_required: "first",
  intro_required: "first",
  about_heading_required: "about",
  about_text_required: "about",
  features_heading_required: "features",
  features_count: "features",
  feature_incomplete: "features",
  feature_image_required: "features",
  gallery_count: "gallery",
  info_heading_required: "info",
  promo_teaser_required: "promo",
};

export interface DraftResult {
  /** Только изменённое; пусто — менять нечего */
  patch: Record<string, unknown>;
  changed: boolean;
  /** Цена заявки из формы (null — не выбрана или неверна) */
  price: number | null;
  facts: ServiceFactChoice[];
  problems: Partial<Record<ProblemKey, string>>;
  factProblems: Partial<Record<ServiceFactKey, string>>;
  infoProblems: Partial<Record<ServiceFactKey, string>>;
  slugProblem?: string;
  /** То, что отклонит запись; список для панели «Сохранить» */
  blockers: Blocker[];
  /** Чего не хватает для показа выбранным представлением (не запрет, если услуга не показывается) */
  gaps: string[];
  /** Нужно для показа расширенной: список по итоговому черновику, независимо от показа */
  expandedGaps: ExpandedProblem[];
  missingImage: number[];
  sections: Record<ExpandedSection, SectionState>;
  promo: SectionState;
  /** Услуга после сохранения будет показана этим представлением */
  shownKey: boolean;
  shownExpanded: boolean;
  /** Менялись фото услуги / фото мест и пункты страницы */
  photosChanged: boolean;
  pageMediaChanged: boolean;
  teaserLength: number;
  promoTeaserLength: number;
  /**
   * Прежний текст длиннее общего лимита карточки, а владелец его не менял: сохранить можно, но его пора
   * сократить. Менял бы — это уже блокер (problems.detailDescription / problems.promoTeaser)
   */
  teaserLegacy: boolean;
  promoTeaserLegacy: boolean;
  /** У ключевой больше фактов, чем помещается на карточке; набор не менялся — сохранить можно, лишние пора убрать */
  keyFactsLegacy: boolean;
  /** Название или способ расчёта меняются у услуги, которая уже есть в заявках */
  historyNote: boolean;
}

export interface DraftContext {
  service: EditableService;
  bases: DraftBases;
  counts: { key: number; expanded: number };
}

const SECTION_LABELS = {
  filled: "Заполнено",
  missing: "Нужно заполнить",
  empty: "Не добавлено",
  off: "Выключена",
  on: "Включена",
} as const;

/** Проблемы одной секции словами владельца: «заголовок раздела; описание…» */
function problemsText(problems: readonly ExpandedProblem[], missingImage: readonly number[]): string {
  return problems
    .map((problem) =>
      problem === "feature_image_required" && missingImage.length > 0
        ? `${EXPANDED_PROBLEM_TEXT[problem]} (нет у ${missingImage.length === 1 ? "пункта" : "пунктов"} ${missingImage.join(", ")})`
        : EXPANDED_PROBLEM_TEXT[problem]
    )
    .join("; ");
}

export function evaluateDraft({ service, bases, counts }: DraftContext, values: ServiceDraft): DraftResult {
  const problems: Partial<Record<ProblemKey, string>> = {};
  const factProblems: Partial<Record<ServiceFactKey, string>> = {};
  const patch: Record<string, unknown> = {};
  const showcasePatch: Partial<ServiceShowcaseFields> = {};
  const publicPatch: Partial<ServicePublicState> = {};
  const blockers: Blocker[] = [];

  // ── Ядро и заявка ──
  const name = values.name.trim();
  if (name === "") problems.name = "Укажите название";
  if (name !== service.name) patch.name = name;
  const description = values.description.trim();
  if (description !== service.description) patch.description = description;
  // Стоимость в заявке — только у предлагаемой: «Бесплатно» пишет 0, «Платно» — цену больше 0.
  // Непредлагаемой цену не трогаем: она понадобится, только если снова предлагать
  let price: number | null = null;
  if (values.isActive) {
    const typed = values.price.trim();
    const typedPrice = Number(typed);
    if (values.costMode === "") problems.cost = "Выберите, бесплатная это услуга или платная";
    else if (values.costMode === "free") price = 0;
    else if (typed === "" || (Number.isInteger(typedPrice) && typedPrice <= 0)) problems.price = "Для платной услуги укажите цену больше 0 ₽";
    else if (!Number.isInteger(typedPrice)) problems.price = "Целое число рублей";
    else if (typedPrice > SERVICE_LIMITS.price) problems.price = "Слишком большая цена";
    else price = typedPrice;
    // Включение услуги с ценой 0 сервер принимает только с явной ценой в той же правке
    if (price !== null && (price !== service.price || (!service.isActive && price === 0))) patch.price = price;
    if (values.costMode === "paid" && values.unit !== service.unit) patch.unit = values.unit;
  }
  if (values.isActive !== service.isActive) patch.isActive = values.isActive;
  // У услуги «с человека» выбора нет: её признак сервер ставит сам вместе со сменой единицы
  if (values.bookingScope !== null && values.bookingScope !== service.bookingScopeChoice && bookingScopeSelectable(values.isActive && values.costMode === "paid" ? values.unit : service.unit)) {
    patch.bookingScope = values.bookingScope;
  }

  // ── Витрина и публичный контекст ──
  const showcaseText = {
    displayName: textValue(values.displayName),
    detailDescription: textValue(values.detailDescription),
  };
  for (const key of Object.keys(showcaseText) as (keyof typeof showcaseText)[]) {
    if (showcaseText[key] !== service.showcase[key]) showcasePatch[key] = showcaseText[key];
  }
  const cardStatus = values.cardStatus === "" ? null : values.cardStatus;
  if (cardStatus !== service.showcase.cardStatus) showcasePatch.cardStatus = cardStatus;
  if (Object.keys(showcasePatch).length > 0) patch.showcase = showcasePatch;

  const next: ServicePublicState = {
    visible: values.visible,
    representation: values.representation === "" ? null : values.representation,
    category: values.category === "" ? null : values.category,
    // У ключевой окна подробностей нет: что бы ни лежало в этих полях, форма их не меняет и не отправляет
    popupEnabled: values.representation === "key" ? service.public.popupEnabled : values.popupEnabled,
    popupDescription: values.representation === "key" ? service.public.popupDescription : textValue(values.popupDescription),
    popupAction: values.representation === "key" ? service.public.popupAction : values.popupAction,
  };
  for (const key of Object.keys(next) as (keyof ServicePublicState)[]) {
    if (next[key] !== service.public[key]) (publicPatch as Record<string, unknown>)[key] = next[key];
  }
  if (Object.keys(publicPatch).length > 0) patch.public = publicPatch;

  const facts = factChoices(values.facts, values.isActive);
  if (JSON.stringify(facts) !== JSON.stringify(service.facts)) patch.facts = facts;
  // Фото уходят в PATCH, только если владелец их менял; вместе с тем, на что он опирался
  const mediaPatch = buildMediaPatch(bases.media, values.photos);
  if (mediaPatch) patch.media = mediaPatch;

  // ── Страница и промо расширенной ──
  const expandedResult = buildExpandedPatch(service.expanded, bases.expanded, values.expanded, values.isActive);
  Object.assign(patch, expandedResult.patch);
  const { slugProblem, infoProblems } = expandedResult;

  // ── Блокеры: то, что отклонит запись ──
  const shownKey = next.visible && next.representation === "key";
  const shownExpanded = next.visible && next.representation === "expanded";
  const wasKey = service.public.visible && service.public.representation === "key";
  const wasExpanded = service.public.visible && service.public.representation === "expanded";
  const teaserLength = showcaseText.detailDescription?.length ?? 0;
  const promoTeaser = textValue(values.expanded.texts.promoTeaser);
  const promoTeaserLength = promoTeaser?.length ?? 0;
  const teaserChanged = showcaseText.detailDescription !== service.showcase.detailDescription;
  const promoTeaserChanged = patch.expanded !== undefined && "promoTeaser" in (patch.expanded as Record<string, unknown>);
  const teaserOver = cardTeaserTooLong(showcaseText.detailDescription);
  const promoOver = cardTeaserTooLong(promoTeaser);
  // Прежний длинный текст запись не трогает; блокирует текст, который меняют, и услугу, которую показывают впервые
  const teaserBlocks = teaserOver && (teaserChanged || (shownKey && !wasKey));
  const promoBlocks = promoOver && (promoTeaserChanged || (shownExpanded && !wasExpanded));
  const factsChangedByForm = patch.facts !== undefined;
  const keyFactsOver = keyFactsTooMany(facts.length);
  const keyFactsBlock = shownKey && keyFactsOver && (factsChangedByForm || !wasKey);

  if (next.visible && next.representation === null) problems.representation = "Выберите представление, чтобы показывать услугу на сайте";
  if (next.visible && next.representation === "ordinary" && next.category === null) problems.category = "Выберите категорию для обычной услуги";
  if (shownKey && showcaseText.detailDescription === null) problems.detailDescription = "Нужен ключевой услуге на сайте";
  else if (teaserBlocks) {
    problems.detailDescription = `Для карточки — не больше ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов, сейчас ${teaserLength}. Сократите текст.`;
  }
  if (promoBlocks) problems.promoTeaser = `Для карточки — не больше ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов, сейчас ${promoTeaserLength}. Сократите текст.`;
  if (keyFactsBlock) problems.keyFacts = `У ключевой карточки — не больше ${SERVICE_PUBLIC_LIMITS.keyCardFacts} фактов, сейчас ${facts.length}. Уберите лишние.`;
  if (shownKey && values.photos.length === 0) problems.image = "Ключевой услуге нужно фото. Добавьте его или не показывайте услугу ключевой.";
  if (next.representation !== "key" && next.popupEnabled && next.popupDescription === null) problems.popupDescription = "Нужен, пока подробности включены";
  if (wasKey !== shownKey && !keyCountAllowed(counts.key + (shownKey ? 1 : -1))) {
    const count = counts.key + (shownKey ? 1 : -1);
    problems.composition = `В блоке «Ключевые услуги» может быть 0 или от ${SERVICE_PUBLIC_LIMITS.keyMin} до ${SERVICE_PUBLIC_LIMITS.keyMax} услуг. После сохранения их стало бы ${count}. Состав блока целиком меняется на странице «Услуги» → «Страница „Услуги“».`;
  }
  if (!wasExpanded && shownExpanded && counts.expanded + 1 > SERVICE_PUBLIC_LIMITS.expandedMax) {
    problems.composition = `Расширенных услуг на сайте может быть не больше ${SERVICE_PUBLIC_LIMITS.expandedMax} — сейчас их уже ${counts.expanded}.`;
  }
  const factsProblem = patch.facts !== undefined || patch.isActive !== undefined ? serviceFactsProblem(facts, values.isActive) : null;
  if (factsProblem?.code === "price_value_required") {
    factProblems.price = "Услуга больше не предлагается в заявке — укажите стоимость для сайта сами или уберите этот факт";
  } else if (factsProblem && "key" in factsProblem) {
    factProblems[factsProblem.key] = factsProblem.code === "duplicate" ? "Выбран дважды" : "Заполните значение или уберите факт";
  }

  // Готовность расширенной считается всегда (рекомендация); блокирует — только показ, и так же, как запись:
  // правка только ядра уже показанной услуги её содержимым не проверяется
  const touchesExpanded =
    patch.expanded !== undefined || patch.pageMedia !== undefined || patch.features !== undefined || patch.infoFacts !== undefined || patch.public !== undefined;
  const expandedBlocks = shownExpanded && (!wasExpanded || touchesExpanded);
  if (expandedBlocks && expandedResult.readiness.length > 0) problems.expanded = "Заполните обязательное в разделах расширенной услуги";
  if (slugProblem) problems.slug = slugProblem;

  const push = (blocker: Blocker) => blockers.push(blocker);
  if (problems.name) push({ id: "name", tab: "basic", text: `Название: ${problems.name.toLowerCase()}`, anchor: "field-name" });
  if (problems.cost) push({ id: "cost", tab: "booking", text: problems.cost, anchor: "field-cost-mode" });
  if (problems.price) push({ id: "price", tab: "booking", text: `Цена: ${problems.price.charAt(0).toLowerCase()}${problems.price.slice(1)}`, anchor: "field-price" });
  if (problems.representation) push({ id: "representation", tab: "site", text: problems.representation, anchor: "field-representation" });
  if (problems.composition) push({ id: "composition", tab: "site", text: problems.composition, anchor: "field-visible", general: true });
  if (problems.category) push({ id: "category", tab: "site", text: problems.category, anchor: "field-category" });
  if (problems.detailDescription) push({ id: "detailDescription", tab: "site", text: `Текст карточки: ${problems.detailDescription.charAt(0).toLowerCase()}${problems.detailDescription.slice(1)}`, anchor: "field-detailDescription" });
  if (problems.promoTeaser) push({ id: "promoTeaser", tab: "site", text: `Текст промо: ${problems.promoTeaser.charAt(0).toLowerCase()}${problems.promoTeaser.slice(1)}`, anchor: "field-expanded-promoTeaser", reveal: { subtab: "promo" } });
  if (problems.keyFacts) push({ id: "keyFacts", tab: "site", text: problems.keyFacts, anchor: "field-facts", general: true });
  if (problems.image) push({ id: "image", tab: "site", text: problems.image, anchor: "field-photos", general: true });
  if (problems.popupDescription) {
    // У «Расширенной» поля подробностей на экране нет: блокер ведёт к кнопке «Выключить подробности» (ExpandedPanel)
    if (next.representation === "expanded") {
      push({ id: "popupDescription", tab: "site", text: "Подробности включены, но текста нет — расширенной они не нужны, выключите их", anchor: "field-popup-off", general: true });
    } else {
      push({ id: "popupDescription", tab: "site", text: "Подробности включены, но текст не заполнен", anchor: "field-popupDescription", reveal: { details: true } });
    }
  }
  for (const [key, text] of Object.entries(factProblems) as [ServiceFactKey, string][]) {
    push({ id: `fact-${key}`, tab: "site", text: `Факт «${serviceFactType(key).label}»: ${text.charAt(0).toLowerCase()}${text.slice(1)}`, anchor: `service-fact-${key}`, reveal: { details: true } });
  }
  for (const [key, text] of Object.entries(infoProblems) as [ServiceFactKey, string][]) {
    push({
      id: `info-${key}`,
      tab: "site",
      text: `«Полезно знать», «${serviceFactType(key).label}»: ${text.charAt(0).toLowerCase()}${text.slice(1)}`,
      anchor: `service-info-fact-${key}`,
      reveal: { subtab: "page", section: "info" },
    });
  }
  if (slugProblem) push({ id: "slug", tab: "site", text: `Адрес страницы: ${slugProblem.charAt(0).toLowerCase()}${slugProblem.slice(1)}`, anchor: "field-expanded-slug", reveal: { subtab: "page" } });
  if (expandedBlocks) {
    for (const section of EXPANDED_SECTIONS) {
      const list = expandedResult.readiness.filter((problem) => SECTION_OF_PROBLEM[problem] === section);
      if (list.length > 0) {
        push({
          id: `expanded-${section}`,
          tab: "site",
          text: `«${EXPANDED_SECTION_TITLES[section]}»: нужно ${problemsText(list, expandedResult.missingImage)}`,
          anchor: `expanded-section-${section}`,
          reveal: { subtab: "page", section },
          general: true,
        });
      }
    }
    if (expandedResult.readiness.includes("promo_teaser_required")) {
      push({ id: "expanded-promo", tab: "site", text: "Промо: нужен текст промо", anchor: "field-expanded-promoTeaser", reveal: { subtab: "promo" } });
    }
  }

  // ── Рекомендации: чего не хватает для показа выбранным представлением ──
  const gaps: string[] = [];
  const publicProblems = servicePublicProblems(
    { ...next, visible: true },
    { teaser: showcaseText.detailDescription, hasImage: values.photos.length > 0 }
  );
  if (next.representation === "ordinary" && publicProblems.includes("public_category_required")) gaps.push("категория");
  if (next.representation === "key") {
    if (publicProblems.includes("key_teaser_required")) gaps.push("текст карточки");
    if (publicProblems.includes("key_teaser_too_long")) gaps.push(`текст карточки не длиннее ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов`);
    if (publicProblems.includes("key_image_required")) gaps.push("фото");
    if (keyFactsOver) gaps.push(`не больше ${SERVICE_PUBLIC_LIMITS.keyCardFacts} фактов`);
  }
  if (next.representation === "expanded") {
    for (const section of EXPANDED_SECTIONS) {
      const list = expandedResult.readiness.filter((problem) => SECTION_OF_PROBLEM[problem] === section);
      if (list.length > 0) gaps.push(`«${EXPANDED_SECTION_TITLES[section]}»`);
    }
    if (expandedResult.readiness.includes("promo_teaser_required")) gaps.push("текст промо");
    if (promoOver) gaps.push(`текст промо не длиннее ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов`);
  }

  // ── Состояние секций страницы расширенной ──
  const sections = sectionStates(values, expandedResult.readiness, resolveTitle(textValue(values.expanded.texts.title), showcaseText.displayName, name || service.name));
  const promoMissing = expandedResult.readiness.includes("promo_teaser_required");
  const promo: SectionState = {
    status: promoMissing ? "missing" : "filled",
    label: promoMissing ? SECTION_LABELS.missing : SECTION_LABELS.filled,
    summary: "",
    problems: promoMissing ? ["promo_teaser_required"] : [],
  };

  return {
    patch,
    changed: Object.keys(patch).length > 0,
    price,
    facts,
    problems,
    factProblems,
    infoProblems,
    slugProblem,
    blockers,
    gaps,
    expandedGaps: expandedResult.readiness,
    missingImage: expandedResult.missingImage,
    sections,
    promo,
    shownKey,
    shownExpanded,
    photosChanged: mediaPatch !== undefined,
    pageMediaChanged: expandedResult.mediaChanged,
    teaserLength,
    promoTeaserLength,
    teaserLegacy: teaserOver && !teaserBlocks,
    promoTeaserLegacy: promoOver && !promoBlocks,
    keyFactsLegacy: keyFactsOver && !keyFactsBlock,
    historyNote: service.usedInBookings && (patch.name !== undefined || patch.unit !== undefined),
  };
}

function sectionStates(
  values: ServiceDraft,
  readiness: readonly ExpandedProblem[],
  pageTitle: string
): Record<ExpandedSection, SectionState> {
  const form = values.expanded;
  const of = (section: ExpandedSection) => readiness.filter((problem) => SECTION_OF_PROBLEM[problem] === section);
  const required = (section: ExpandedSection, summary: string): SectionState => {
    const problems = of(section);
    return problems.length > 0
      ? { status: "missing", label: SECTION_LABELS.missing, summary, problems }
      : { status: "filled", label: SECTION_LABELS.filled, summary, problems };
  };
  const galleryCount = form.photos.gallery.length;
  const infoCount = form.infoFacts.length;
  const infoProblems = of("info");
  const galleryProblems = of("gallery");
  return {
    first: required("first", `${pageTitle} · фактов: ${values.facts.length}`),
    about: required("about", textValue(form.texts.aboutHeading) ?? "Заголовок не задан"),
    features: required("features", `${form.features.length} из ${EXPANDED_LIMITS.featuresMax}`),
    gallery:
      galleryProblems.length > 0
        ? { status: "missing", label: SECTION_LABELS.missing, summary: `${galleryCount} фото`, problems: galleryProblems }
        : galleryCount === 0
          ? { status: "optional-empty", label: SECTION_LABELS.empty, summary: "Фото не добавлены", problems: [] }
          : { status: "filled", label: SECTION_LABELS.filled, summary: `${galleryCount} фото`, problems: [] },
    info:
      infoProblems.length > 0
        ? { status: "missing", label: SECTION_LABELS.missing, summary: `${infoCount} из ${EXPANDED_LIMITS.infoMax}`, problems: infoProblems }
        : infoCount === 0
          ? { status: "optional-empty", label: SECTION_LABELS.empty, summary: "Фактов нет", problems: [] }
          : { status: "filled", label: SECTION_LABELS.filled, summary: `${infoCount} из ${EXPANDED_LIMITS.infoMax}`, problems: [] },
    cta:
      form.cta === "none"
        ? { status: "off", label: SECTION_LABELS.off, summary: "Без кнопки", problems: [] }
        : { status: "filled", label: SECTION_LABELS.on, summary: "«Связаться с отелем»", problems: [] },
  };
}

// ── Страница и промо расширенной ─────────────────────────────────────────────────────────────

export interface ExpandedPatchResult {
  /** Поля правки услуги: expanded, pageMedia, features, infoFacts — только изменённые */
  patch: Record<string, unknown>;
  /** Менялись фото мест или пункты — их затрагивает конфликт */
  mediaChanged: boolean;
  /** Чего не хватает для показа (по форме, независимо от того, показана ли услуга) */
  readiness: ExpandedProblem[];
  /** Номера пунктов (с 1) без фото */
  missingImage: number[];
  slugProblem?: string;
  infoProblems: Partial<Record<ServiceFactKey, string>>;
}

export function buildExpandedPatch(saved: ServiceExpandedAdmin, base: ExpandedBase, form: ExpandedForm, isActive: boolean): ExpandedPatchResult {
  const patch: Record<string, unknown> = {};
  const expanded: Record<string, unknown> = {};
  for (const key of TEXT_KEYS) {
    const value = textValue(form.texts[key]);
    if (value !== saved.texts[key]) expanded[key] = value;
  }
  if (form.cta !== saved.texts.cta) expanded.cta = form.cta;
  const slug = form.slug.trim();
  let slugProblem: string | undefined;
  if (!saved.slugLocked && slug !== (saved.slug ?? "")) {
    if (slug === "") slugProblem = saved.slug ? "Адрес нельзя оставить пустым" : undefined;
    else if (!SLUG_PATTERN.test(slug)) slugProblem = "Только латиница в нижнем регистре, цифры и одиночные дефисы";
    else expanded.slug = slug;
  }
  if (Object.keys(expanded).length > 0) patch.expanded = expanded;

  const pageMedia: Record<string, unknown> = {};
  for (const slot of PAGE_MEDIA_SLOTS) {
    const slotPatch = buildMediaPatch(base.pageMedia[slot], form.photos[slot]);
    if (slotPatch) pageMedia[slot] = slotPatch;
  }
  if (Object.keys(pageMedia).length > 0) patch.pageMedia = pageMedia;
  const features = form.features.map(featureOf);
  const baseFeatures = featureState(base.features);
  const featuresChanged = !sameFeatures(baseFeatures, features);
  if (featuresChanged) patch.features = { items: features, expected: baseFeatures };

  const info = factChoices(form.infoFacts, isActive);
  if (JSON.stringify(info) !== JSON.stringify(saved.infoFacts)) patch.infoFacts = info;
  const infoProblems: Partial<Record<ServiceFactKey, string>> = {};
  const infoProblem = patch.infoFacts !== undefined ? infoFactsProblem(info, isActive) : null;
  if (infoProblem?.code === "price_value_required") infoProblems.price = "Услуга не предлагается в заявке — укажите стоимость сами или уберите факт";
  else if (infoProblem && "key" in infoProblem) infoProblems[infoProblem.key] = infoProblem.code === "duplicate" ? "Выбран дважды" : "Заполните значение или уберите факт";

  const readyFeatures = features.map((feature) => ({ title: feature.title, description: feature.description, hasImage: feature.mediaId !== null }));
  const readiness = expandedProblems({
    texts: {
      intro: textValue(form.texts.intro),
      aboutHeading: textValue(form.texts.aboutHeading),
      aboutText: textValue(form.texts.aboutText),
      featuresHeading: textValue(form.texts.featuresHeading),
      infoHeading: textValue(form.texts.infoHeading),
      promoTeaser: textValue(form.texts.promoTeaser),
    },
    heroCount: form.photos.hero.length,
    galleryCount: form.photos.gallery.length,
    features: readyFeatures,
    infoFactsCount: info.length,
  });
  return {
    patch,
    mediaChanged: Object.keys(pageMedia).length > 0 || featuresChanged,
    readiness,
    missingImage: featuresWithoutImage(readyFeatures),
    slugProblem,
    infoProblems,
  };
}

// ── Отказ сервера → куда вести владельца ─────────────────────────────────────────────────────

/** Где лежит поле, из-за которого запись отказала: вкладка и (если есть) якорь для фокуса */
/**
 * Строка у кнопки «Сохранить»: почему пока нельзя и что сделать. Общие условия сюда не входят: их называет список над
 * кнопкой. Подробности — у самого поля после нажатия.
 */
export function saveBlockedLine(blockers: readonly Blocker[]): string | null {
  const [first, ...others] = blockers.filter((blocker) => !blocker.general);
  if (!first) return null;
  const head = first.id === "cost" ? "Чтобы сохранить, выберите стоимость: платно или бесплатно" : `Чтобы сохранить — ${first.text.charAt(0).toLowerCase()}${first.text.slice(1)}`;
  return others.length > 0 ? `${head} (и ещё ${others.length})` : head;
}

export function whereServerError(data: Record<string, unknown>): { tab: EditorTab; anchor?: string; reveal?: Reveal } | null {
  switch (data.error) {
    case "price_choice_required":
      return { tab: "booking", anchor: "field-cost-mode" };
    case "public_representation_required":
      return { tab: "site", anchor: "field-representation" };
    case "public_category_required":
      return { tab: "site", anchor: "field-category" };
    case "key_teaser_required":
    case "key_teaser_too_long":
      return { tab: "site", anchor: "field-detailDescription" };
    case "promo_teaser_too_long":
      return { tab: "site", anchor: "field-expanded-promoTeaser", reveal: { subtab: "promo" } };
    case "key_facts_too_many":
      return { tab: "site", anchor: "field-facts" };
    case "key_image_required":
    case "media_missing":
    case "media_trashed":
    case "media_duplicate":
    case "media_too_many":
    case "media_conflict":
      return { tab: "site", anchor: "field-photos" };
    case "popup_description_required":
      return { tab: "site", anchor: "field-popupDescription", reveal: { details: true } };
    case "key_count_invalid":
    case "expanded_limit":
      return { tab: "site", anchor: "field-visible" };
    case "facts_invalid":
      return { tab: "site", anchor: "field-facts", reveal: { details: true } };
    case "info_facts_invalid":
      return { tab: "site", anchor: "field-info-facts", reveal: { subtab: "page", section: "info" } };
    case "expanded_incomplete": {
      const problems = Array.isArray(data.problems) ? (data.problems as ExpandedProblem[]) : [];
      const first = problems[0];
      const section = first ? SECTION_OF_PROBLEM[first] : undefined;
      if (section === "promo") return { tab: "site", anchor: "field-expanded-promoTeaser", reveal: { subtab: "promo" } };
      return { tab: "site", anchor: section ? `expanded-section-${section}` : undefined, reveal: { subtab: "page", section } };
    }
    case "expanded_conflict":
      return { tab: "site" };
    case "slug_locked":
    case "slug_taken":
      return { tab: "site", anchor: "field-expanded-slug", reveal: { subtab: "page" } };
    case "features_too_many":
      return { tab: "site", anchor: "expanded-section-features", reveal: { subtab: "page", section: "features" } };
    default:
      return null;
  }
}
