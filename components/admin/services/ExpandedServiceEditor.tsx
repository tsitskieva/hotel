"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MediaListField, type MediaListTexts } from "@/components/admin/media/MediaListField";
import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { ServiceFactsEditor, type FactSet, type ServiceFactForm } from "@/components/admin/services/ServiceFactsEditor";
import { expandedProblemsText, Field, Group } from "@/components/admin/services/serviceAdmin";
import type { ServiceExpandedAdmin, ServiceFeatureAdmin } from "@/lib/db/services";
import { serviceFactType, type ServiceFactKey } from "@/lib/serviceFacts";
import {
  EXPANDED_LIMITS,
  expandedProblems,
  featuresWithoutImage,
  infoFactsProblem,
  PAGE_MEDIA_MAX,
  PAGE_MEDIA_SLOTS,
  resolveTitle,
  sameFeatures,
  type ExpandedCta,
  type ExpandedProblem,
  type ExpandedTexts,
  type PageMediaSlot,
  type ServiceFeature,
} from "@/lib/serviceExpanded";
import { SERVICE_POPUP_ACTION_LABELS, SERVICE_POPUP_ACTIONS } from "@/lib/serviceFields";
import type { ServiceFactChoice } from "@/lib/servicePublicRules";
import { buildMediaPatch, normalizeAlt, toPhotoForms, type PhotoForm, type ServiceMediaImage } from "@/lib/serviceMedia";
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "@/lib/slug";
import type { ServiceUnit } from "@/types";

/**
 * Страница и промо расширенной услуги в редакторе услуги (C8). Входит в общую форму и
 * сохраняется её кнопкой «Сохранить» одной правкой. Всё хранится и у скрытой услуги, и при другом
 * представлении. Обязательное проверяет сервер по итоговому состоянию — только у показанной на сайте;
 * форма подсказывает то же правило заранее (lib/serviceExpanded.ts). Фото — общий контрол C7
 * (загрузка, замена, «убрать», подпись на месте показа); пункты и фото мест уходят со своим
 * `expected`, как фото услуги.
 */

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
  infoFacts: ServiceFactForm[];
}

/** Фото мест и пункты так, как их отдал сервер: база для сравнения и `expected` правки */
export interface ExpandedBase {
  pageMedia: Record<PageMediaSlot, ServiceMediaImage[]>;
  features: ServiceFeatureAdmin[];
}

const TEXT_KEYS: TextKey[] = ["label", "title", "intro", "aboutHeading", "aboutText", "featuresHeading", "infoHeading", "promoLabel", "promoTitle", "promoTeaser"];

let featureCounter = 0;

const featureForms = (features: ServiceFeatureAdmin[]): FeatureForm[] =>
  features.map((feature) => ({
    key: ++featureCounter,
    title: feature.title ?? "",
    description: feature.description ?? "",
    fact: feature.fact ?? "",
    photo: feature.mediaId !== null && feature.path ? { mediaId: feature.mediaId, path: feature.path, alt: feature.alt ?? "" } : null,
  }));

export function toExpandedForm(expanded: ServiceExpandedAdmin): ExpandedForm {
  return {
    slug: expanded.slug ?? "",
    texts: Object.fromEntries(TEXT_KEYS.map((key) => [key, expanded.texts[key] ?? ""])) as Record<TextKey, string>,
    cta: expanded.texts.cta,
    photos: Object.fromEntries(PAGE_MEDIA_SLOTS.map((slot) => [slot, toPhotoForms(expanded.pageMedia[slot])])) as Record<PageMediaSlot, PhotoForm[]>,
    features: featureForms(expanded.features),
    infoFacts: expanded.infoFacts.map((fact) => ({ key: fact.key, value: fact.value ?? "" })),
  };
}

/** Фото мест и пункты из актуального состояния сервера, тексты формы — как есть */
export function withCurrentMedia(form: ExpandedForm, base: ExpandedBase): ExpandedForm {
  return {
    ...form,
    photos: Object.fromEntries(PAGE_MEDIA_SLOTS.map((slot) => [slot, toPhotoForms(base.pageMedia[slot])])) as Record<PageMediaSlot, PhotoForm[]>,
    features: featureForms(base.features),
  };
}

