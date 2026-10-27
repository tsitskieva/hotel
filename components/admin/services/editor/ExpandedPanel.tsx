"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { MediaListField, type MediaListTexts } from "@/components/admin/media/MediaListField";
import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { Collapsible } from "@/components/admin/services/editor/Collapsible";
import { useEditor } from "@/components/admin/services/editor/context";
import { FeatureRows } from "@/components/admin/services/editor/FeatureRows";
import { cardTeaserHint, SectionChip, selectClass } from "@/components/admin/services/editor/FormBits";
import { TabList, TabPanel } from "@/components/admin/services/editor/Tabs";
import { Field } from "@/components/admin/services/serviceAdmin";
import { ServiceFactsEditor, type FactSet } from "@/components/admin/services/ServiceFactsEditor";
import {
  ADVICE,
  EXPANDED_SECTIONS,
  EXPANDED_SECTION_TITLES,
  textValue,
  type ExpandedSection,
  type ExpandedSubtab,
} from "@/lib/serviceEditorDraft";
import { EXPANDED_LIMITS, PAGE_MEDIA_MAX, resolveTitle, type ExpandedCta, type ExpandedProblem, type ExpandedTexts, type PageMediaSlot } from "@/lib/serviceExpanded";
import { SERVICE_POPUP_ACTION_LABELS, SERVICE_POPUP_ACTIONS, SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";
import type { PhotoForm } from "@/lib/serviceMedia";
import { SLUG_MAX_LENGTH } from "@/lib/slug";

type TextKey = Exclude<keyof ExpandedTexts, "cta">;

const singlePhotoTexts = (place: string): MediaListTexts => ({
  limit: () => "здесь одно фото — замените его или уберите.",
  altScope: `Описание относится только к этому месту (${place}).`,
  removeLabel: () => `Убрать фото: ${place}`,
  primaryNote: "",
});

const GALLERY_TEXTS: MediaListTexts = {
  limit: (max) => `в галерее не больше ${max} фото.`,
  altScope: "Описание относится только к галерее этой услуги.",
  removeLabel: (position) => `Убрать фото ${position} из галереи`,
  primaryNote: "Порядок — как в списке.",
};

const INFO_SET: FactSet = {
  id: "field-info-facts",
  idPrefix: "service-info-fact",
  title: "Факты «Полезно знать»",
  intro: "Свой набор и порядок, с фактами первого экрана не связан.",
  max: EXPANDED_LIMITS.infoMax,
  valueMax: EXPANDED_LIMITS.infoValue,
  addSuffix: "в «Полезно знать»",
};

/**
 * Расширенная услуга: внутренние вкладки «Промо» и «Страница услуги». На странице шесть сворачиваемых
 * секций в фиксированном порядке (первоначально свёрнуты); у каждой — состояние по существующей готовности
 * (lib/serviceExpanded.ts). Пустые допустимые секции ошибкой не считаются.
 */
/**
 * Подробности (окно обычной и ключевой услуги) расширенной не нужны — её полей у представления «Расширенная» на экране нет. Но
 * запись не принимает включённые подробности без текста у любой услуги. Если владелец включил их у обычной, не написал текст и
 * переключил представление, блокер указывал бы на поле, которого здесь нет. Это и есть выход: «Выключить подробности» — текст и
 * действие остаются в услуге, правило записи не обходится (выключенные подробности текста не требуют).
 */
function StuckDetailsNotice() {
  const { values, set } = useEditor();
  if (!values.popupEnabled || values.popupDescription.trim() !== "") return null;
  return (
    <div id="field-popup-off" tabIndex={-1} role="group" aria-label="Подробности включены без текста" className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 outline-none sm:flex-row sm:items-center sm:justify-between">
      <p>Подробности включены, но текста нет. Расширенная услуга их не использует, а сохранить такое состояние нельзя. Выключите их — текст и кнопка в услуге останутся.</p>
      <button type="button" onClick={() => set("popupEnabled", false)} className={`${secondaryButton} shrink-0`}>
        Выключить подробности
      </button>
    </div>
  );
}

export function ExpandedPanel() {
  const { result, subtab, setSubtab } = useEditor();
  const count = (which: ExpandedSubtab) => result.blockers.filter((blocker) => blocker.reveal?.subtab === which).length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <StuckDetailsNotice />
      <TabList
        label="Разделы расширенной услуги"
        idPrefix="expanded-sub"
        size="sm"
        active={subtab}
        onChange={setSubtab}
        tabs={[
          { id: "promo", label: "Промо", problems: count("promo") },
          { id: "page", label: "Страница услуги", problems: count("page") },
        ]}
      />
      <TabPanel idPrefix="expanded-sub" id="promo" active={subtab === "promo"}>
        <PromoPanel />
      </TabPanel>
      <TabPanel idPrefix="expanded-sub" id="page" active={subtab === "page"}>
        <PagePanel />
      </TabPanel>
    </div>
  );
}

