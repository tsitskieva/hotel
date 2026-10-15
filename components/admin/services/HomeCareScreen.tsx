"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { MediaListField, type MediaListTexts } from "@/components/admin/media/MediaListField";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { HomeCarePicker } from "@/components/admin/services/HomeCarePicker";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { Chip, CounterChip, EditLink, MoveButtons, NoticeLine, useDiscreteAction, useServerDraft, useUnsavedGuard } from "@/components/admin/services/ui";
import {
  HOME_CARE_LIMITS,
  homeCareHiddenReasons,
  homeCareWarning,
  type HomeCareAdminState,
  type HomeCareCandidate,
  type HomeCareDraftItem,
  type HomeCareRequest,
} from "@/lib/homeCareFields";
import { moveBy } from "@/lib/reorderList";
import { normalizeAlt, type PhotoForm } from "@/lib/serviceMedia";

/**
 * «Услуги → На главной»: настройка блока «Сервис и забота». Один общий черновик — показ, тексты, фото,
 * состав, порядок и свой текст пунктов — и одно сохранение (`PUT /api/admin/services/home-care`, версия
 * строки сверяется на сервере): ни порядок, ни состав, ни текст не уходят по отдельности, поэтому
 * «пока набирал, порядок записался сам» не бывает. Закрыть вкладку или уйти по ссылке с несохранённым —
 * предупреждение. Ответ с ошибкой черновик не стирает.
 *
 * Выбранные услуги хранятся и тогда, когда гость их не видит (скрыта, перестала проходить правило своего
 * представления): они остаются на своём месте с причиной, считаются в «Выбрано», но не в «Доступно для
 * показа», и возвращаются на сайт вместе с видимостью. Добавить в окне выбора можно только видимую.
 * Заголовок пункта — публичный заголовок услуги (своего для главной нет); описание — свой текст пункта,
 * иначе короткий публичный текст представления, иначе пункт без описания.
 */

const PHOTO_TEXTS: MediaListTexts = {
  limit: () => "в блоке одно фото.",
  altScope: "Описание относится только к фото этого блока на главной.",
  removeLabel: () => "Убрать фото блока",
  primaryNote: "Одно общее фото блока: оно не зависит от фото и порядка услуг.",
};

interface Draft {
  enabled: boolean;
  eyebrow: string;
  heading: string;
  intro: string;
  photos: PhotoForm[];
  items: HomeCareDraftItem[];
}

function draftOf(state: HomeCareAdminState): Draft {
  return {
    enabled: state.enabled,
    eyebrow: state.eyebrow,
    heading: state.heading,
    intro: state.intro,
    photos: state.photo ? [{ mediaId: state.photo.mediaId, path: state.photo.path, alt: state.photo.alt }] : [],
    items: state.items,
  };
}

const FIELD_NAMES: Record<string, string> = { eyebrow: "Надзаголовок", heading: "Заголовок", intro: "Вводный текст", teaser: "Текст на главной", alt: "Описание фото" };

function errorText(data: Record<string, unknown>, candidates: Map<string, HomeCareCandidate>): string {
  const name = typeof data.id === "string" ? `«${candidates.get(data.id)?.title ?? data.id}»` : "";
  switch (data.error) {
    case "stale":
      return "Блок изменили в другой вкладке. Ничего не сохранено. Нажмите «Показать актуальные» — несохранённые правки на этом экране при этом пропадут.";
    case "too_many":
      return `На главной может быть не больше ${HOME_CARE_LIMITS.itemsMax} услуг. Сейчас выбрано: ${String(data.count)}.`;
    case "duplicate":
      return `Услуга ${name} выбрана дважды.`;
    case "not_found":
      return `Услуги ${name} больше нет — обновите страницу.`;
    case "unavailable": {
      const reason = typeof data.id === "string" ? candidates.get(data.id)?.reason : null;
      return `Услугу ${name} сейчас не видно гостям — добавить её на главную нельзя.${reason ? ` Причина: ${reason.toLocaleLowerCase("ru-RU")}.` : ""}`;
    }
    case "media_missing":
    case "media_trashed":
      return "Это фото больше нельзя использовать. Загрузите его заново.";
    case "text_too_long": {
      const field = FIELD_NAMES[String(data.field)] ?? "Текст";
      return `${field}${name ? ` (${name})` : ""}: слишком длинный текст.`;
    }
    case "invalid_input":
      return "Проверьте заполнение полей.";
    default:
      return "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.";
  }
}