const textValue = (raw: string) => (raw.trim() === "" ? null : raw.trim());

const featureOf = (form: FeatureForm): ServiceFeature => ({
  title: textValue(form.title),
  description: textValue(form.description),
  fact: textValue(form.fact),
  mediaId: form.photo?.mediaId ?? null,
  alt: form.photo ? normalizeAlt(form.photo.alt) : null,
});

const featureStateOf = (features: ServiceFeatureAdmin[]): ServiceFeature[] =>
  features.map(({ title, description, fact, mediaId, alt }) => ({ title, description, fact, mediaId, alt }));

/** Факты формы так, как их пишет запись: у «Стоимости» предлагаемой услуги значения нет */
function infoChoices(facts: ServiceFactForm[], isActive: boolean): ServiceFactChoice[] {
  return facts.map((fact) => ({
    key: fact.key,
    value: isActive && serviceFactType(fact.key).source === "booking_price" ? null : textValue(fact.value),
  }));
}

export interface ExpandedPatchResult {
  /** Поля правки услуги: expanded, pageMedia, features, infoFacts — только изменённые */
  patch: Record<string, unknown>;
  /** Менялись фото мест или пункты — их уносит «Отменить изменения» и затрагивает конфликт */
  mediaChanged: boolean;
  /** Чего не хватает для показа (по форме) */
  readiness: ExpandedProblem[];
  /** Номера пунктов (с 1) без фото — у показанной расширенной они не дадут сохранить показ */
  missingImage: number[];
  slugProblem?: string;
  infoProblems: Partial<Record<ServiceFactKey, string>>;
}

export function buildExpandedPatch(saved: ServiceExpandedAdmin, base: ExpandedBase, form: ExpandedForm, isActive: boolean, isExpanded: boolean): ExpandedPatchResult {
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
  const baseFeatures = featureStateOf(base.features);
  const featuresChanged = !sameFeatures(baseFeatures, features);
  if (featuresChanged) patch.features = { items: features, expected: baseFeatures };

  const info = infoChoices(form.infoFacts, isActive);
  if (JSON.stringify(info) !== JSON.stringify(saved.infoFacts)) patch.infoFacts = info;
  const infoProblems: Partial<Record<ServiceFactKey, string>> = {};
  const infoProblem = patch.infoFacts !== undefined ? infoFactsProblem(info, isActive) : null;
  if (infoProblem?.code === "price_value_required") infoProblems.price = "Услуга не предлагается в заявке — укажите стоимость сами или уберите факт";
  else if (infoProblem && "key" in infoProblem) infoProblems[infoProblem.key] = infoProblem.code === "duplicate" ? "Выбран дважды" : "Заполните значение или уберите факт";

  const readyFeatures = features.map((feature) => ({ title: feature.title, description: feature.description, hasImage: feature.mediaId !== null }));
  const readiness = isExpanded
    ? expandedProblems({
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
      })
    : [];
  return {
    patch,
    mediaChanged: Object.keys(pageMedia).length > 0 || featuresChanged,
    readiness,
    missingImage: featuresWithoutImage(readyFeatures),
    slugProblem,
    infoProblems,
  };
}

const singlePhotoTexts = (place: string): MediaListTexts => ({
  limit: () => `здесь одно фото — замените его или уберите.`,
  altScope: `Описание относится только к этому месту (${place}).`,
  removeLabel: () => `Убрать фото: ${place}`,
  primaryNote: "",
});

const GALLERY_TEXTS: MediaListTexts = {
  limit: (max) => `в галерее не больше ${max} фото.`,
  altScope: "Описание относится только к галерее этой услуги.",
  removeLabel: (position) => `Убрать фото ${position} из галереи`,
  primaryNote: `Порядок — как в списке. Галерея на сайте — от ${EXPANDED_LIMITS.galleryMin} фото; без фото её нет.`,
};