/** Текстовое поле расширенной: метка, обязательность, мягкий счётчик рекомендуемой длины */
function TextField({
  field,
  label,
  hint,
  max,
  rows,
  required,
  problem,
  advice,
  cardTeaser,
}: {
  field: TextKey;
  label: string;
  hint?: string;
  max: number;
  rows?: number;
  required?: boolean;
  /** Проблема готовности, которую красим, когда услуга будет показана */
  problem?: ExpandedProblem;
  advice?: number;
  /** Короткое описание карточки: счётчик общего лимита и ошибка, когда текст меняют сверх него */
  cardTeaser?: boolean;
}) {
  const { values, update, result, validation } = useEditor();
  const id = `field-expanded-${field}`;
  const value = values.expanded.texts[field];
  const length = value.trim().length;
  // Нужно для показа на сайте: поле красное после ухода из него (текст ошибки — только для скринридера)
  const missing = problem !== undefined && result.shownExpanded && result.expandedGaps.includes(problem) && validation.checked(id);
  const over = advice !== undefined && length > advice;
  const overLimit = cardTeaser ? result.problems.promoTeaser : undefined;
  const note: ReactNode = cardTeaser ? cardTeaserHint(length, result.promoTeaserLegacy) : over ? `Длиннее ${advice} символов — вёрстка может быть неаккуратной (сейчас ${length}); текст покажется целиком.` : hint;
  const onChange = (next: string) => update((draft) => ({ ...draft, expanded: { ...draft.expanded, texts: { ...draft.expanded.texts, [field]: next } } }));
  return (
    <Field id={id} label={label} required={required} hint={note} problem={overLimit ?? (missing ? "Нужно для показа на сайте" : undefined)}>
      {rows ? (
        <textarea
          id={id}
          rows={rows}
          maxLength={max}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={missing ? true : undefined}
          aria-describedby={`${id}-hint`}
          className={fieldClass}
        />
      ) : (
        <input
          id={id}
          maxLength={max}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={missing ? true : undefined}
          aria-describedby={`${id}-hint`}
          className={fieldClass}
        />
      )}
    </Field>
  );
}

/** Место одного фото страницы или галерея — на общем контроле C7, сеткой */
function SlotPhotos({
  slot,
  label,
  hint,
  fallbackAlt,
  texts,
  single,
  problem,
}: {
  slot: PageMediaSlot;
  label: string;
  hint?: string;
  fallbackAlt: string;
  texts: MediaListTexts;
  single: boolean;
  problem?: string;
}) {
  const { values, update, busyFor } = useEditor();
  return (
    <MediaListField
      id={`field-expanded-${slot}`}
      label={label}
      hint={hint}
      items={values.expanded.photos[slot]}
      onChange={(apply: (items: PhotoForm[]) => PhotoForm[]) =>
        update((draft) => ({ ...draft, expanded: { ...draft.expanded, photos: { ...draft.expanded.photos, [slot]: apply(draft.expanded.photos[slot]) } } }))
      }
      fallbackAlt={fallbackAlt}
      max={PAGE_MEDIA_MAX[slot]}
      altMax={EXPANDED_LIMITS.alt}
      problem={problem}
      onBusyChange={busyFor(`slot-${slot}`)}
      texts={texts}
      ordered={!single}
      // Первое фото галереи — не обложка: обложка страницы — «Первый экран»
      cover={false}
    />
  );
}

