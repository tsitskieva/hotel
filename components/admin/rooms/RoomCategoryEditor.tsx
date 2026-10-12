"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FocusEvent, type ReactNode } from "react";
import {
  CategoryStateBadge,
  ConflictList,
  HAS_HISTORY_TEXT,
  categoryState,
  dangerButton,
  fieldClass,
  primaryButton,
  roomErrorText,
  secondaryButton,
  sendJson,
  type ConflictRecord,
} from "@/components/admin/rooms/roomAdmin";
import { CategoryAmenitiesPicker, type PickerAmenity } from "@/components/admin/rooms/CategoryAmenitiesPicker";
import { CardSpecsEditor, type CardSpecForm } from "@/components/admin/rooms/CardSpecsEditor";
import { MediaListField, type MediaListTexts } from "@/components/admin/media/MediaListField";
import {
  PUBLISH_RECOMMENDED_FIELDS,
  PUBLISH_REQUIRED_FIELDS,
  ROOM_FEATURE_DEFAULT_EYEBROW,
  ROOM_FEATURE_LABELS,
  ROOM_FEATURE_LIMITS,
  ROOM_FIELD_LABELS,
  ROOM_LIMITS,
  ROOM_MEDIA_ALT_MAX,
  ROOM_MEDIA_MAX,
  missingForPublish,
  type RoomCategoryFieldKey,
  type RoomCategoryFields,
  type RoomFeatureAdmin,
  type RoomFeatureFields,
} from "@/lib/roomCategoryFields";
import {
  ROOM_CARD_CAPSULE_EXAMPLES,
  ROOM_CARD_CAPSULE_MAX,
  isAutoSpec,
  type RoomCardSpecChoice,
  type RoomCardSpecKey,
} from "@/lib/roomCardSpecs";
import { buildMediaPatch, toPhotoForms, type ServiceMediaImage } from "@/lib/serviceMedia";
import { SLUG_PATTERN, slugify } from "@/lib/slug";

/** Категория для редактора — из lib/db/rooms.ts (RoomCategoryAdmin) */
export interface EditableCategory {
  id: string;
  status: "draft" | "published";
  isActive: boolean;
  hasHistory: boolean;
  fields: RoomCategoryFields;
  /** Выбранные удобства каталога */
  amenityIds: number[];
  /** «Главное в номере»: тексты, показ, фото (только для просмотра) */
  feature: RoomFeatureAdmin;
  /** Характеристики карточки в выбранном порядке */
  cardSpecs: RoomCardSpecChoice[];
  /** Фото по порядку: первое — главное */
  images: ServiceMediaImage[];
}

/** Тексты списка фото для категории номера (общий компонент по умолчанию говорит про услугу) */
const ROOM_PHOTO_TEXTS: MediaListTexts = {
  limit: (max) => `можно не больше ${max} фото на категорию.`,
  altScope: "У второго и следующих фото пустое описание превратится в «название — вид N». Описание относится только к этой категории.",
  removeLabel: (position) => `Убрать фото ${position} из категории`,
  primaryNote: "Первое фото — главное: оно на карточке номера, в каталоге, на главной и первым на странице номера.",
};

type FeatureTextKey = "eyebrow" | "heading" | "text";
const FEATURE_TEXT_KEYS: readonly FeatureTextKey[] = ["eyebrow", "heading", "text"];
type FeatureForm = Record<FeatureTextKey, string> & { enabled: boolean };

function toFeatureForm(feature: RoomFeatureAdmin): FeatureForm {
  return {
    enabled: feature.enabled,
    eyebrow: feature.eyebrow ?? "",
    heading: feature.heading ?? "",
    text: feature.text ?? "",
  };
}

/** У блока есть сохранённые данные: хоть один текст или фото. Нет — раздел предлагает его заполнить */
function hasFeatureData(feature: RoomFeatureAdmin): boolean {
  return feature.eyebrow !== null || feature.heading !== null || feature.text !== null || feature.image !== null;
}

/** Текст поля блока, как его хранит база: обрезан по краям, пустой — null */
function featureValue(raw: string): string | null {
  const value = raw.trim();
  return value === "" ? null : value;
}

function toSpecForm(specs: RoomCardSpecChoice[]): CardSpecForm[] {
  return specs.map((spec) => ({ key: spec.key, value: spec.value ?? "" }));
}

/** Характеристики, как их хранит база: у автоматических значения нет, ручные обрезаны */
function specChoices(specs: CardSpecForm[]): RoomCardSpecChoice[] {
  return specs.map((spec) => ({ key: spec.key, value: isAutoSpec(spec.key) ? null : spec.value.trim() }));
}

