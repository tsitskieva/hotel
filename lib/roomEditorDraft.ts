import {
  PUBLISH_REQUIRED_FIELDS,
  ROOM_FIELD_LABELS,
  ROOM_LIMITS,
  type RoomCategoryFieldKey,
  type RoomCategoryFields,
  type RoomFeatureAdmin,
  type RoomFeatureFields,
} from "@/lib/roomCategoryFields";
import { isAutoSpec, roomCardSpecType, type RoomCardSpecChoice, type RoomCardSpecKey } from "@/lib/roomCardSpecs";
import { buildMediaPatch, toPhotoForms, type PhotoForm, type ServiceMediaImage } from "@/lib/serviceMedia";
import { SLUG_PATTERN } from "@/lib/slug";

/**
 * Черновик редактора категории номера: чистый модуль без разметки и базы (по образцу
 * lib/serviceEditorDraft.ts). Редактор держит один черновик на четыре вкладки; отсюда — что в него
 * входит, какой патч из него получается (только изменённое), что мешает сохранению и на какой вкладке.
 * Одну и ту же логику считают редактор и проверка (scripts/room-editor-check.ts); решает сервер.
 *
 * Не входит в черновик: «Отличия от других номеров» (`keyFeatures`) — на сайте их никто не читает,
 * поле скрыто, а сохранённые данные не читаются и не пишутся; публикация черновика и удаление —
 * отдельные действия, не правки.
 */

export type RoomEditorTab = "basic" | "card" | "page" | "amenities";

export const ROOM_EDITOR_TABS: readonly { id: RoomEditorTab; label: string }[] = [
  { id: "basic", label: "Основное" },
  { id: "card", label: "Карточка и фото" },
  { id: "page", label: "Страница номера" },
  { id: "amenities", label: "Удобства" },
];

/** Категория для редактора — из lib/db/rooms.ts (RoomCategoryAdmin) */
export interface EditableCategory {
  id: string;
  status: "draft" | "published";
  isActive: boolean;
  hasHistory: boolean;
  fields: RoomCategoryFields;
  /** Выбранные удобства каталога в порядке категории */
  amenityIds: number[];
  /** «Главное в номере»: тексты, показ, фото (только для просмотра) */
  feature: RoomFeatureAdmin;
  /** Характеристики карточки в выбранном порядке */
  cardSpecs: RoomCardSpecChoice[];
  /** Фото по порядку: первое — главное */
  images: ServiceMediaImage[];
}

export type TextKey = Exclude<RoomCategoryFieldKey, "keyFeatures">;
export type NumberKey = "pricePerNight" | "capacity" | "unitsCount";
const NUMBER_KEYS: readonly NumberKey[] = ["pricePerNight", "capacity", "unitsCount"];

export type FeatureTextKey = "eyebrow" | "heading" | "text";
export const FEATURE_TEXT_KEYS: readonly FeatureTextKey[] = ["eyebrow", "heading", "text"];
export type FeatureForm = Record<FeatureTextKey, string> & { enabled: boolean };

/** Характеристика в форме: у автоматической значение не вводится (пустая строка) */
export interface CardSpecForm {
  key: RoomCardSpecKey;
  value: string;
}

export interface RoomDraft {
  values: Record<TextKey, string>;
  /** Продажа опубликованной категории; у черновика всегда false и в патч не входит */
  isActive: boolean;
  amenityIds: number[];
  specs: CardSpecForm[];
  feature: FeatureForm;
  photos: PhotoForm[];
  slugEdited: boolean;
}

/** Вкладка каждого текстового поля */
export const FIELD_TAB: Record<TextKey, RoomEditorTab> = {
  name: "basic",
  slug: "basic",
  catalogGroup: "basic",
  pricePerNight: "basic",
  capacity: "basic",
  unitsCount: "basic",
  contextLabel: "card",
  description: "card",
  highlight: "card",
  tagline: "page",
  storyHeading: "page",
  longDescription: "page",
  additionalNote: "page",
};

export function toFeatureForm(feature: RoomFeatureAdmin): FeatureForm {
  return { enabled: feature.enabled, eyebrow: feature.eyebrow ?? "", heading: feature.heading ?? "", text: feature.text ?? "" };
}

/** Текст поля блока, как его хранит база: обрезан по краям, пустой — null */
export function featureValue(raw: string): string | null {
  const value = raw.trim();
  return value === "" ? null : value;
}

/** У блока есть сохранённые данные: хоть один текст или фото */
export function hasFeatureData(feature: RoomFeatureAdmin): boolean {
  return feature.eyebrow !== null || feature.heading !== null || feature.text !== null || feature.image !== null;
}