const INFO_SET: FactSet = {
  id: "field-info-facts",
  idPrefix: "service-info-fact",
  title: "Факты «Полезно знать»",
  intro: `От ${EXPANDED_LIMITS.infoMin} до ${EXPANDED_LIMITS.infoMax} фактов из того же справочника, что факты первого экрана, — свой набор и порядок, с фактами выше не связан. Ни одного — раздела на странице нет.`,
  max: EXPANDED_LIMITS.infoMax,
  valueMax: EXPANDED_LIMITS.infoValue,
  addSuffix: "в «Полезно знать»",
};

/**
 * Рекомендуемая длина текстов, которые определяют высоту первого экрана и промо (символы). Подсказка для
 * владельца, не правило записи: пределы полей — EXPANDED_LIMITS, а полный текст на сайте показывается всегда
 */
const ADVICE = { title: 50, intro: 180, aboutText: 700, promoTitle: 50, promoTeaser: 160 } as const;

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

export function ExpandedServiceEditor({
  form,
  onChange,
  saved,
  stale,
  onTakeCurrent,
  locked,
  shown,
  result,
  titles,
  isActive,
  price,
  unit,
  onBusyChange,
}: {
  form: ExpandedForm;
  onChange: (update: (form: ExpandedForm) => ExpandedForm) => void;
  saved: ServiceExpandedAdmin;
  /** Сервер ответил 409: фото мест или пункты изменили в другой вкладке */
  stale: boolean;
  onTakeCurrent: () => void;
  locked: boolean;
  /** После сохранения услуга будет показана на сайте расширенной */
  shown: boolean;
  result: ExpandedPatchResult;
  /** Заголовок на сайте и название — для подсказок «пусто — будет …» */
  titles: { displayName: string | null; name: string };
  isActive: boolean;
  price: number | null;
  unit: ServiceUnit;
  onBusyChange: (key: string, busy: boolean) => void;
}) {
  const setText = (key: TextKey, value: string) => onChange((current) => ({ ...current, texts: { ...current.texts, [key]: value } }));
  const setPhotos = (slot: PageMediaSlot) => (update: (items: PhotoForm[]) => PhotoForm[]) =>
    onChange((current) => ({ ...current, photos: { ...current.photos, [slot]: update(current.photos[slot]) } }));
  const pageTitle = resolveTitle(textValue(form.texts.title), titles.displayName, titles.name);
  const promoTitle = resolveTitle(textValue(form.texts.promoTitle), titles.displayName, titles.name);

  /**
   * `advice` — рекомендуемая длина для красивой вёрстки (не ограничение: предел поля — `max`, полный
   * текст на сайте показывается всегда). Счётчик подсвечивается мягко и ничего не блокирует
   */
  const text = (key: TextKey, label: string, hint: string, max: number, options: { rows?: number; problem?: ExpandedProblem; advice?: number } = {}) => {
    const id = `field-expanded-${key}`;
    const problem = options.problem && result.readiness.includes(options.problem) && shown ? "Нужно для показа на сайте" : undefined;
    const length = form.texts[key].trim().length;
    const advice = options.advice;
    const fullHint: ReactNode =
      advice === undefined ? (
        hint
      ) : (
        <>
          {hint} Для аккуратной вёрстки лучше до {advice} символов
          <span className={length > advice ? "text-amber-800" : undefined}> (сейчас {length})</span>; длиннее можно — текст покажется целиком.
        </>
      );
    return (
      <Field id={id} label={label} hint={fullHint} problem={problem}>
        {options.rows ? (
          <textarea
            id={id}
            rows={options.rows}
            maxLength={max}
            value={form.texts[key]}
            onChange={(e) => setText(key, e.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${id}-hint`}
            className={fieldClass}
          />
        ) : (
          <input
            id={id}
            maxLength={max}
            value={form.texts[key]}
            onChange={(e) => setText(key, e.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${id}-hint`}
            className={fieldClass}
          />
        )}
      </Field>
    );
  };
  const photoProblem = (problem: ExpandedProblem, textWhenMissing: string) => (shown && result.readiness.includes(problem) ? textWhenMissing : undefined);

  const address = form.slug.trim() || saved.slug;
  return (
    <Group
      title="Страница и промо расширенной услуги"
      intro="Расширенная услуга — это промо-блок на странице «Услуги» и отдельная страница этой же услуги. Шаблон страницы один: первый экран, «Об услуге», пункты, затем необязательные галерея, «Полезно знать» и кнопка связи. Заполненное хранится, даже если услуга скрыта или показана иначе."
    >
      <div
        role={shown && result.readiness.length > 0 ? "alert" : "status"}
        className={`rounded-xl px-4 py-3 text-sm max-w-3xl ${
          result.readiness.length === 0 ? "bg-green-50 text-green-900" : shown ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"
        }`}
      >
        {result.readiness.length === 0
          ? shown
            ? "Всё обязательное заполнено: после сохранения промо и страница будут на сайте."
            : "Всё обязательное заполнено. Чтобы промо и страница появились на сайте, включите «Показывать на сайте»."
          : `${expandedProblemsText(result.readiness, result.missingImage)}${shown ? " Без этого сохранить показ нельзя." : " Пока услуга не показана, можно сохранять как черновик."}`}
      </div>

      <Field
        id="field-expanded-slug"
        label="Адрес страницы"
        problem={result.slugProblem}
        hint={
          saved.slugLocked
            ? "Адрес закреплён: услуга уже показывалась на сайте, и ссылки на неё могли разойтись. Переименование услуги его не меняет."
            : `До первого показа на сайте адрес можно поправить; потом он закрепится. ${address ? "" : "Пусто — адрес появится из заголовка при сохранении."}`
        }
      >
        {saved.slugLocked ? (
          <p id="field-expanded-slug" className="py-2 text-sm">
            /services/{saved.slug}{" "}
            <a href={`/services/${saved.slug}`} target="_blank" rel="noopener noreferrer" className="text-accent-deep hover:underline">
              Открыть страницу
            </a>
          </p>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="text-sm opacity-60">/services/</span>
            <input
              id="field-expanded-slug"
              value={form.slug}
              maxLength={SLUG_MAX_LENGTH}
              onChange={(e) => onChange((current) => ({ ...current, slug: e.target.value }))}
              aria-invalid={result.slugProblem ? true : undefined}
              aria-describedby="field-expanded-slug-hint"
              className={`${fieldClass} sm:max-w-sm`}
            />
          </div>
        )}
      </Field>

      {stale && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
          <p>Фото или пункты страницы изменили в другой вкладке. Ничего не сохранено; набранный текст остался в форме.</p>
          <button type="button" onClick={onTakeCurrent} disabled={locked} className={secondaryButton}>
            Показать актуальные
          </button>
        </div>
      )}

      <Section title="Первый экран" intro="Хлебные крошки — системные. Факты первого экрана — «Факты» услуги выше (до четырёх).">
        <div className="grid gap-4 sm:grid-cols-2">
          {text("label", "Надзаголовок", "Необязательно. Короткая строка над заголовком.", EXPANDED_LIMITS.label)}
          {text("title", "Заголовок страницы (H1)", `Необязательно. Пусто — «${resolveTitle(null, titles.displayName, titles.name)}».`, EXPANDED_LIMITS.title, {
            advice: ADVICE.title,
          })}
        </div>
        {text("intro", "Вводный текст", "Обязательно. Отдельный текст первого экрана — не текст карточки и не текст промо.", EXPANDED_LIMITS.intro, {
          rows: 3,
          problem: "intro_required",
          advice: ADVICE.intro,
        })}
        <MediaListField
          id="field-expanded-hero"
          label="Фото первого экрана"
          hint="Обязательно. Крупное фото рядом с заголовком; оно же в промо, если у промо нет своего."
          items={form.photos.hero}
          onChange={setPhotos("hero")}
          fallbackAlt={pageTitle}
          max={PAGE_MEDIA_MAX.hero}
          altMax={EXPANDED_LIMITS.alt}
          problem={photoProblem("hero_image_required", "Нужно фото первого экрана")}
          onBusyChange={(busy) => onBusyChange("hero", busy)}
          texts={singlePhotoTexts("первый экран")}
          ordered={false}
        />
      </Section>

      <Section title="Об услуге">
        {text("aboutHeading", "Заголовок раздела", "Обязательно.", EXPANDED_LIMITS.aboutHeading, { problem: "about_heading_required" })}
        {text("aboutText", "Описание", "Обязательно. Подробный рассказ об услуге; абзацы разделяйте пустой строкой.", EXPANDED_LIMITS.aboutText, {
          rows: 8,
          problem: "about_text_required",
          advice: ADVICE.aboutText,
        })}
        <MediaListField
          id="field-expanded-about"
          label="Фото раздела"
          hint="Необязательно. Без фото текст занимает всю ширину."
          items={form.photos.about}
          onChange={setPhotos("about")}
          fallbackAlt={textValue(form.texts.aboutHeading) ?? pageTitle}
          max={PAGE_MEDIA_MAX.about}
          altMax={EXPANDED_LIMITS.alt}
          onBusyChange={(busy) => onBusyChange("about", busy)}
          texts={singlePhotoTexts("«Об услуге»")}
          ordered={false}
        />
      </Section>

      <Section title="Пункты" intro={`От ${EXPANDED_LIMITS.featuresMin} до ${EXPANDED_LIMITS.featuresMax}: что входит, зоны, возможности. У пункта — название, короткое описание и фото (обязательны для показа) и по желанию один короткий факт.`}>
        {text("featuresHeading", "Заголовок раздела", "Обязательно. Например: «Что вас ждёт».", EXPANDED_LIMITS.featuresHeading, { problem: "features_heading_required" })}
        <FeaturesEditor
          features={form.features}
          onChange={(features) => onChange((current) => ({ ...current, features: features(current.features) }))}
          shown={shown}
          missingImage={result.missingImage}
          problem={
            shown && result.readiness.includes("features_count")
              ? `Нужно от ${EXPANDED_LIMITS.featuresMin} до ${EXPANDED_LIMITS.featuresMax} пунктов`
              : shown && result.readiness.includes("feature_incomplete")
                ? "У каждого пункта нужны название и описание"
                : undefined
          }
          onBusyChange={onBusyChange}
        />
      </Section>

      <Section title="Галерея" intro="Необязательно.">
        <MediaListField
          id="field-expanded-gallery"
          label="Фото галереи"
          hint={`0 — галереи нет; иначе от ${EXPANDED_LIMITS.galleryMin} до ${EXPANDED_LIMITS.galleryMax} фото.`}
          items={form.photos.gallery}
          onChange={setPhotos("gallery")}
          fallbackAlt={`${pageTitle} — фото`}
          max={PAGE_MEDIA_MAX.gallery}
          altMax={EXPANDED_LIMITS.alt}
          problem={photoProblem("gallery_count", `Нужно 0 или от ${EXPANDED_LIMITS.galleryMin} до ${EXPANDED_LIMITS.galleryMax} фото`)}
          onBusyChange={(busy) => onBusyChange("gallery", busy)}
          texts={GALLERY_TEXTS}
        />
      </Section>

      <Section title="Полезно знать" intro="Необязательно.">
        {text("infoHeading", "Заголовок раздела", "Нужен, если выбран хотя бы один факт ниже. Например: «Полезно знать».", EXPANDED_LIMITS.infoHeading, {
          problem: "info_heading_required",
        })}
        <ServiceFactsEditor
          facts={form.infoFacts}
          onChange={(facts) => onChange((current) => ({ ...current, infoFacts: facts }))}
          isActive={isActive}
          price={price}
          unit={unit}
          problems={result.infoProblems}
          set={INFO_SET}
        />
      </Section>

      <Section title="Кнопка в конце страницы">
        <Field id="field-expanded-cta" label="Кнопка" hint="«Связаться с отелем» ведёт на общую страницу контактов отеля — ту же, что в окне подробностей услуг.">
          <select
            id="field-expanded-cta"
            value={form.cta}
            onChange={(e) => onChange((current) => ({ ...current, cta: e.target.value as ExpandedCta }))}
            aria-describedby="field-expanded-cta-hint"
            className={`${fieldClass} sm:max-w-xs`}
          >
            {SERVICE_POPUP_ACTIONS.map((value) => (
              <option key={value} value={value}>
                {value === "none" ? "Без кнопки" : SERVICE_POPUP_ACTION_LABELS[value]}
              </option>
            ))}
          </select>
        </Field>
      </Section>

      <Section title="Промо на странице «Услуги»" intro="Блок после списка «Ещё для вашего комфорта» со ссылкой «Подробнее» на страницу. Порядок промо — на странице «Услуги» в админке.">
        <div className="grid gap-4 sm:grid-cols-2">
          {text("promoLabel", "Надзаголовок промо", "Необязательно.", EXPANDED_LIMITS.promoLabel)}
          {text("promoTitle", "Заголовок промо", `Необязательно. Пусто — «${resolveTitle(null, titles.displayName, titles.name)}».`, EXPANDED_LIMITS.promoTitle, {
            advice: ADVICE.promoTitle,
          })}
        </div>
        {text("promoTeaser", "Текст промо", "Обязательно. Свой короткий текст — не вводный текст страницы и не текст карточки.", EXPANDED_LIMITS.promoTeaser, {
          rows: 3,
          problem: "promo_teaser_required",
          advice: ADVICE.promoTeaser,
        })}
        <MediaListField
          id="field-expanded-promo"
          label="Фото промо"
          hint="Необязательно. Пусто — промо показывает фото первого экрана."
          items={form.photos.promo}
          onChange={setPhotos("promo")}
          fallbackAlt={promoTitle}
          max={PAGE_MEDIA_MAX.promo}
          altMax={EXPANDED_LIMITS.alt}
          onBusyChange={(busy) => onBusyChange("promo", busy)}
          texts={singlePhotoTexts("промо")}
          ordered={false}
        />
      </Section>
      {result.mediaChanged && !stale && <p className="text-xs text-amber-800">Изменения фото и пунктов страницы ещё не сохранены — нажмите «Сохранить».</p>}
    </Group>
  );
}