function PromoPanel() {
  const { service, values, result } = useEditor();
  const promoTitle = resolveTitle(textValue(values.expanded.texts.promoTitle), textValue(values.displayName), values.name.trim() || service.name);
  const photo = values.expanded.photos.promo[0] ?? values.expanded.photos.hero[0] ?? null;
  const ownPhoto = values.expanded.photos.promo.length > 0;
  const label = textValue(values.expanded.texts.promoLabel);
  const teaser = textValue(values.expanded.texts.promoTeaser);

  return (
    <div className="flex flex-col gap-4 rounded-2xl bg-card p-4 shadow-sm md:p-5">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Карточка на странице «Услуги»</span>
        <SectionChip state={result.promo} strict={result.shownExpanded} />
        <span className="text-xs opacity-60">Карточка ведёт на страницу услуги. Порядок карточек — на странице «Услуги» в админке.</span>
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField field="promoLabel" label="Надзаголовок" max={EXPANDED_LIMITS.promoLabel} />
        <TextField field="promoTitle" label="Заголовок" hint={`Пусто — «${resolveTitle(null, textValue(values.displayName), values.name.trim() || service.name)}».`} max={EXPANDED_LIMITS.promoTitle} advice={ADVICE.promoTitle} />
      </div>
      <TextField field="promoTeaser" label="Текст промо" required rows={3} max={EXPANDED_LIMITS.promoTeaser} problem="promo_teaser_required" cardTeaser />
      <SlotPhotos slot="promo" label="Фото промо" hint="Необязательно. Пусто — берётся фото первого экрана." fallbackAlt={promoTitle} texts={singlePhotoTexts("промо")} single />

      <div>
        <p className="mb-1.5 text-xs font-medium opacity-70">Как будет выглядеть карточка</p>
        <div aria-label="Предпросмотр карточки" className="flex max-w-sm flex-col overflow-hidden rounded-2xl border border-black/10 bg-card/70">
          <div className="relative aspect-[2/1] w-full bg-black/5">
            {photo ? (
              <Image src={photo.path} alt="" fill sizes="(min-width: 640px) 240px, 100vw" unoptimized={photo.path.endsWith(".svg")} className="object-cover" />
            ) : (
              <p className="absolute inset-0 flex items-center justify-center p-3 text-center text-xs opacity-60">Фото нет: добавьте фото первого экрана или промо</p>
            )}
          </div>
          <div className="flex min-w-0 flex-col justify-center p-4">
            {label && <p className="mb-1 break-words text-xs uppercase tracking-wide text-accent-deep">{label}</p>}
            <p className="break-words font-serif text-xl leading-tight">{promoTitle}</p>
            <p className="mt-2 whitespace-pre-line break-words text-sm leading-relaxed opacity-80">{teaser ?? "Текст промо не заполнен"}</p>
            <span aria-hidden className="mt-3 inline-flex h-8 w-8 items-center justify-center self-end rounded-full bg-accent-soft text-accent-deep">→</span>
          </div>
        </div>
        {photo && !ownPhoto && <p className="mt-1.5 text-xs opacity-60">Показано фото первого экрана: своего фото у промо нет.</p>}
      </div>
    </div>
  );
}