export function toSpecForm(specs: RoomCardSpecChoice[]): CardSpecForm[] {
  return specs.map((spec) => ({ key: spec.key, value: spec.value ?? "" }));
}

/** Характеристики, как их хранит база: у автоматических значения нет, ручные обрезаны */
export function specChoices(specs: CardSpecForm[]): RoomCardSpecChoice[] {
  return specs.map((spec) => ({ key: spec.key, value: isAutoSpec(spec.key) ? null : spec.value.trim() }));
}

export function toDraft(category: EditableCategory): RoomDraft {
  const values = {} as Record<TextKey, string>;
  for (const key of Object.keys(category.fields) as RoomCategoryFieldKey[]) {
    if (key === "keyFeatures") continue;
    const value = category.fields[key];
    values[key] = value === null ? "" : String(value);
  }
  return {
    values,
    isActive: category.status === "published" && category.isActive,
    amenityIds: category.amenityIds,
    specs: toSpecForm(category.cardSpecs),
    feature: toFeatureForm(category.feature),
    photos: toPhotoForms(category.images),
    slugEdited: false,
  };
}

/** Значение поля формы в виде, в каком его хранит база; NaN — число не разобрано */
export function parsedValue(key: TextKey, raw: string): string | number | null {
  const value = raw.trim();
  if (value === "") return null;
  if ((NUMBER_KEYS as readonly string[]).includes(key)) return Number(value.replace(",", "."));
  return value;
}

function numberProblem(key: NumberKey, value: number): string | null {
  if (Number.isNaN(value)) return "Введите число";
  if (!Number.isInteger(value)) return "Целое число";
  if (key === "pricePerNight") return value < 0 ? "Цена не может быть отрицательной" : value > ROOM_LIMITS.price ? "Слишком большая цена" : null;
  if (key === "capacity") return value < 1 ? "Хотя бы один гость" : value > ROOM_LIMITS.capacity ? `Не больше ${ROOM_LIMITS.capacity}` : null;
  return value < 1 ? "Хотя бы один номер" : value > ROOM_LIMITS.units ? `Не больше ${ROOM_LIMITS.units}` : null;
}

/** Что мешает сохранению: текст, вкладка и элемент, к которому «Перейти» */
export interface Blocker {
  id: string;
  tab: RoomEditorTab;
  text: string;
  target: string;
}

export type RoomPatch = Partial<Record<TextKey | "amenityIds" | "feature" | "cardSpecs" | "media" | "isActive", unknown>>;

export interface Evaluation {
  /** Только изменённое; пустой — правок нет */
  patch: RoomPatch;
  changed: boolean;
  problems: Partial<Record<TextKey, string>>;
  specProblems: Partial<Record<RoomCardSpecKey, string>>;
  featureProblems: Partial<Record<FeatureTextKey, string>>;
  blockers: Blocker[];
  /** Число номеров уменьшается — перед сохранением нужно подтверждение */
  unitsDecrease: boolean;
  /** Блок «Главное в номере» отличается от сохранённого (для пометки в сводке) */
  featureChanged: boolean;
}

/**
 * Патч и блокеры из черновика. `mediaBase` — фото так, как их отдал сервер: от них считается, менял ли
 * владелец фото, и они же уходят в PATCH как `expected`.
 */
