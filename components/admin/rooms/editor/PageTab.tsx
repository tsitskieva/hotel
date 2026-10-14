"use client";

import Image from "next/image";
import { FieldGroup, Field, TextField } from "@/components/admin/rooms/editor/FormBits";
import { useRoomEditor } from "@/components/admin/rooms/editor/context";
import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { ROOM_FEATURE_DEFAULT_EYEBROW, ROOM_FEATURE_LABELS, ROOM_FEATURE_LIMITS, type RoomFeatureAdmin } from "@/lib/roomCategoryFields";
import { FEATURE_TEXT_KEYS, featureValue, type FeatureForm, type FeatureTextKey } from "@/lib/roomEditorDraft";
import type { CategoryState } from "@/lib/roomsListView";

/**
 * «Страница номера»: только то, что читает страница /rooms/<адрес> — подзаголовок, рассказ (заголовок, текст,
 * дополнение) и блок «Главное в номере». «Отличия от других номеров» здесь нет: на сайте их никто не читает,
 * поле скрыто, данные сохранены без изменений.
 */
export function PageTab() {
  return (
    <>
      <FieldGroup title="Шапка и рассказ" hint="Подзаголовок стоит под названием в шапке страницы номера; рассказ — раздел ниже с заголовком, основным текстом и коротким дополнением.">
        <TextField k="tagline" max={200} hint="Под названием на странице номера." />
        <TextField k="storyHeading" max={120} hint="Заголовок рассказа на странице номера." />
        <TextField k="longDescription" max={2000} multiline={5} hint="Основной текст рассказа." />
        <TextField k="additionalNote" max={1000} multiline={2} hint="Короткий абзац после рассказа." />
      </FieldGroup>

      <FieldGroup title="Главное в номере" hint="Необязательный блок на странице номера — о том, чем этот номер особенный.">
        <FeatureSection />
      </FieldGroup>
    </>
  );
}

/** Что сейчас с блоком на сайте — по сохранённым данным, а не по форме */
function featureStatus(state: CategoryState, saved: RoomFeatureAdmin): string {
  if (state === "draft") return "Категория — черновик: блок появится на сайте после её публикации, если показ включён.";
  if (state === "off_sale") return "Категория снята с продажи — её страницы сейчас нет на сайте. Блок сохранён.";
  return saved.enabled ? "Сейчас блок показывается на странице номера." : "Сейчас блок скрыт — тексты и фото сохранены.";
}

/**
 * Сводка блока по ТЕКУЩЕМУ черновику (с пометкой несохранённых правок) и раскрываемая правка тех же полей.
 * Состояние «на сайте сейчас» и фото — по сохранённым данным. Фото блока только для просмотра: его ставит
 * перенос из конфига, управления фото нет.
 */