export function HomeCareScreen({ state }: { state: HomeCareAdminState }) {
  const { busy, notice, run } = useDiscreteAction();
  const byId = new Map(state.candidates.map((candidate) => [candidate.id, candidate]));
  const serverDraft = draftOf(state);
  const form = useServerDraft<Draft>(serverDraft);
  const { draft, setDraft, dirty } = form;
  useUnsavedGuard(dirty);

  // Версия, на которую опирается черновик: после «Показать актуальные» и успешного сохранения — новая,
  // иначе та, с которой он начат (чужая запись в другой вкладке → 409, а не молчаливая перезапись)
  const [baseVersion, setBaseVersion] = useState(state.version);
  if (!dirty && baseVersion !== state.version) setBaseVersion(state.version);
  const outdated = baseVersion !== state.version;

  const [photoBusy, setPhotoBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const ids = useId();

  const max = HOME_CARE_LIMITS.itemsMax;
  const items = draft.items;
  const full = items.length >= max;
  const availableCount = items.filter((item) => byId.get(item.serviceId)?.available).length;
  const draftReasons = homeCareHiddenReasons({ enabled: draft.enabled, heading: draft.heading, hasPhoto: draft.photos.length > 0, availableCount });
  const locked = busy || photoBusy;
  const warning = homeCareWarning(draftReasons, dirty, state.hiddenReasons.length === 0);

  const patchItems = (next: HomeCareDraftItem[]) => setDraft((current) => ({ ...current, items: next }));
  const reorder = (order: string[]) => {
    const byService = new Map(items.map((item) => [item.serviceId, item]));
    patchItems(order.flatMap((id) => byService.get(id) ?? []));
  };
  const serviceIds = items.map((item) => item.serviceId);
  const drag = useDragReorder({ listId: "home-care", ids: serviceIds, disabled: locked, onReorder: reorder });

  function move(index: number, delta: -1 | 1) {
    const next = moveBy(serviceIds, index, delta);
    if (next) reorder(next);
  }

  function closePicker() {
    setPickerOpen(false);
    // Фокус возвращается на кнопку, когда окно уже ушло из top layer
    requestAnimationFrame(() => addButton.current?.focus());
  }

  function save() {
    const photo = draft.photos[0];
    const body: HomeCareRequest = {
      expectedVersion: baseVersion,
      enabled: draft.enabled,
      eyebrow: draft.eyebrow,
      heading: draft.heading,
      intro: draft.intro,
      photo: photo ? { mediaId: photo.mediaId, alt: normalizeAlt(photo.alt) } : null,
      items: draft.items.map((item) => ({ serviceId: item.serviceId, teaser: item.teaser })),
    };
    void run({
      send: async () => {
        const res = await sendJson("/api/admin/services/home-care", "PUT", body);
        if (res && res.status === 200 && typeof res.data.version === "string") setBaseVersion(res.data.version);
        return res;
      },
      ok: "Сохранено.",
      error: (data) => errorText(data, byId),
    });
  }

  function showCurrent() {
    form.reset();
    setBaseVersion(state.version);
  }

  const siteLine =
    state.hiddenReasons.length === 0 ? "Сейчас блок показан гостям на главной." : `Сейчас блока на главной нет: ${state.hiddenReasons.join("; ")}.`;

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div>
        <nav aria-label="Навигация" className="text-xs opacity-60">
          <Link href="/admin/services" className="hover:underline">
            Услуги
          </Link>{" "}
          › На главной
        </nav>
        <h1 className="mt-1 text-2xl font-semibold">Сервис и забота на главной</h1>
        <p className="mt-1 max-w-3xl text-sm opacity-60">Настройте, какие услуги и какие тексты будут в этом блоке на главной странице сайта. Всё сохраняется одной кнопкой внизу.</p>
      </div>

      <section className="flex flex-col gap-2 rounded-2xl border border-black/5 bg-card p-4 shadow-sm md:p-5" aria-labelledby={`${ids}-show`}>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            role="switch"
            checked={draft.enabled}
            disabled={busy}
            onChange={(event) => setDraft((current) => ({ ...current, enabled: event.target.checked }))}
            className="mt-0.5 h-5 w-5 accent-[var(--accent)]"
          />
          <span>
            <span id={`${ids}-show`} className="block font-medium">
              Показывать блок на главной
            </span>
            <span className="block text-sm opacity-60">Если выключить, блок не будет показан на сайте. Настройки ниже сохранятся.</span>
          </span>
        </label>
        <p role="status" className={`text-sm ${state.hiddenReasons.length === 0 ? "opacity-70" : "text-amber-900"}`}>
          {siteLine}
        </p>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-black/5 bg-card p-4 shadow-sm md:p-5" aria-labelledby={`${ids}-content`}>
        <h2 id={`${ids}-content`} className="text-lg font-semibold">
          Содержание блока
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-3">
            <TextField id={`${ids}-eyebrow`} label="Надзаголовок" value={draft.eyebrow} max={HOME_CARE_LIMITS.eyebrow} disabled={busy} onChange={(eyebrow) => setDraft((c) => ({ ...c, eyebrow }))} hint="Необязательно." />
            <TextField id={`${ids}-heading`} label="Заголовок" value={draft.heading} max={HOME_CARE_LIMITS.heading} disabled={busy} onChange={(heading) => setDraft((c) => ({ ...c, heading }))} hint="Нужен, чтобы блок был показан." />
            <div className="flex flex-col gap-1">
              <label htmlFor={`${ids}-intro`} className="text-sm font-medium">
                Вводный текст
              </label>
              <textarea
                id={`${ids}-intro`}
                rows={4}
                maxLength={HOME_CARE_LIMITS.intro}
                value={draft.intro}
                disabled={busy}
                onChange={(event) => setDraft((c) => ({ ...c, intro: event.target.value }))}
                className={fieldClass}
              />
              <p className="text-xs opacity-60">Необязательно.</p>
            </div>
          </div>
          <MediaListField
            id={`${ids}-photo`}
            label="Основное фото блока"
            hint="Нужно, чтобы блок был показан. Рекомендуемая пропорция — 4:3."
            items={draft.photos}
            onChange={(update) => setDraft((current) => ({ ...current, photos: update(current.photos) }))}
            fallbackAlt={draft.heading.trim() || "Сервис и забота"}
            max={1}
            altMax={HOME_CARE_LIMITS.alt}
            onBusyChange={setPhotoBusy}
            texts={PHOTO_TEXTS}
            ordered={false}
            cover={false}
          />
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-black/5 bg-card p-4 shadow-sm md:p-5" aria-labelledby={`${ids}-items`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={`${ids}-items`} className="text-lg font-semibold">
            Услуги на главной
          </h2>
          <CounterChip>
            Выбрано {items.length} из {max}
          </CounterChip>
          <CounterChip>Доступно для показа {availableCount}</CounterChip>
          {dirty && <Chip tone="warn">Не сохранено</Chip>}
        </div>
        {warning ? (
          <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">
            {warning}
          </p>
        ) : (
          dirty && (
            <p role="status" className="text-sm opacity-70">
              После сохранения блок будет показан гостям. Это результат несохранённых изменений; сейчас на сайте {state.hiddenReasons.length === 0 ? "блок показан" : "блока нет"}.
            </p>
          )
        )}
        <p className="max-w-3xl text-sm opacity-60">
          Выберите от {HOME_CARE_LIMITS.availableMin} до {max} существующих услуг. Блок показывается, когда гостю доступно не меньше {HOME_CARE_LIMITS.availableMin}. Заголовок берётся из настроек услуги, отдельного
          заголовка для главной нет.
        </p>

        {items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-black/15 px-4 py-4 text-center text-sm opacity-70">Услуг на главной нет. Добавьте от {HOME_CARE_LIMITS.availableMin} до {max}.</p>
        ) : (
          <ul className="divide-y divide-black/5 rounded-xl border border-black/10" aria-label="Услуги на главной">
            {items.map((item, index) => {
              const candidate = byId.get(item.serviceId);
              const title = candidate?.title ?? item.serviceId;
              const available = candidate?.available ?? false;
              const inputId = `${ids}-teaser-${item.serviceId}`;
              return (
                <li key={item.serviceId} {...drag.rowProps(item.serviceId)} className={`flex flex-col gap-2 px-2 py-2.5 ${drag.rowClass(item.serviceId)}`}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 sm:flex-nowrap">
                    <DragHandle label={title} props={drag.handleProps(item.serviceId)} />
                    <span className="w-5 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
                    <div className="min-w-0 flex-1 basis-40">
                      <span className="block break-words font-medium">{title}</span>
                      {candidate && candidate.name !== title && <span className="block break-words text-xs opacity-60">{candidate.name}</span>}
                    </div>
                    {available ? <Chip tone="ok">Доступна для блока</Chip> : <Chip tone="warn">Недоступна для блока</Chip>}
                    <MoveButtons title={title} index={index} count={items.length} busy={locked} onMove={(delta) => move(index, delta)} />
                    <EditLink id={item.serviceId} title={title} label="Услуга" />
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => patchItems(items.filter((other) => other.serviceId !== item.serviceId))}
                      className="inline-flex min-h-8 items-center justify-center rounded-lg border border-black/10 px-3 text-sm text-red-700 transition hover:bg-red-50 disabled:opacity-50"
                    >
                      Убрать с главной
                      <span className="sr-only"> «{title}»</span>
                    </button>
                  </div>
                  {!available && (
                    <p className="pl-9 text-xs text-amber-900 sm:pl-[4.25rem]">
                      {candidate?.reason ?? "Услуга недоступна"}. Размещение сохранено на своём месте и вернётся на сайт, когда услуга снова будет видна гостям.
                    </p>
                  )}
                  <div className="flex flex-col gap-1 pl-9 sm:pl-[4.25rem]">
                    <label htmlFor={inputId} className="text-xs font-medium opacity-70">
                      Текст на главной
                    </label>
                    <textarea
                      id={inputId}
                      rows={2}
                      maxLength={HOME_CARE_LIMITS.teaser}
                      value={item.teaser}
                      disabled={busy}
                      placeholder={candidate?.publicTeaser ? `Пусто — на сайте: «${candidate.publicTeaser}»` : "Пусто — пункт без описания"}
                      onChange={(event) => patchItems(items.map((other) => (other.serviceId === item.serviceId ? { ...other, teaser: event.target.value } : other)))}
                      className={fieldClass}
                    />
                    {!item.teaser.trim() && candidate?.fallbackTooLong && (
                      <p className="text-xs text-amber-900">
                        Публичный текст услуги длиннее {HOME_CARE_LIMITS.fallbackMax} символов и на главной не подставляется — задайте здесь короткий текст (до {HOME_CARE_LIMITS.teaser}).
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button ref={addButton} type="button" disabled={locked || full} onClick={() => setPickerOpen(true)} className={secondaryButton}>
            + Добавить услугу
          </button>
          {full && <span className="text-sm text-amber-900">Выбрано максимум — {max}. Чтобы добавить другую, сначала уберите одну.</span>}
        </div>
        <p className="text-xs opacity-60">
          Ссылка «Все услуги отеля →» под списком ведёт на страницу «Услуги» и не настраивается. «Убрать с главной» убирает только размещение — сама услуга остаётся.
        </p>
      </section>

      <div className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-1 border-t border-black/10 bg-background/95 px-6 py-3 backdrop-blur md:-mx-12 md:px-12">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={locked || !dirty} className={primaryButton}>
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
          {photoBusy && <span className="text-sm opacity-70">Фото загружается…</span>}
          {!dirty && !outdated && <span className="text-sm opacity-60">Изменений нет.</span>}
        </div>
        {outdated && <p className="text-xs text-amber-900">На сервере блок уже изменили (другая вкладка). Ваши правки остались на экране; сохранить их поверх нельзя — нажмите «Показать актуальные».</p>}
        <NoticeLine notice={notice} />
      </div>

      {pickerOpen && (
        <HomeCarePicker
          candidates={state.candidates}
          selectedIds={serviceIds}
          full={full}
          onAdd={(id) => patchItems([...items, { serviceId: id, teaser: "" }].slice(0, max))}
          onClose={closePicker}
        />
      )}
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  max,
  disabled,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  max: number;
  disabled: boolean;
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} type="text" value={value} maxLength={max} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={fieldClass} />
      {hint && <p className="text-xs opacity-60">{hint}</p>}
    </div>
  );
}