export function evaluateDraft(category: EditableCategory, draft: RoomDraft, mediaBase: ServiceMediaImage[]): Evaluation {
  const published = category.status === "published";
  const patch: RoomPatch = {};
  const problems: Evaluation["problems"] = {};

  for (const key of Object.keys(draft.values) as TextKey[]) {
    if (key === "slug" && !draft.slugEdited) continue;
    const value = parsedValue(key, draft.values[key]);
    if (typeof value === "number") {
      const problem = numberProblem(key as NumberKey, value);
      if (problem) problems[key] = problem;
    }
    if (key === "slug" && typeof value === "string" && !SLUG_PATTERN.test(value)) {
      problems[key] = "Только строчная латиница, цифры и дефисы между ними";
    }
    if (published && value === null && (PUBLISH_REQUIRED_FIELDS as readonly string[]).includes(key)) {
      problems[key] = "Обязательно у опубликованной категории";
    }
    if (value !== category.fields[key]) patch[key] = key === "slug" && value === null ? "" : value;
  }

  // Порядок удобств — часть выбора: перестановка тоже изменение
  if (JSON.stringify(draft.amenityIds) !== JSON.stringify(category.amenityIds)) patch.amenityIds = draft.amenityIds;

  // Характеристики карточки: весь набор; ручной нужно значение (проверит и сервер)
  const specProblems: Evaluation["specProblems"] = {};
  for (const spec of draft.specs) {
    if (!isAutoSpec(spec.key) && spec.value.trim() === "") specProblems[spec.key] = "Введите значение или уберите характеристику";
  }
  if (JSON.stringify(specChoices(draft.specs)) !== JSON.stringify(specChoices(toSpecForm(category.cardSpecs)))) patch.cardSpecs = specChoices(draft.specs);

  // «Главное в номере»: только изменённые поля; показ требует заголовок и текст (проверит и сервер)
  const featurePatch: Partial<RoomFeatureFields> = {};
  const featureProblems: Evaluation["featureProblems"] = {};
  if (draft.feature.enabled !== category.feature.enabled) featurePatch.enabled = draft.feature.enabled;
  for (const key of FEATURE_TEXT_KEYS) {
    const value = featureValue(draft.feature[key]);
    if (value !== category.feature[key]) featurePatch[key] = value;
    if (draft.feature.enabled && key !== "eyebrow" && value === null) featureProblems[key] = "Нужно, пока блок показывается";
  }
  const featureChanged = Object.keys(featurePatch).length > 0;
  if (featureChanged) patch.feature = featurePatch;

  // Фото уходят в PATCH, только если владелец их менял; вместе с тем, на что он опирался
  const mediaPatch = buildMediaPatch(mediaBase, draft.photos);
  if (mediaPatch) patch.media = mediaPatch;

  // Продажа — только у опубликованной; первую публикацию это не заменяет
  if (published && draft.isActive !== category.isActive) patch.isActive = draft.isActive;

  const blockers: Blocker[] = [];
  for (const key of Object.keys(problems) as TextKey[]) {
    blockers.push({ id: `field-${key}`, tab: FIELD_TAB[key], text: `${ROOM_FIELD_LABELS[key]}: ${problems[key]}`, target: `field-${key}` });
  }
  for (const key of Object.keys(specProblems) as RoomCardSpecKey[]) {
    blockers.push({ id: `spec-${key}`, tab: "card", text: `Характеристика «${roomCardSpecType(key).label}»: ${specProblems[key]}`, target: `card-spec-${key}` });
  }
  for (const key of Object.keys(featureProblems) as FeatureTextKey[]) {
    blockers.push({ id: `feature-${key}`, tab: "page", text: `Главное в номере, «${key === "heading" ? "Заголовок" : "Текст"}»: ${featureProblems[key]}`, target: `field-feature-${key}` });
  }

  const unitsDecrease =
    typeof patch.unitsCount === "number" && category.fields.unitsCount !== null && patch.unitsCount < category.fields.unitsCount;

  return { patch, changed: Object.keys(patch).length > 0, problems, specProblems, featureProblems, blockers, unitsDecrease, featureChanged };
}

/** Число блокеров на каждой вкладке — красная метка у вкладки */
export function blockersByTab(blockers: readonly Blocker[]): Record<RoomEditorTab, number> {
  const counts: Record<RoomEditorTab, number> = { basic: 0, card: 0, page: 0, amenities: 0 };
  for (const blocker of blockers) counts[blocker.tab] += 1;
  return counts;
}

/** Состояние фото одинаково: те же файлы в том же порядке с теми же подписями */
export function sameImages(a: readonly ServiceMediaImage[], b: readonly ServiceMediaImage[]): boolean {
  return a.length === b.length && a.every((item, index) => item.mediaId === b[index]!.mediaId && (item.alt ?? null) === (b[index]!.alt ?? null));
}

/**
 * «Отменить» после «Показать актуальные фото»: фото уже новее загруженной страницы, поэтому остальное
 * состояние тоже берётся с сервера (`router.refresh()`), а не из устаревшей копии страницы.
 */
export function cancelNeedsRefresh(category: Pick<EditableCategory, "images">, mediaBase: readonly ServiceMediaImage[]): boolean {
  return !sameImages(category.images, mediaBase);
}

/** Нормализация названия группы для поиска похожей: регистр и пробелы не различают */
function groupKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
}

/**
 * Похожая существующая группа: то же название без учёта регистра и лишних пробелов, но записанное иначе.
 * Группы не объединяются автоматически — редактор только предлагает выбрать существующую.
 */
export function similarGroup(input: string, existing: readonly string[]): string | null {
  const key = groupKey(input);
  if (key === "") return null;
  if (existing.includes(input.trim())) return null;
  return existing.find((name) => groupKey(name) === key) ?? null;
}