type TextKey = Exclude<RoomCategoryFieldKey, "keyFeatures">;
type NumberKey = "pricePerNight" | "capacity" | "unitsCount";
const NUMBER_KEYS: readonly NumberKey[] = ["pricePerNight", "capacity", "unitsCount"];

type FormValues = Record<TextKey, string> & { keyFeatures: string[] };

function toForm(fields: RoomCategoryFields): FormValues {
  const values = {} as Record<TextKey, string>;
  for (const key of Object.keys(fields) as RoomCategoryFieldKey[]) {
    if (key === "keyFeatures") continue;
    const value = fields[key];
    values[key] = value === null ? "" : String(value);
  }
  const features = [...fields.keyFeatures];
  while (features.length < ROOM_LIMITS.keyFeatures) features.push("");
  return { ...values, keyFeatures: features };
}

/** Значение поля формы в виде, в каком его хранит база; NaN — число не разобрано */
function parsed(key: TextKey, raw: string): string | number | null {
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

/**
 * Редактор категории номера (задача 20, этап 6). Черновик сохраняется частично и публикуется,
 * когда заполнены обязательные поля; опубликованная категория снимается с продажи и
 * возвращается; удалить можно категорию без записей. Проверки на сервере (lib/db/rooms.ts) —
 * основные: форма только подсказывает.
 */
export function RoomCategoryEditor({
  category,
  groupSuggestions,
  amenityCatalog,
}: {
  category: EditableCategory;
  groupSuggestions: string[];
  amenityCatalog: PickerAmenity[];
}) {
  const router = useRouter();
  const published = category.status === "published";
  const [saved, setSaved] = useState(category);
  const [values, setValues] = useState(() => toForm(category.fields));
  const [amenityIds, setAmenityIds] = useState(category.amenityIds);
  const [specs, setSpecs] = useState(() => toSpecForm(category.cardSpecs));
  const [feature, setFeature] = useState(() => toFeatureForm(category.feature));
  const [photos, setPhotos] = useState(() => toPhotoForms(category.images));
  // Фото так, как их отдал сервер: от них считается, менял ли владелец фото, и они же уходят в
  // PATCH как expected. Обновляются приходом новой версии или явным «Показать актуальные фото»
  const [mediaBase, setMediaBase] = useState<ServiceMediaImage[]>(category.images);
  // Идёт загрузка фото: сохранять рано — файла ещё нет в списке
  const [uploadBusy, setUploadBusy] = useState(false);
  // Сервер ответил 409: фото изменили в другой вкладке; здесь — их актуальный список
  const [staleMedia, setStaleMedia] = useState<ServiceMediaImage[] | null>(null);
  // Поля блока раскрыты: у блока есть данные или владелец нажал «Заполнить блок»
  const [featureOpen, setFeatureOpen] = useState(() => hasFeatureData(category.feature));
  const [slugEdited, setSlugEdited] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "publish" | "sale" | "delete">(null);
  // Пока идёт запрос и пока страница получает с сервера новую версию, форма заперта: иначе
  // правки, набранные в это время, затёр бы приход новой версии (сброс формы ниже)
  const [refreshing, startRefresh] = useTransition();
  const [lastAction, setLastAction] = useState<typeof busy>(null);
  const locked = busy !== null || refreshing;
  const pending = busy ?? (refreshing ? lastAction : null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string; records?: ConflictRecord[] } | null>(null);
  const [confirm, setConfirm] = useState<null | "units" | "delete">(null);

  // Панель «Сохранить» прилипает к низу экрана. Браузер при переходе по Tab не прокручивает к
  // элементу, который виден хотя бы краем, — и тот оказывается под панелью. Докручиваем сами.
  const saveBar = useRef<HTMLDivElement>(null);
  function keepAboveSaveBar(event: FocusEvent) {
    const bar = saveBar.current;
    if (!bar || bar.contains(event.target)) return;
    const overlap = event.target.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
    if (overlap > -8) window.scrollBy({ top: overlap + 16 });
  }

  // Сервер прислал новую версию (router.refresh после сохранения) — форма берёт её
  if (saved !== category) {
    setSaved(category);
    setValues(toForm(category.fields));
    setAmenityIds(category.amenityIds);
    setSpecs(toSpecForm(category.cardSpecs));
    setFeature(toFeatureForm(category.feature));
    setFeatureOpen(hasFeatureData(category.feature));
    setPhotos(toPhotoForms(category.images));
    setMediaBase(category.images);
    setStaleMedia(null);
    setSlugEdited(false);
  }

  // ── Что изменилось ────────────────────────────────────────────────────────────────────
  const patch: Partial<Record<RoomCategoryFieldKey | "amenityIds" | "feature" | "cardSpecs" | "media", unknown>> = {};
  const problems: Partial<Record<RoomCategoryFieldKey, string>> = {};
  for (const key of Object.keys(values) as RoomCategoryFieldKey[]) {
    if (key === "keyFeatures") {
      const features = values.keyFeatures.map((item) => item.trim()).filter(Boolean);
      if (JSON.stringify(features) !== JSON.stringify(category.fields.keyFeatures)) patch.keyFeatures = features;
      continue;
    }
    if (key === "slug" && !slugEdited) continue;
    const value = parsed(key, values[key]);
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
  if (JSON.stringify(amenityIds) !== JSON.stringify(category.amenityIds)) patch.amenityIds = amenityIds;
  // Характеристики карточки: весь набор; ручной нужно значение (проверит и сервер)
  const specProblems: Partial<Record<RoomCardSpecKey, string>> = {};
  for (const spec of specs) {
    if (!isAutoSpec(spec.key) && spec.value.trim() === "") specProblems[spec.key] = "Введите значение или уберите характеристику";
  }
  if (JSON.stringify(specChoices(specs)) !== JSON.stringify(specChoices(toSpecForm(category.cardSpecs)))) patch.cardSpecs = specChoices(specs);
  // «Главное в номере»: только изменённые поля; показ требует заголовок и текст (проверит и сервер)
  const featurePatch: Partial<RoomFeatureFields> = {};
  const featureProblems: Partial<Record<FeatureTextKey, string>> = {};
  if (feature.enabled !== category.feature.enabled) featurePatch.enabled = feature.enabled;
  for (const key of FEATURE_TEXT_KEYS) {
    const value = featureValue(feature[key]);
    if (value !== category.feature[key]) featurePatch[key] = value;
    if (feature.enabled && key !== "eyebrow" && value === null) featureProblems[key] = "Нужно, пока блок показывается";
  }
  if (Object.keys(featurePatch).length > 0) patch.feature = featurePatch;
  // Фото уходят в PATCH, только если владелец их менял; вместе с тем, на что он опирался
  const mediaPatch = buildMediaPatch(mediaBase, photos);
  if (mediaPatch) patch.media = mediaPatch;
  const changed = Object.keys(patch).length > 0;
  const hasProblems =
    Object.keys(problems).length > 0 || Object.keys(featureProblems).length > 0 || Object.keys(specProblems).length > 0;
  const unitsDecrease =
    typeof patch.unitsCount === "number" && category.fields.unitsCount !== null && patch.unitsCount < category.fields.unitsCount;

  function setFeatureField<K extends keyof FeatureForm>(key: K, value: FeatureForm[K]) {
    setFeature((current) => ({ ...current, [key]: value }));
    setMessage(null);
  }

  function openFeature() {
    setFeature((current) => ({ ...current, eyebrow: current.eyebrow || ROOM_FEATURE_DEFAULT_EYEBROW }));
    setFeatureOpen(true);
    setMessage(null);
  }

  function set(key: TextKey, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    if (key === "slug") setSlugEdited(true);
    setMessage(null);
  }

  // ── Действия ──────────────────────────────────────────────────────────────────────────
  async function run(kind: "save" | "publish" | "sale" | "delete", action: () => Promise<boolean>) {
    setBusy(kind);
    setLastAction(kind);
    setMessage(null);
    try {
      if (await action()) startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(null);
    }
  }

  function save() {
    setConfirm(null);
    return run("save", async () => {
      const res = await sendJson(`/api/admin/rooms/${category.id}`, "PATCH", patch);
      if (!res) return false;
      if (res.status === 409 && res.data.error === "media_conflict") {
        // Форму не трогаем: набранный текст и свои правки фото остаются на месте, ничего не записано
        setStaleMedia(Array.isArray(res.data.current) ? (res.data.current as ServiceMediaImage[]) : []);
        setMessage({ kind: "error", text: roomErrorText(res.data) });
        return false;
      }
      if (res.status !== 200) {
        setMessage({
          kind: "error",
          text: roomErrorText(res.data, { unitsCount: patch.unitsCount as number, capacity: patch.capacity as number }),
          records: Array.isArray(res.data.records) ? (res.data.records as ConflictRecord[]) : undefined,
        });
        return false;
      }
      setStaleMedia(null);
      setMessage({ kind: "ok", text: "Сохранено" });
      return true;
    });
  }

  /** Взять фото, какими они сейчас на сервере; набранный текст и остальные поля не трогаются */
  function takeCurrentPhotos() {
    if (!staleMedia) return;
    setMediaBase(staleMedia);
    setPhotos(toPhotoForms(staleMedia));
    setStaleMedia(null);
    setMessage(null);
  }

  function publish() {
    return run("publish", async () => {
      const res = await sendJson(`/api/admin/rooms/${category.id}/publish`, "POST");
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: publishErrorText(res.data) });
        return false;
      }
      setMessage({ kind: "ok", text: "Опубликовано — категория на сайте и в бронировании" });
      return true;
    });
  }

  function toggleSale() {
    return run("sale", async () => {
      const res = await sendJson(`/api/admin/rooms/${category.id}/sale`, "POST", { isActive: !category.isActive });
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: roomErrorText(res.data) });
        return false;
      }
      setMessage({ kind: "ok", text: category.isActive ? "Снята с продажи" : "Снова в продаже" });
      return true;
    });
  }

  function remove() {
    setConfirm(null);
    return run("delete", async () => {
      const res = await sendJson(`/api/admin/rooms/${category.id}`, "DELETE");
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: roomErrorText(res.data) });
        return false;
      }
      router.push("/admin/rooms");
      return false;
    });
  }

  // ── Разметка ──────────────────────────────────────────────────────────────────────────
  const state = categoryState(category);
  const missing = missingForPublish(category.fields);
  const recommendedMissing = PUBLISH_RECOMMENDED_FIELDS.filter((key) => category.fields[key] === null);
  const title = category.fields.name ?? "Без названия";
  const slugPreview = !published && !slugEdited ? slugify(values.name) : values.slug;

  const field = (key: TextKey, input: ReactNode, hint?: ReactNode) => (
    <Field id={`field-${key}`} label={ROOM_FIELD_LABELS[key]} required={(PUBLISH_REQUIRED_FIELDS as readonly string[]).includes(key)} hint={hint} problem={problems[key]}>
      {input}
    </Field>
  );
  const text = (key: TextKey, props: { max: number; multiline?: number; list?: string; inputMode?: "numeric" | "decimal" }) => {
    const common = {
      id: `field-${key}`,
      value: values[key],
      maxLength: props.max,
      onChange: (e: { target: { value: string } }) => set(key, e.target.value),
      "aria-invalid": problems[key] ? true : undefined,
      "aria-describedby": `field-${key}-hint`,
      className: fieldClass,
    };
    return props.multiline ? (
      <textarea rows={props.multiline} {...common} />
    ) : (
      <input list={props.list} inputMode={props.inputMode} {...common} />
    );
  };

  return (
    <div className="flex flex-col gap-6 pb-24" onFocus={keepAboveSaveBar}>
      <div>
        <Link href="/admin/rooms" className="text-sm text-accent hover:underline">
          ← Номера и цены
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold break-words">{title}</h1>
          <CategoryStateBadge state={state} />
        </div>
      </div>

      {/* Состояние и действия: публикация, продажа, удаление */}
      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4" aria-label="Публикация и продажа">
        {state === "draft" && (
          <>
            <p className="text-sm max-w-3xl">
              Черновик гостям не виден и в бронировании не участвует. Когда заполните обязательные поля,
              опубликуйте — категория сразу появится на сайте и станет доступна для заявок. Снять с
              продажи можно будет в любой момент.
            </p>
            <PublishChecklist
              missing={missing}
              recommendedMissing={recommendedMissing}
              noPhotos={category.images.length === 0}
              noAmenities={category.amenityIds.length === 0}
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={publish}
                disabled={locked || missing.length > 0 || changed}
                className={primaryButton}
              >
                {pending === "publish" ? "Публикуем…" : "Опубликовать"}
              </button>
              {changed && <span className="text-sm opacity-70">Сначала сохраните изменения — чек-лист обновится</span>}
            </div>
          </>
        )}
        {state !== "draft" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm max-w-2xl">
              {state === "on_sale"
                ? "Категория на сайте и в бронировании."
                : "Категория снята с продажи: на сайте её нет и новые заявки на неё не принимаются. Существующие записи не меняются, в шахматке она видна."}
            </p>
            <button type="button" onClick={toggleSale} disabled={locked} className={secondaryButton}>
              {pending === "sale" ? "Сохраняем…" : state === "on_sale" ? "Снять с продажи" : "Вернуть в продажу"}
            </button>
          </div>
        )}
      </section>

      {/* Поля категории */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed || hasProblems || locked) return;
          if (unitsDecrease) setConfirm("units");
          else void save();
        }}
        className="flex flex-col gap-6"
        noValidate
      >
        <fieldset disabled={locked} aria-busy={locked} className="flex flex-col gap-6 min-w-0">
        <FieldGroup title="Основное">
          {field("name", text("name", { max: 80 }))}
          {published ? (
            <Field id="field-slug" label={ROOM_FIELD_LABELS.slug} plain hint="Адрес закреплён после публикации, чтобы не ломались ссылки. Переименование его не меняет.">
              <p className="py-2.5 text-sm break-all">
                /rooms/{category.fields.slug}
                {state === "on_sale" && (
                  <>
                    {" · "}
                    <a href={`/rooms/${category.fields.slug}`} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                      открыть на сайте
                    </a>
                  </>
                )}
              </p>
            </Field>
          ) : (
            field(
              "slug",
              text("slug", { max: 60 }),
              <>
                Адрес страницы: /rooms/{slugPreview || "…"}.{" "}
                {slugEdited
                  ? "Латиница, цифры и дефисы. Пустое поле — адрес снова по названию."
                  : "Подбирается по названию; можно исправить до публикации, после — закрепится."}
              </>
            )
          )}
          {field(
            "catalogGroup",
            <>
              {text("catalogGroup", { max: 40, list: "room-group-suggestions" })}
              <datalist id="room-group-suggestions">
                {groupSuggestions.map((group) => (
                  <option key={group} value={group} />
                ))}
              </datalist>
            </>,
            "Например: «Номера», «Люксы», «Коттеджи». Используется в фильтре «Категория» на странице номеров. Если группа не указана, категория видна в общем каталоге, но не появляется при выборе конкретной категории в фильтре."
          )}
        </FieldGroup>

        <FieldGroup title="Размещение и цена">
          <div className="grid gap-4 sm:grid-cols-2">
            {field("pricePerNight", text("pricePerNight", { max: 9, inputMode: "numeric" }), "₽, целое число. Новая цена — для новых заявок; у созданных сумма не меняется.")}
            {field("capacity", text("capacity", { max: 3, inputMode: "numeric" }), "Сколько гостей помещается в номер. Её же показывает характеристика «Вместимость» на карточке")}
            {field("unitsCount", text("unitsCount", { max: 3, inputMode: "numeric" }), "Сколько физических номеров этой категории. Чтобы временно не продавать, снимите с продажи — не ставьте 0.")}
          </div>
          <p className="text-xs opacity-60 max-w-3xl">
            Площадь, спальные места, вид и другие параметры номера задаются характеристиками в разделе «Карточка номера» —
            их показывают карточка и шапка страницы номера.
          </p>
        </FieldGroup>

        <FieldGroup title="Карточка номера">
          <p className="text-sm opacity-70 max-w-3xl">
            Карточка категории в каталоге, в блоке «Другие номера» и при бронировании. Пустые необязательные поля на
            карточке не показываются и места не занимают.
          </p>
          {field(
            "contextLabel",
            text("contextLabel", { max: ROOM_CARD_CAPSULE_MAX }),
            <>
              Необязательно. Короткая метка над названием, любой текст — лучше до 30 символов. Например:{" "}
              {ROOM_CARD_CAPSULE_EXAMPLES.map((example) => `«${example}»`).join(", ")}. На странице бронирования её
              временно заменяет остаток номеров на выбранные даты («Остался 1 номер»).
            </>
          )}
          {field(
            "description",
            text("description", { max: 500, multiline: 2 }),
            "Необязательно. Одна фраза под названием, например «Просторный номер с панорамным видом на город». Её же показывает карточка номера на главной."
          )}
          <CardSpecsEditor
            specs={specs}
            onChange={(next) => {
              setSpecs(next);
              setMessage(null);
            }}
            capacity={(() => {
              const value = parsed("capacity", values.capacity);
              return typeof value === "number" && !problems.capacity ? value : null;
            })()}
            problems={specProblems}
          />
        </FieldGroup>

        <FieldGroup title="Фото">
          <MediaListField
            id="field-photos"
            label="Фото номера"
            hint="Один список для всего сайта: карточка номера, каталог, главная, страница номера и бронирование показывают одни и те же фото в этом порядке. Описание нужно для незрячих посетителей и показывается там, где фото не загрузилось. Убранное фото остаётся в хранилище и удаляется автоматически, если нигде не используется. Блок «Главное в номере» ниже ведёт своё фото отдельно."
            items={photos}
            onChange={(update) => {
              setPhotos((current) => update(current));
              setMessage(null);
            }}
            fallbackAlt={values.name.trim() || title}
            max={ROOM_MEDIA_MAX}
            altMax={ROOM_MEDIA_ALT_MAX}
            onBusyChange={setUploadBusy}
            texts={ROOM_PHOTO_TEXTS}
            confirmRemove
          />
          {mediaPatch && !staleMedia && <p className="text-xs text-amber-800">Изменения фото ещё не сохранены — нажмите «Сохранить».</p>}
          {staleMedia && (
            <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
              <p>Фото этой категории изменили в другой вкладке. Ничего не сохранено; набранный текст и ваши правки остались в форме.</p>
              <button type="button" onClick={takeCurrentPhotos} disabled={locked} className={secondaryButton}>
                Показать актуальные фото
              </button>
            </div>
          )}
        </FieldGroup>

        <FieldGroup title="Тексты для сайта">
          {field("tagline", text("tagline", { max: 200 }), "Под названием на странице номера")}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("highlight", text("highlight", { max: 120 }), "Строка в форме брони")}
          </div>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm font-medium">{ROOM_FIELD_LABELS.keyFeatures}</legend>
            <p className="text-xs opacity-60">
              До {ROOM_LIMITS.keyFeatures} коротких отличий. Сейчас на сайте не показываются — ни на карточке, ни в фильтрах
              каталога: там используются удобства из раздела «Удобства».
            </p>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              {values.keyFeatures.map((feature, index) => (
                <input
                  key={index}
                  value={feature}
                  maxLength={40}
                  aria-label={`Отличие ${index + 1}`}
                  onChange={(e) => {
                    const next = [...values.keyFeatures];
                    next[index] = e.target.value;
                    setValues((current) => ({ ...current, keyFeatures: next }));
                    setMessage(null);
                  }}
                  className={fieldClass}
                />
              ))}
            </div>
          </fieldset>
          {field("storyHeading", text("storyHeading", { max: 120 }), "Заголовок рассказа на странице номера")}
          {field("longDescription", text("longDescription", { max: 2000, multiline: 5 }), "Основной текст страницы номера")}
          {field("additionalNote", text("additionalNote", { max: 1000, multiline: 2 }), "Короткий абзац после рассказа")}
        </FieldGroup>

        <FieldGroup title="Удобства">
          <CategoryAmenitiesPicker
            catalog={amenityCatalog}
            selected={amenityIds}
            onChange={(ids) => {
              setAmenityIds(ids);
              setMessage(null);
            }}
            dirty={changed}
          />
        </FieldGroup>

        <FieldGroup title="Главное в номере">
          <FeatureSection
            state={state}
            saved={category.feature}
            slug={category.fields.slug}
            form={feature}
            open={featureOpen}
            problems={featureProblems}
            onOpen={openFeature}
            onChange={setFeatureField}
          />
        </FieldGroup>

        </fieldset>

        {/* Сохранение — внизу экрана, чтобы не листать форму */}
        <div ref={saveBar} className="sticky bottom-0 z-10 -mx-1 rounded-2xl bg-card/95 backdrop-blur shadow-md p-4 flex flex-col gap-3">
          {confirm === "units" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-medium">
                Номеров станет {String(patch.unitsCount)} вместо {category.fields.unitsCount}. Сохранить?
              </p>
              <div className="flex gap-2">
                <button type="button" ref={(el) => el?.focus()} onClick={() => setConfirm(null)} disabled={locked} className={secondaryButton}>
                  Нет
                </button>
                <button type="button" onClick={save} disabled={locked || uploadBusy} className={primaryButton}>
                  Да, сохранить
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" disabled={locked || uploadBusy || !changed || hasProblems} className={primaryButton}>
                {pending === "save" ? "Сохраняем…" : uploadBusy ? "Идёт загрузка фото…" : "Сохранить"}
              </button>
              {changed && (
                <button
                  type="button"
                  onClick={() => {
                    setValues(toForm(category.fields));
                    setAmenityIds(category.amenityIds);
                    setSpecs(toSpecForm(category.cardSpecs));
                    setFeature(toFeatureForm(category.feature));
                    setFeatureOpen(hasFeatureData(category.feature));
                    setPhotos(toPhotoForms(mediaBase));
                    setStaleMedia(null);
                    setSlugEdited(false);
                    setMessage(null);
                  }}
                  disabled={locked}
                  className={secondaryButton}
                >
                  Отменить изменения
                </button>
              )}
              {hasProblems && <span className="text-sm text-red-600">Исправьте отмеченные поля</span>}
            </div>
          )}
          <div aria-live="polite">
            {message && (
              <div className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>
                <p>{message.text}</p>
                {message.records && <ConflictList records={message.records} />}
              </div>
            )}
          </div>
        </div>
      </form>

      {/* Удаление */}
      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3" aria-label="Удаление">
        <h2 className="text-lg font-semibold">Удаление</h2>
        {category.hasHistory ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm max-w-3xl">{HAS_HISTORY_TEXT}</p>
            {state === "on_sale" ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm opacity-70">Если она больше не нужна для новых гостей, снимите её с продажи.</p>
                <button type="button" onClick={toggleSale} disabled={locked} className={secondaryButton}>
                  {pending === "sale" ? "Сохраняем…" : "Снять с продажи"}
                </button>
              </div>
            ) : (
              state === "off_sale" && <p className="text-sm opacity-70">Категория уже снята с продажи — новым гостям она не видна.</p>
            )}
          </div>
        ) : confirm === "delete" ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium">Удалить категорию «{title}» насовсем? Вернуть её будет нельзя.</p>
            <div className="flex gap-2">
              <button type="button" ref={(el) => el?.focus()} onClick={() => setConfirm(null)} disabled={locked} className={secondaryButton}>
                Нет
              </button>
              <button type="button" onClick={remove} disabled={locked} className={dangerButton}>
                {pending === "delete" ? "Удаляем…" : "Да, удалить"}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm opacity-70 max-w-2xl">
              {published
                ? "Записей по категории нет — её можно удалить. Если нужно лишь временно не продавать, снимите с продажи."
                : "Черновик можно удалить."}
            </p>
            <button type="button" onClick={() => setConfirm("delete")} disabled={locked} className={`${secondaryButton} text-red-700`}>
              Удалить категорию
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function publishErrorText(data: Record<string, unknown>): string {
  if (data.error === "required_missing" && Array.isArray(data.fields)) {
    return `Чтобы опубликовать, заполните: ${(data.fields as RoomCategoryFieldKey[]).map((key) => `«${ROOM_FIELD_LABELS[key]}»`).join(", ")}.`;
  }
  return roomErrorText(data);
}