function PagePanel() {
  const { service, values, update, set, result, openSections, toggleSection, validation } = useEditor();
  const saved = service.expanded;
  const pageTitle = resolveTitle(textValue(values.expanded.texts.title), textValue(values.displayName), values.name.trim() || service.name);
  const strict = result.shownExpanded;
  // Фото красятся после ухода из места; общее число возможностей — свойство списка, у него одного поля нет
  const GAP_FIELD: Partial<Record<ExpandedProblem, string>> = { hero_image_required: "field-expanded-hero", gallery_count: "field-expanded-gallery" };
  const gap = (problem: ExpandedProblem, text: string) => {
    const owner = GAP_FIELD[problem];
    return strict && result.expandedGaps.includes(problem) && (!owner || validation.checked(owner)) ? text : undefined;
  };

  const section = (key: ExpandedSection, children: ReactNode) => (
    <Collapsible
      key={key}
      id={`expanded-section-${key}`}
      title={EXPANDED_SECTION_TITLES[key]}
      state={result.sections[key]}
      strict={strict}
      open={openSections.has(key)}
      onToggle={() => toggleSection(key)}
    >
      {children}
    </Collapsible>
  );

  const body: Record<ExpandedSection, ReactNode> = {
    first: (
      <>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField field="label" label="Надзаголовок" max={EXPANDED_LIMITS.label} />
          <TextField field="title" label="Заголовок страницы (H1)" hint={`Пусто — «${resolveTitle(null, textValue(values.displayName), values.name.trim() || service.name)}».`} max={EXPANDED_LIMITS.title} advice={ADVICE.title} />
        </div>
        <TextField field="intro" label="Вводный текст" required rows={3} max={EXPANDED_LIMITS.intro} problem="intro_required" advice={ADVICE.intro} />
        <SlotPhotos
          slot="hero"
          label="Фото первого экрана"
          hint="Обязательно. Оно же в промо, если у промо нет своего."
          fallbackAlt={pageTitle}
          texts={singlePhotoTexts("первый экран")}
          single
          problem={gap("hero_image_required", "Нужно фото первого экрана")}
        />
        <ServiceFactsEditor
          note={`Факты услуги: все показываются на первом экране страницы по порядку; первые ${SERVICE_PUBLIC_LIMITS.keyCardFacts} — ещё и на карточке в списке услуг.`}
          facts={values.facts}
          onChange={(facts) => set("facts", facts)}
          isActive={values.isActive}
          price={result.price}
          unit={values.unit}
          problems={result.factProblems}
        />
      </>
    ),
    about: (
      <>
        <TextField field="aboutHeading" label="Заголовок раздела" required max={EXPANDED_LIMITS.aboutHeading} problem="about_heading_required" />
        <TextField field="aboutText" label="Описание" required hint="Абзацы разделяйте пустой строкой." rows={6} max={EXPANDED_LIMITS.aboutText} problem="about_text_required" advice={ADVICE.aboutText} />
        <SlotPhotos
          slot="about"
          label="Фото раздела"
          hint="Необязательно. Без фото текст занимает всю ширину."
          fallbackAlt={textValue(values.expanded.texts.aboutHeading) ?? pageTitle}
          texts={singlePhotoTexts("«Об услуге»")}
          single
        />
      </>
    ),
    features: (
      <>
        <TextField field="featuresHeading" label="Заголовок раздела" required hint="Например: «Что вас ждёт»." max={EXPANDED_LIMITS.featuresHeading} problem="features_heading_required" />
        {gap("features_count", `Нужно от ${EXPANDED_LIMITS.featuresMin} до ${EXPANDED_LIMITS.featuresMax} возможностей`) && (
          <FieldProblem id="expanded-features-problem" text={`Нужно от ${EXPANDED_LIMITS.featuresMin} до ${EXPANDED_LIMITS.featuresMax} возможностей`} />
        )}
        <FeatureRows features={values.expanded.features} onChange={(apply) => update((draft) => ({ ...draft, expanded: { ...draft.expanded, features: apply(draft.expanded.features) } }))} shown={strict} />
      </>
    ),
    gallery: (
      <SlotPhotos
        slot="gallery"
        label="Фото галереи"
        hint={`Необязательно: 0 — галереи нет; иначе от ${EXPANDED_LIMITS.galleryMin} до ${EXPANDED_LIMITS.galleryMax} фото.`}
        fallbackAlt={`${pageTitle} — фото`}
        texts={GALLERY_TEXTS}
        single={false}
        problem={gap("gallery_count", `Нужно 0 или от ${EXPANDED_LIMITS.galleryMin} до ${EXPANDED_LIMITS.galleryMax} фото`)}
      />
    ),
    info: (
      <>
        <TextField field="infoHeading" label="Заголовок раздела" hint="Нужен, если выбран хотя бы один факт. Например: «Полезно знать»." max={EXPANDED_LIMITS.infoHeading} problem="info_heading_required" />
        <ServiceFactsEditor
          facts={values.expanded.infoFacts}
          onChange={(facts) => update((draft) => ({ ...draft, expanded: { ...draft.expanded, infoFacts: facts } }))}
          isActive={values.isActive}
          price={result.price}
          unit={values.unit}
          problems={result.infoProblems}
          set={INFO_SET}
        />
      </>
    ),
    cta: (
      <Field id="field-expanded-cta" label="Кнопка в конце страницы" hint="Показывает блок «Хотите узнать больше?» с кнопками «Позвонить», Telegram и WhatsApp — контакты отеля.">
        <select
          id="field-expanded-cta"
          value={values.expanded.cta}
          onChange={(e) => update((draft) => ({ ...draft, expanded: { ...draft.expanded, cta: e.target.value as ExpandedCta } }))}
          aria-describedby="field-expanded-cta-hint"
          className={`${selectClass} sm:max-w-xs`}
        >
          {SERVICE_POPUP_ACTIONS.map((value) => (
            <option key={value} value={value}>
              {value === "none" ? "Без кнопки" : SERVICE_POPUP_ACTION_LABELS[value]}
            </option>
          ))}
        </select>
      </Field>
    ),
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-sm md:p-5">
      <Field
        id="field-expanded-slug"
        label="Адрес страницы"
        problem={result.slugProblem}
        hint={saved.slugLocked ? "Закреплён: услуга уже показывалась на сайте." : saved.slug ? "До первого показа на сайте можно поправить; потом закрепится." : "Пусто — адрес появится из заголовка при сохранении."}
      >
        {saved.slugLocked ? (
          <p id="field-expanded-slug" className="py-1.5 text-sm">
            /services/{saved.slug}
          </p>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="text-sm opacity-60">/services/</span>
            <input
              id="field-expanded-slug"
              value={values.expanded.slug}
              maxLength={SLUG_MAX_LENGTH}
              onChange={(e) => update((draft) => ({ ...draft, expanded: { ...draft.expanded, slug: e.target.value } }))}
              aria-invalid={result.slugProblem ? true : undefined}
              aria-describedby="field-expanded-slug-hint"
              className={`${fieldClass} sm:max-w-sm`}
            />
          </div>
        )}
      </Field>
      <div className="flex flex-col gap-2">
        {EXPANDED_SECTIONS.map((key) => section(key, body[key]))}
      </div>
    </div>
  );
}