function Section({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-4 rounded-xl border border-black/10 p-4">
      <legend className="px-1 text-sm font-medium">{title}</legend>
      {intro && <p className="-mt-1 text-xs opacity-60 max-w-3xl">{intro}</p>}
      {children}
    </fieldset>
  );
}

/**
 * Пункты по порядку: «Выше/Ниже» и «Убрать» кнопками (работают с клавиатуры), «Добавить пункт» до
 * шести. Фото пункта — тот же контрол C7 на одно фото
 */
function FeaturesEditor({
  features,
  onChange,
  problem,
  shown,
  missingImage,
  onBusyChange,
}: {
  features: FeatureForm[];
  onChange: (update: (features: FeatureForm[]) => FeatureForm[]) => void;
  problem?: string;
  /** После сохранения услуга будет показана на сайте */
  shown: boolean;
  /** Номера пунктов (с 1) без фото */
  missingImage: number[];
  onBusyChange: (key: string, busy: boolean) => void;
}) {
  const focusId = useRef<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const full = features.length >= EXPANDED_LIMITS.featuresMax;
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!focusId.current) return;
    document.getElementById(focusId.current)?.focus();
    focusId.current = null;
  });

  const update = (key: number, patch: Partial<FeatureForm>) => onChange((current) => current.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  function move(index: number, delta: -1 | 1) {
    onChange((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
    setAnnounce(`Пункт ${index + 1} — теперь ${index + delta + 1}-й`);
  }

  return (
    <div className="flex flex-col gap-3">
      {problem && <p className="text-xs text-red-600">{problem}</p>}
      {features.length === 0 && !problem && <p className="text-xs opacity-60">Пунктов нет.</p>}
      <ol className="flex flex-col gap-3">
        {features.map((feature, index) => {
          const titleId = `feature-${feature.key}-title`;
          const label = feature.title.trim() || `Пункт ${index + 1}`;
          return (
            <li key={feature.key} className="flex flex-col gap-3 rounded-xl border border-black/10 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">Пункт {index + 1}</p>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Выше: ${label}`} className={iconButton}>
                    ↑
                  </button>
                  <button type="button" onClick={() => move(index, 1)} disabled={index === features.length - 1} aria-label={`Ниже: ${label}`} className={iconButton}>
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChange((current) => current.filter((f) => f.key !== feature.key));
                      setAnnounce(`Убран пункт: ${label}`);
                      setTimeout(() => addButton.current?.focus(), 0);
                    }}
                    className={`${secondaryButton} text-red-700`}
                  >
                    Убрать<span className="sr-only"> пункт «{label}»</span>
                  </button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id={titleId} label="Название" hint="Обязательно для показа.">
                  <input
                    id={titleId}
                    value={feature.title}
                    maxLength={EXPANDED_LIMITS.featureTitle}
                    onChange={(e) => update(feature.key, { title: e.target.value })}
                    aria-describedby={`${titleId}-hint`}
                    className={fieldClass}
                  />
                </Field>
                <Field id={`feature-${feature.key}-fact`} label="Короткий факт" hint="Необязательно. Например: «до 20 гостей», «60 минут».">
                  <input
                    id={`feature-${feature.key}-fact`}
                    value={feature.fact}
                    maxLength={EXPANDED_LIMITS.featureFact}
                    onChange={(e) => update(feature.key, { fact: e.target.value })}
                    aria-describedby={`feature-${feature.key}-fact-hint`}
                    className={fieldClass}
                  />
                </Field>
              </div>
              <Field id={`feature-${feature.key}-description`} label="Описание" hint="Обязательно для показа. Пара предложений.">
                <textarea
                  id={`feature-${feature.key}-description`}
                  rows={2}
                  value={feature.description}
                  maxLength={EXPANDED_LIMITS.featureDescription}
                  onChange={(e) => update(feature.key, { description: e.target.value })}
                  aria-describedby={`feature-${feature.key}-description-hint`}
                  className={fieldClass}
                />
              </Field>
              <MediaListField
                id={`feature-${feature.key}-photo`}
                label="Фото пункта"
                hint="Обязательно для показа на сайте: пункт без фото услугу показать не даёт. Подставных картинок нет."
                problem={shown && missingImage.includes(index + 1) ? `Нужно фото пункта ${index + 1} — без него услугу нельзя показывать на сайте` : undefined}
                items={feature.photo ? [feature.photo] : []}
                onChange={(apply) =>
                  onChange((current) =>
                    current.map((f) => {
                      if (f.key !== feature.key) return f;
                      const [photo] = apply(f.photo ? [f.photo] : []);
                      return { ...f, photo: photo ?? null };
                    })
                  )
                }
                fallbackAlt={label}
                max={1}
                altMax={EXPANDED_LIMITS.alt}
                onBusyChange={(busy) => onBusyChange(`feature-${feature.key}`, busy)}
                texts={singlePhotoTexts(`пункт ${index + 1}`)}
                ordered={false}
              />
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <button
          ref={addButton}
          type="button"
          disabled={full}
          onClick={() => {
            const key = ++featureCounter;
            onChange((current) => [...current, { key, title: "", description: "", fact: "", photo: null }]);
            focusId.current = `feature-${key}-title`;
            setAnnounce("Добавлен пункт");
          }}
          className={secondaryButton}
        >
          Добавить пункт
        </button>
        <span className="text-xs opacity-60">
          {features.length} из {EXPANDED_LIMITS.featuresMax}.
        </span>
      </div>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </div>
  );
}