function PublishChecklist({
  missing,
  recommendedMissing,
  noPhotos,
  noAmenities,
}: {
  missing: RoomCategoryFieldKey[];
  recommendedMissing: RoomCategoryFieldKey[];
  noPhotos: boolean;
  noAmenities: boolean;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div>
        <h2 className="text-sm font-semibold">Нужно для публикации</h2>
        {missing.length === 0 ? (
          <p className="mt-1 text-sm text-green-800">Всё заполнено — можно публиковать.</p>
        ) : (
          <ul className="mt-1 text-sm list-disc pl-5">
            {missing.map((key) => (
              <li key={key}>
                <a href={`#field-${key}`} className="text-accent hover:underline">
                  {ROOM_FIELD_LABELS[key]}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(recommendedMissing.length > 0 || noPhotos || noAmenities) && (
        <div>
          <h2 className="text-sm font-semibold">Рекомендуем заполнить</h2>
          <p className="text-xs opacity-60">Публикацию не блокирует, но без этого страница номера выглядит пустой.</p>
          <ul className="mt-1 text-sm list-disc pl-5">
            {recommendedMissing.map((key) => (
              <li key={key}>
                <a href={`#field-${key}`} className="text-accent hover:underline">
                  {ROOM_FIELD_LABELS[key]}
                </a>
              </li>
            ))}
            {noAmenities && (
              <li>
                <a href="#field-amenities" className="text-accent hover:underline">
                  Удобства
                </a>{" "}
                — не выбраны, блока удобств на странице номера не будет
              </li>
            )}
            {noPhotos && (
              <li>
                <a href="#field-photos-label" className="text-accent hover:underline">
                  Фото
                </a>{" "}
                — пока их нет, на сайте будет нейтральная заглушка
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * «Главное в номере» (этап 8): необязательный блок страницы номера. Три независимых состояния —
 * сохранённые тексты, показ на сайте и фото. Выключенный показ скрывает блок, ничего не стирая.
 * Фото блока пока только просматривается (оно отдельное от списка фото категории).
 */
function FeatureSection({
  state,
  saved,
  slug,
  form,
  open,
  problems,
  onOpen,
  onChange,
}: {
  state: ReturnType<typeof categoryState>;
  saved: RoomFeatureAdmin;
  slug: string | null;
  form: FeatureForm;
  open: boolean;
  problems: Partial<Record<FeatureTextKey, string>>;
  onOpen: () => void;
  onChange: <K extends keyof FeatureForm>(key: K, value: FeatureForm[K]) => void;
}) {
  const intro = <p className="text-sm opacity-70 max-w-3xl">Необязательный блок на странице номера — о том, чем этот номер особенный.</p>;
  if (!open) {
    return (
      <>
        {intro}
        <div>
          <button type="button" onClick={onOpen} className={secondaryButton}>
            Заполнить блок
          </button>
        </div>
      </>
    );
  }

  const canShow = form.enabled || (featureValue(form.heading) !== null && featureValue(form.text) !== null);
  const input = (key: FeatureTextKey, multiline?: number) => {
    const common = {
      id: `field-feature-${key}`,
      value: form[key],
      maxLength: ROOM_FEATURE_LIMITS[key],
      onChange: (e: { target: { value: string } }) => onChange(key, e.target.value),
      "aria-invalid": problems[key] ? true : undefined,
      "aria-describedby": `field-feature-${key}-hint`,
      className: fieldClass,
    };
    return multiline ? <textarea rows={multiline} {...common} /> : <input {...common} />;
  };

  return (
    <>
      {intro}
      <p className="text-sm" id="feature-status">
        {featureStatus(state, saved)}
        {state === "on_sale" && saved.enabled && slug && (
          <>
            {" "}
            <a href={`/rooms/${slug}`} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
              Открыть страницу
            </a>
          </>
        )}
      </p>
      <Field id="field-feature-eyebrow" label={ROOM_FEATURE_LABELS.eyebrow} hint="Короткая строка над заголовком. Можно оставить пустой — тогда её не будет." problem={problems.eyebrow}>
        {input("eyebrow")}
      </Field>
      <Field id="field-feature-heading" label={ROOM_FEATURE_LABELS.heading} hint="Нужен, чтобы показывать блок" problem={problems.heading}>
        {input("heading")}
      </Field>
      <Field id="field-feature-text" label={ROOM_FEATURE_LABELS.text} hint="Нужен, чтобы показывать блок" problem={problems.text}>
        {input("text", 4)}
      </Field>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">Фото</p>
        {saved.image ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
            <div className="relative w-40 aspect-[4/3] rounded-xl overflow-hidden bg-black/5 shrink-0">
              <Image src={saved.image} alt="Фото блока «Главное в номере»" fill unoptimized className="object-cover" />
            </div>
            <p className="text-xs opacity-60 max-w-sm">
              Фото блока задано при настройке сайта. Заменить его можно будет после появления управления фотографиями.
            </p>
          </div>
        ) : (
          <p className="text-xs opacity-60">Без фото — на сайте блок будет только с текстом.</p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label className="inline-flex items-center gap-2 text-sm font-medium w-fit">
          <input
            type="checkbox"
            checked={form.enabled}
            disabled={!canShow}
            onChange={(e) => onChange("enabled", e.target.checked)}
            aria-describedby="field-feature-enabled-hint"
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Показывать на странице номера
        </label>
        <p id="field-feature-enabled-hint" className="text-xs opacity-60">
          {canShow
            ? "Если выключить, блок исчезнет со страницы номера, а тексты и фото сохранятся."
            : "Чтобы показывать блок, заполните заголовок и текст."}
        </p>
      </div>
    </>
  );
}

/** Что сейчас с блоком на сайте — по сохранённым данным, а не по форме */
function featureStatus(state: ReturnType<typeof categoryState>, saved: RoomFeatureAdmin): string {
  if (state === "draft") return "Категория — черновик: блок появится на сайте после её публикации, если показ включён.";
  if (state === "off_sale") return "Категория снята с продажи — её страницы сейчас нет на сайте. Блок сохранён.";
  return saved.enabled ? "Сейчас блок показывается на странице номера." : "Сейчас блок скрыт — тексты и фото сохранены.";
}

function FieldGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Поле формы. `plain` — значение только для чтения: подпись без связи с полем ввода */
function Field({
  id,
  label,
  required,
  plain,
  hint,
  problem,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  plain?: boolean;
  hint?: ReactNode;
  problem?: string;
  children: ReactNode;
}) {
  const caption = (
    <>
      {label}
      {required && <span className="ml-2 text-xs font-normal opacity-60">нужно для публикации</span>}
    </>
  );
  return (
    <div id={plain ? id : undefined} className="flex flex-col gap-1.5 min-w-0 scroll-mt-6">
      {plain ? (
        <p className="text-sm font-medium">{caption}</p>
      ) : (
        <label htmlFor={id} className="text-sm font-medium">
          {caption}
        </label>
      )}
      {children}
      {/* Есть всегда: на него ссылается aria-describedby поля */}
      <p id={`${id}-hint`} className={problem ? "text-xs text-red-600" : hint ? "text-xs opacity-60" : "sr-only"}>
        {problem ?? hint}
      </p>
    </div>
  );
}
