"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { LeisureCreditsEditor, EMPTY_CREDIT } from "@/components/admin/leisure/LeisureCreditsEditor";
import { LeisureDeleteDialog } from "@/components/admin/leisure/LeisureDeleteDialog";
import { LeisureFactsEditor } from "@/components/admin/leisure/LeisureFactsEditor";
import { LeisurePointPicker } from "@/components/admin/leisure/LeisurePointPicker";
import { MediaListField, type MediaListTexts } from "@/components/admin/media/MediaListField";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { Chip, NoticeLine, useDiscreteAction, useServerDraft, useUnsavedGuard } from "@/components/admin/services/ui";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import {
  LEISURE_CATEGORIES,
  LEISURE_CTA,
  LEISURE_KIND_LABELS,
  LEISURE_LIMITS,
  LEISURE_PHOTOS_MAX,
  creditFieldProblems,
  creditIsEmpty,
  creditProblems,
  factFieldProblems,
  leisureInvalid,
  leisureMissing,
  type LeisureDraft,
} from "@/lib/leisureFields";
import type { LeisureEditorState } from "@/lib/leisureAdmin";
import { normalizeAlt, type PhotoForm } from "@/lib/serviceMedia";
import type { LeisureCardLink, LeisureCategoryKey, LeisureCredit, LeisureCtaKind, LeisureFactRecord, LeisureKind } from "@/types/leisure";

/**
 * Редактор объекта «Чем заняться»: один черновик и одно явное сохранение (`PATCH /api/admin/leisure/places/<id>`, версия объекта
 * сверяется на сервере). Файл фото загружается отдельно и сразу (общая загрузка медиа), но привязка, порядок фото, авторство,
 * тексты, факты, место, действия и показ уходят вместе, одной записью. Неполный объект сохраняется скрытым — экран объясняет,
 * чего не хватает; публикация неполного невозможна. Ошибка не стирает введённое. Уйти с несохранённым — предупреждение.
 */

const PHOTO_TEXTS: MediaListTexts = {
  limit: (max) => `можно не больше ${max} фото на объект.`,
  altScope: "Описание относится только к этому объекту; пусто — на сайте будет его название.",
  removeLabel: (position) => `Убрать фото ${position} из объекта`,
  primaryNote: "Первое фото — главное: оно показывается на карточке, в окне подробностей и на главной. Без него объект нельзя опубликовать.",
};

interface Draft {
  kind: LeisureKind;
  title: string;
  summary: string;
  description: string;
  note: string;
  primaryCategory: LeisureCategoryKey;
  extraCategories: LeisureCategoryKey[];
  coordinates: { lat: number; lng: number } | null;
  cardLink: LeisureCardLink | null;
  cta: LeisureCtaKind;
  facts: LeisureFactRecord[];
  photos: PhotoForm[];
  credits: Record<number, LeisureCredit>;
  published: boolean;
}

function draftOf(state: LeisureEditorState): Draft {
  const { place } = state;
  return {
    kind: place.kind,
    title: place.title,
    summary: place.summary,
    description: place.description,
    note: place.note,
    primaryCategory: place.primaryCategory,
    extraCategories: place.extraCategories,
    coordinates: place.coordinates,
    cardLink: place.cardLink,
    cta: place.cta,
    facts: place.facts,
    photos: place.photos.map((photo) => ({ mediaId: photo.mediaId, path: photo.path, alt: photo.alt ?? "" })),
    credits: Object.fromEntries(place.photos.flatMap((photo) => (photo.credit ? [[photo.mediaId, photo.credit]] : []))),
    published: place.published,
  };
}

const toLeisureDraft = (draft: Draft): LeisureDraft => ({ ...draft, photoCount: draft.photos.length });

function errorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "stale":
      return "Объект изменили в другой вкладке. Ничего не сохранено. Нажмите «Показать актуальные» — несохранённые правки на этом экране при этом пропадут.";
    case "not_found":
      return "Объекта больше нет в каталоге — вернитесь к списку.";
    case "incomplete":
      return `Объект нельзя опубликовать: не хватает — ${Array.isArray(data.missing) ? (data.missing as string[]).join(", ") : "обязательных данных"}. Ничего не сохранено, прежнее состояние объекта не изменилось.`;
    case "invalid":
      return `Проверьте заполнение: ${Array.isArray(data.problems) ? (data.problems as string[]).join("; ") : "значения не приняты"}. Введённое осталось на экране.`;
    case "media_missing":
    case "media_trashed":
      return "Одно из фото больше нельзя использовать — загрузите его заново. Ничего не сохранено.";
    case "media_duplicate":
      return "Одно и то же фото выбрано дважды. Ничего не сохранено.";
    case "link_invalid":
      return "Связанная страница недоступна для выбора. Ничего не сохранено.";
    case "invalid_input":
      return "Не удалось разобрать форму. Обновите страницу.";
    default:
      return "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.";
  }
}

export function LeisurePlaceEditor({ state }: { state: LeisureEditorState }) {
  const { place, options } = state;
  const { busy, notice, run } = useDiscreteAction();
  const serverDraft = draftOf(state);
  const form = useServerDraft<Draft>(serverDraft);
  const { draft, setDraft, dirty } = form;
  useUnsavedGuard(dirty);
  const ids = useId();
  const [photoBusy, setPhotoBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);

  // Версия, на которую опирается черновик: после «Показать актуальные» и успешного сохранения — новая, иначе та, с которой он начат
  const [baseRevision, setBaseRevision] = useState(place.revision);
  if (!dirty && baseRevision !== place.revision) setBaseRevision(place.revision);
  const outdated = baseRevision !== place.revision;

  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const leisureDraft = toLeisureDraft(draft);
  const missing = leisureMissing(leisureDraft);
  const invalid = leisureInvalid(leisureDraft);
  const creditErrors = draft.photos.flatMap((photo) => creditProblems(draft.credits[photo.mediaId] ?? null));
  const blocked = draft.published && missing.length > 0;

  // Ошибки у самих полей: название, описания (обязательны у опубликованного), факты и авторство. Поле красное после ухода из него
  // или попытки сохранить; остальное (число фото, категории, публикация) объясняют блоки «Для публикации не хватает» ниже
  const validation = useFieldValidation();
  const required = (value: string, text: string) => (draft.published && !value.trim() ? text : undefined);
  const lengthOf = (value: string, max: number) => (value.length > max ? `Не больше ${max} знаков` : undefined);
  const fieldProblems: Record<string, string | undefined> = {
    title: required(draft.title, "Укажите название") ?? lengthOf(draft.title, LEISURE_LIMITS.title),
    summary: required(draft.summary, "Укажите короткое описание") ?? lengthOf(draft.summary, LEISURE_LIMITS.summary),
    description: required(draft.description, "Укажите полное описание") ?? lengthOf(draft.description, LEISURE_LIMITS.description),
    note: lengthOf(draft.note, LEISURE_LIMITS.note),
  };
  const fieldOrder: string[] = ["title", "summary", "description", "note"];
  draft.photos.forEach((photo) => {
    for (const problem of creditFieldProblems(draft.credits[photo.mediaId] ?? null)) {
      const key = `credit-${photo.mediaId}-${problem.field}`;
      fieldProblems[key] ??= problem.text;
      if (!fieldOrder.includes(key)) fieldOrder.push(key);
    }
  });
  draft.facts.forEach((fact, index) => {
    for (const problem of factFieldProblems(fact)) {
      const suffix = problem.field === "minutes" ? "min" : problem.field === "minutesMax" ? "max" : "text";
      const key = `${ids}-fact-${index}-${suffix}`;
      fieldProblems[key] ??= problem.text;
      if (!fieldOrder.includes(key)) fieldOrder.push(key);
    }
  });
  const hasFieldProblems = Object.values(fieldProblems).some(Boolean);
  const fieldInvalid = (key: string) => validation.invalid(key, fieldProblems[key]);
  const locked = busy || photoBusy;
  const hotel = draft.kind === "hotel";

  function changeKind(kind: LeisureKind) {
    if (kind === "hotel") set({ kind, primaryCategory: "hotel", extraCategories: [], coordinates: null, cta: draft.cta === "route" ? "none" : draft.cta });
    else set({ kind, primaryCategory: draft.primaryCategory === "hotel" ? "excursions" : draft.primaryCategory });
  }

  function changePrimary(key: LeisureCategoryKey) {
    set({ primaryCategory: key, extraCategories: draft.extraCategories.filter((extra) => extra !== key) });
  }

  function toggleExtra(key: LeisureCategoryKey) {
    set({ extraCategories: draft.extraCategories.includes(key) ? draft.extraCategories.filter((extra) => extra !== key) : [...draft.extraCategories, key] });
  }

  function save() {
    // Поля с ошибкой: красные, фокус на первом; запроса нет
    if (hasFieldProblems) {
      validation.submit(fieldProblems, fieldOrder, (key) => (["title", "summary", "description", "note"].includes(key) ? `${ids}-${key}` : key));
      return;
    }
    const body = {
      expectedRevision: baseRevision,
      kind: draft.kind,
      title: draft.title,
      summary: draft.summary,
      description: draft.description,
      note: draft.note,
      primaryCategory: draft.primaryCategory,
      extraCategories: draft.extraCategories,
      coordinates: hotel ? null : draft.coordinates,
      cardLink: draft.cardLink,
      cta: draft.cta,
      facts: draft.facts.map((fact) => ({ ...fact, text: fact.type === "travel" ? "" : fact.text })),
      photos: draft.photos.map((photo) => ({ mediaId: photo.mediaId, alt: normalizeAlt(photo.alt) })),
      credits: draft.photos.map((photo) => {
        const credit = draft.credits[photo.mediaId] ?? EMPTY_CREDIT;
        return { mediaId: photo.mediaId, credit: creditIsEmpty(credit) ? null : credit };
      }),
      published: draft.published,
    };
    void run({
      send: async () => {
        const res = await sendJson(`/api/admin/leisure/places/${place.id}`, "PATCH", body);
        if (res && res.status === 200 && typeof res.data.revision === "number") setBaseRevision(res.data.revision);
        return res;
      },
      ok: draft.published ? "Сохранено. Объект опубликован." : "Сохранено. Объект скрыт от гостей.",
      error: errorText,
    });
  }

  function showCurrent() {
    form.reset();
    validation.reset();
    setBaseRevision(place.revision);
  }

  const linkValue = draft.cardLink ? (draft.cardLink.kind === "section" ? `section:${draft.cardLink.key}` : `service:${draft.cardLink.id}`) : "";
  function changeLink(value: string) {
    if (!value) return set({ cardLink: null });
    const [kind, ref] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
    set({ cardLink: kind === "section" ? { kind: "section", key: ref as never } : { kind: "service", id: ref } });
  }
  const card = "flex flex-col gap-3 rounded-2xl border border-black/5 bg-card p-4 shadow-sm md:p-5";

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div>
        <nav aria-label="Навигация" className="text-xs opacity-60">
          <Link href="/admin/leisure" className="hover:underline">
            Чем заняться
          </Link>{" "}
          › Объект
        </nav>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{draft.title.trim() || "Новый объект"}</h1>
          {place.published ? <Chip tone="ok">Опубликован</Chip> : <Chip tone="muted">Скрыт</Chip>}
          {state.onHome && <Chip tone="accent">На главной</Chip>}
          {place.origin === "legacy" && <Chip tone="muted">Прежний демо-объект</Chip>}
          {dirty && <Chip tone="warn">Не сохранено</Chip>}
        </div>
        {place.origin === "legacy" && <p className="mt-2 max-w-3xl text-sm opacity-60">Этот объект остался от прежней версии страницы и сохранён скрытым. Его можно доработать и опубликовать или удалить.</p>}
      </div>

      <section className={card} aria-labelledby={`${ids}-main`}>
        <h2 id={`${ids}-main`} className="text-lg font-semibold">
          Основное
        </h2>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Название
          <input
            id={`${ids}-title`}
            value={draft.title}
            maxLength={LEISURE_LIMITS.title}
            disabled={locked}
            onChange={(event) => set({ title: event.target.value })}
            onBlur={() => validation.touch("title")}
            aria-invalid={fieldInvalid("title")}
            aria-describedby={`${ids}-title-problem`}
            className={fieldClass}
          />
          <FieldProblem id={`${ids}-title-problem`} text={validation.checked("title") ? fieldProblems.title : undefined} inLabel />
        </label>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Что это
            <select value={draft.kind} disabled={locked} onChange={(event) => changeKind(event.target.value as LeisureKind)} className={fieldClass}>
              {(Object.keys(LEISURE_KIND_LABELS) as LeisureKind[]).map((kind) => (
                <option key={kind} value={kind}>
                  {LEISURE_KIND_LABELS[kind]}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal opacity-60">{hotel ? "Активность отеля: на карте не показывается, категория всегда «В отеле»." : "Внешнее место: может стоять на карте."}</span>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Основная категория
            <select value={draft.primaryCategory} disabled={locked || hotel} onChange={(event) => changePrimary(event.target.value as LeisureCategoryKey)} className={fieldClass}>
              {LEISURE_CATEGORIES.filter((c) => (hotel ? c.key === "hotel" : c.key !== "hotel")).map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal opacity-60">Она подписывает карточку.</span>
          </label>
        </div>
        {!hotel && (
          <fieldset className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <legend className="mb-1 font-medium">Показывать также в категориях</legend>
            {LEISURE_CATEGORIES.filter((c) => c.key !== "hotel" && c.key !== draft.primaryCategory).map((c) => (
              <label key={c.key} className="flex items-center gap-2">
                <input type="checkbox" checked={draft.extraCategories.includes(c.key)} disabled={locked} onChange={() => toggleExtra(c.key)} className="h-4 w-4 accent-[var(--accent)]" />
                {c.label}
              </label>
            ))}
          </fieldset>
        )}
      </section>

      <section className={card} aria-labelledby={`${ids}-photos`}>
        <h2 id={`${ids}-photos`} className="text-lg font-semibold">
          Фото
        </h2>
        <MediaListField
          id={`${ids}-photo-list`}
          label="Фото объекта"
          hint="Рекомендуемая пропорция — 4:3 или шире. Файл загружается сразу, но привязывается к объекту только после «Сохранить»."
          items={draft.photos}
          onChange={(update) => setDraft((current) => ({ ...current, photos: update(current.photos) }))}
          fallbackAlt={draft.title.trim() || "Объект"}
          max={LEISURE_PHOTOS_MAX}
          altMax={LEISURE_LIMITS.alt}
          onBusyChange={setPhotoBusy}
          texts={PHOTO_TEXTS}
          confirmRemove
        />
        <LeisureCreditsEditor
          photos={draft.photos}
          credits={draft.credits}
          disabled={locked}
          onChange={(mediaId, credit) => setDraft((current) => ({ ...current, credits: { ...current.credits, [mediaId]: credit } }))}
          validation={validation}
        />
      </section>

      <section className={card} aria-labelledby={`${ids}-texts`}>
        <h2 id={`${ids}-texts`} className="text-lg font-semibold">
          Тексты
        </h2>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Короткое описание (карточка и главная)
          <textarea
            id={`${ids}-summary`}
            rows={3}
            value={draft.summary}
            maxLength={LEISURE_LIMITS.summary}
            disabled={locked}
            onChange={(event) => set({ summary: event.target.value })}
            onBlur={() => validation.touch("summary")}
            aria-invalid={fieldInvalid("summary")}
            aria-describedby={`${ids}-summary-problem`}
            className={fieldClass}
          />
          <FieldProblem id={`${ids}-summary-problem`} text={validation.checked("summary") ? fieldProblems.summary : undefined} inLabel />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Полное описание (окно подробностей)
          <textarea
            id={`${ids}-description`}
            rows={8}
            value={draft.description}
            maxLength={LEISURE_LIMITS.description}
            disabled={locked}
            onChange={(event) => set({ description: event.target.value })}
            onBlur={() => validation.touch("description")}
            aria-invalid={fieldInvalid("description")}
            aria-describedby={`${ids}-description-problem`}
            className={fieldClass}
          />
          <FieldProblem id={`${ids}-description-problem`} text={validation.checked("description") ? fieldProblems.description : undefined} inLabel />
          <span className="text-xs font-normal opacity-60">Пустая строка между абзацами делит текст на абзацы.</span>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Дополнительная строка (необязательно)
          <input
            id={`${ids}-note`}
            value={draft.note}
            maxLength={LEISURE_LIMITS.note}
            disabled={locked}
            onChange={(event) => set({ note: event.target.value })}
            onBlur={() => validation.touch("note")}
            aria-invalid={fieldInvalid("note")}
            aria-describedby={`${ids}-note-problem`}
            className={fieldClass}
            placeholder="Например: Актуальное расписание уточняйте на ресепшене."
          />
          <FieldProblem id={`${ids}-note-problem`} text={validation.checked("note") ? fieldProblems.note : undefined} inLabel />
        </label>
      </section>

      <section className={card} aria-labelledby={`${ids}-facts`}>
        <h2 id={`${ids}-facts`} className="text-lg font-semibold">
          Факты
        </h2>
        <LeisureFactsEditor id={`${ids}-fact`} facts={draft.facts} disabled={locked} onChange={(facts) => set({ facts })} validation={validation} />
      </section>

      {!hotel && (
        <section className={card} aria-labelledby={`${ids}-place`}>
          <h2 id={`${ids}-place`} className="text-lg font-semibold">
            Место на карте
          </h2>
          <LeisurePointPicker apiKey={state.apiKey} point={draft.coordinates} title={draft.title} hotelPoint={state.hotelPoint} disabled={locked} onChange={(coordinates) => set({ coordinates, cta: coordinates === null && draft.cta === "route" ? "none" : draft.cta })} />
        </section>
      )}

      <section className={card} aria-labelledby={`${ids}-actions`}>
        <h2 id={`${ids}-actions`} className="text-lg font-semibold">
          Действия
        </h2>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Что делает карточка
          <select value={linkValue} disabled={locked} onChange={(event) => changeLink(event.target.value)} className={fieldClass}>
            <option value="">Открывает окно подробностей</option>
            <optgroup label="Ведёт на страницу сайта">
              {options.sections.map((section) => (
                <option key={section.key} value={`section:${section.key}`}>
                  {section.label}
                  {section.available ? "" : " (страницы пока нет)"}
                </option>
              ))}
              {options.services.map((service) => (
                <option key={service.id} value={`service:${service.id}`}>
                  Услуга: {service.title}
                </option>
              ))}
            </optgroup>
          </select>
          <span className="text-xs font-normal opacity-60">Страница приоритетнее окна. Если она станет недоступной, карточка откроет окно подробностей.</span>
        </label>
        <fieldset className="flex flex-col gap-1.5 text-sm">
          <legend className="mb-1 font-medium">Кнопка в окне подробностей</legend>
          {LEISURE_CTA.map((cta) => {
            const unavailable = cta.kind === "route" && (hotel || !draft.coordinates);
            return (
              <label key={cta.kind} className={`flex items-start gap-2 ${unavailable ? "opacity-50" : ""}`}>
                <input type="radio" name={`${ids}-cta`} checked={draft.cta === cta.kind} disabled={locked || unavailable} onChange={() => set({ cta: cta.kind })} className="mt-1 accent-[var(--accent)]" />
                <span>
                  {cta.label}
                  {cta.hint && <span className="block text-xs opacity-60">{unavailable ? (hotel ? "У активности отеля этой кнопки нет." : "Сначала поставьте точку на карте.") : cta.hint}</span>}
                </span>
              </label>
            );
          })}
        </fieldset>
      </section>

      <section className={card} aria-labelledby={`${ids}-show`}>
        <h2 id={`${ids}-show`} className="text-lg font-semibold">
          Показ гостям
        </h2>
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" role="switch" checked={draft.published} disabled={locked} onChange={(event) => set({ published: event.target.checked })} className="mt-0.5 h-5 w-5 accent-[var(--accent)]" />
          <span>
            <span className="block font-medium">Опубликовать на странице «Чем заняться»</span>
            <span className="block text-sm opacity-60">Выключено — объект скрыт от гостей, но сохраняется (и остаётся в выборе главной с предупреждением).</span>
          </span>
        </label>
        {missing.length > 0 ? (
          <p role="status" className={`rounded-xl border px-4 py-3 text-sm ${draft.published ? "border-amber-300 bg-amber-50 font-medium text-amber-950" : "border-black/10 opacity-80"}`}>
            Для публикации не хватает: {missing.join(", ")}.
            {draft.published && " Пока это не заполнено, сохранить объект как опубликованный нельзя."}
          </p>
        ) : (
          <p role="status" className="text-sm opacity-70">
            Всё обязательное заполнено — объект можно публиковать.
          </p>
        )}
        {/* Ошибки значений видны у самих полей (красная рамка); список — для скринридера */}
        {invalid.length > 0 && (
          <ul role="alert" className="sr-only">
            {invalid.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-1 border-t border-black/10 bg-background/95 px-6 py-3 backdrop-blur md:-mx-12 md:px-12">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={locked || !dirty || (!hasFieldProblems && (blocked || invalid.length > 0 || creditErrors.length > 0))} className={primaryButton}>
            {busy ? "Сохраняем…" : "Сохранить изменения"}
          </button>
          <button type="button" onClick={showCurrent} disabled={locked || (!dirty && !outdated)} className={secondaryButton}>
            Отменить
          </button>
          {outdated && (
            <button type="button" onClick={showCurrent} disabled={locked} className={secondaryButton}>
              Показать актуальные
            </button>
          )}
          <button
            ref={deleteButton}
            type="button"
            disabled={locked}
            onClick={() => setDeleting(true)}
            className="ml-auto inline-flex min-h-10 items-center rounded-lg border border-black/10 px-4 text-sm text-red-700 transition hover:bg-red-50 disabled:opacity-50"
          >
            Удалить объект
          </button>
          {photoBusy && <span className="text-sm opacity-70">Фото загружается…</span>}
          {!dirty && !outdated && <span className="text-sm opacity-60">Изменений нет.</span>}
        </div>
        {outdated && <p className="text-xs text-amber-900">На сервере объект уже изменили (другая вкладка). Ваши правки остались на экране; сохранить их поверх нельзя — нажмите «Показать актуальные».</p>}
        <NoticeLine notice={notice} />
      </div>

      {deleting && (
        <LeisureDeleteDialog
          place={{ id: place.id, title: draft.title.trim() || place.title || "Без названия", revision: baseRevision, onHome: state.onHome, published: place.published }}
          afterDelete="/admin/leisure"
          onClose={() => {
            setDeleting(false);
            requestAnimationFrame(() => deleteButton.current?.focus());
          }}
        />
      )}
    </div>
  );
}