function FeatureSection() {
  const { category, state, draft, evaluation, update, featureOpen, setFeatureOpen } = useRoomEditor();
  const saved = category.feature;
  const form = draft.feature;
  const hasContent = FEATURE_TEXT_KEYS.some((key) => featureValue(form[key]) !== null) || saved.image !== null;
  const canShow = form.enabled || (featureValue(form.heading) !== null && featureValue(form.text) !== null);

  function setField<K extends keyof FeatureForm>(key: K, value: FeatureForm[K]) {
    update((current) => ({ ...current, feature: { ...current.feature, [key]: value } }));
  }

  function open() {
    // Первое заполнение: подставляем привычный надзаголовок, владелец может стереть
    if (featureValue(form.eyebrow) === null && !hasContent) setField("eyebrow", ROOM_FEATURE_DEFAULT_EYEBROW);
    setFeatureOpen(true);
  }

  const input = (key: FeatureTextKey, multiline?: number) => {
    const common = {
      id: `field-feature-${key}`,
      value: form[key],
      maxLength: ROOM_FEATURE_LIMITS[key],
      onChange: (event: { target: { value: string } }) => setField(key, event.target.value),
      "aria-invalid": evaluation.featureProblems[key] ? true : undefined,
      "aria-describedby": `field-feature-${key}-hint`,
      className: fieldClass,
    };
    return multiline ? <textarea rows={multiline} {...common} /> : <input {...common} />;
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm" id="feature-status">
        {featureStatus(state, saved)}
        {state === "on_sale" && saved.enabled && category.fields.slug && (
          <>
            {" "}
            <a href={`/rooms/${category.fields.slug}`} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
              Открыть страницу<span className="sr-only"> (откроется в новой вкладке)</span>
            </a>
          </>
        )}
      </p>

      {hasContent ? (
        <div className="flex flex-col gap-3 rounded-xl border border-black/10 p-3 sm:flex-row sm:items-start">
          {saved.image && (
            <div className="relative aspect-[4/3] w-36 shrink-0 overflow-hidden rounded-lg bg-black/5">
              <Image src={saved.image} alt="Фото блока «Главное в номере»" fill sizes="144px" unoptimized className="object-cover" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold">Сводка блока</p>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${form.enabled ? "bg-green-100 text-green-800" : "bg-black/5 text-black/60"}`}>
                {form.enabled ? "Показ включён" : "Показ выключен"}
              </span>
              {evaluation.featureChanged && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">Есть несохранённые изменения</span>}
            </div>
            {featureValue(form.eyebrow) && <p className="mt-1 text-xs uppercase tracking-wide opacity-60">{form.eyebrow.trim()}</p>}
            <p className="mt-0.5 break-words text-sm font-medium">{featureValue(form.heading) ?? <span className="opacity-60">Заголовок не заполнен</span>}</p>
            <p className="mt-0.5 line-clamp-3 break-words text-sm opacity-75">{featureValue(form.text) ?? <span className="opacity-60">Текст не заполнен</span>}</p>
            {saved.image ? (
              <p className="mt-1 text-xs opacity-60">Фото задано при настройке сайта; заменить его можно будет после появления управления фотографиями.</p>
            ) : (
              <p className="mt-1 text-xs opacity-60">Без фото — на сайте блок будет только с текстом.</p>
            )}
          </div>
        </div>
      ) : (
        !featureOpen && <p className="text-sm opacity-70">Блок не заполнен.</p>
      )}

      <div>
        <button
          type="button"
          onClick={() => (featureOpen ? setFeatureOpen(false) : open())}
          aria-expanded={featureOpen}
          aria-controls="feature-edit"
          className={secondaryButton}
        >
          {featureOpen ? "Свернуть" : hasContent ? "Изменить" : "Заполнить блок"}
        </button>
      </div>

      <div id="feature-edit" hidden={!featureOpen} className="flex flex-col gap-4">
        <Field id="field-feature-eyebrow" label={ROOM_FEATURE_LABELS.eyebrow} hint="Короткая строка над заголовком. Можно оставить пустой — тогда её не будет." problem={evaluation.featureProblems.eyebrow}>
          {input("eyebrow")}
        </Field>
        <Field id="field-feature-heading" label={ROOM_FEATURE_LABELS.heading} hint="Нужен, чтобы показывать блок" problem={evaluation.featureProblems.heading}>
          {input("heading")}
        </Field>
        <Field id="field-feature-text" label={ROOM_FEATURE_LABELS.text} hint="Нужен, чтобы показывать блок" problem={evaluation.featureProblems.text}>
          {input("text", 4)}
        </Field>
        <div className="flex flex-col gap-1">
          <label className="inline-flex w-fit items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.enabled}
              disabled={!canShow}
              onChange={(event) => setField("enabled", event.target.checked)}
              aria-describedby="field-feature-enabled-hint"
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Показывать на странице номера
          </label>
          <p id="field-feature-enabled-hint" className="text-xs opacity-60">
            {canShow ? "Если выключить, блок исчезнет со страницы номера, а тексты и фото сохранятся." : "Чтобы показывать блок, заполните заголовок и текст."}
          </p>
        </div>
      </div>
    </div>
  );
}
