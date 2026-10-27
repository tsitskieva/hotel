"use client";

import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import Link from "next/link";
import { useCallback, useEffect, useRef } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { serviceErrorText } from "@/components/admin/services/serviceAdmin";
import { CheckLabel, DragHandle, HandleSpacer, useDragReorder } from "@/components/admin/services/reorder";
import {
  CounterChip,
  EditLink,
  EmptyNote,
  MoveButtons,
  NoticeLine,
  RowIndex,
  SectionHeader,
  smallButton,
  UNSAVED_TEXT,
  useDiscreteAction,
  usePanel,
  useServerDraft,
  useUnsavedGuard,
} from "@/components/admin/services/ui";
import { EXPANDED_INTRO_DEFAULT, EXPANDED_LIMITS, type ExpandedIntro } from "@/lib/serviceExpanded";
import { moveBy } from "@/lib/reorderList";
import { SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";
import type { ServiceOverview } from "@/lib/servicesAdminView";
import { missingText } from "@/lib/servicesListView";

const INTRO_LOSS = "Заголовок секции изменён, но не сохранён, а после этого действия его настройки пропадут с экрана. Продолжить без сохранения? «Отмена» — вернуться и сохранить.";

/**
 * «Особые возможности» на экране «Страница „Услуги“»: ВСЕ настроенные расширенные услуги, включая скрытые и
 * неготовые, — их может быть больше трёх. На странице не больше трёх (лимит держит запись, гонка двух
 * включений защищена — lib/db/services.ts, updateService); «На странице: N из 3» — сколько гость видит из
 * максимума. «Показывать на сайте» — чекбокс, сохраняется сразу; неготовую услугу включить нельзя, причина
 * рядом, дополняется в редакторе (C8). Порядок промо — только у показанных, ↑/↓ и перетаскивание сохраняют
 * сразу. «Скрыть весь блок» — одна транзакция, представление и содержимое не меняются. Услуги здесь не
 * создаются и не назначаются: это «Все услуги» и редактор.
 */
export function ExpandedServicesSection({
  services,
  shownIds,
  publishedCount,
  intro,
}: {
  services: ServiceOverview[];
  /** Отмечены к показу расширенными — по порядку промо */
  shownIds: string[];
  /** Сколько промо гость видит сейчас (ответ публичного читателя) */
  publishedCount: number;
  intro: ExpandedIntro;
}) {
  const { busy, notice, run } = useDiscreteAction();
  const introDirty = useRef(false);
  const setIntroDirty = useCallback((dirty: boolean) => {
    introDirty.current = dirty;
  }, []);
  const max = SERVICE_PUBLIC_LIMITS.expandedMax;
  const byId = new Map(services.map((service) => [service.id, service]));
  const shown = shownIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const rest = services.filter((service) => service.representation === "expanded" && !shownIds.includes(service.id)).sort((a, b) => a.title.localeCompare(b.title, "ru"));
  const limitReached = shownIds.length >= max;

  /** Действие, после которого заголовок секции пропадёт с экрана (опубликованных станет меньше двух), а текст в нём не сохранён */
  const confirmIntroLoss = (publishedAfter: number) => !(introDirty.current && publishedAfter < 2) || window.confirm(INTRO_LOSS);

  function reorder(next: string[]) {
    void run({
      send: () => sendJson("/api/admin/services/expanded-order", "PUT", { ids: next }),
      ok: "Порядок сохранён.",
      error: serviceErrorText,
    });
  }

  function move(index: number, delta: -1 | 1) {
    const next = moveBy(shownIds, index, delta);
    if (next) reorder(next);
  }

  const drag = useDragReorder({ listId: "expanded", ids: shownIds, disabled: busy, onReorder: reorder });

  function setVisible(service: ServiceOverview, visible: boolean) {
    if (!visible && !confirmIntroLoss(publishedCount - (service.onSite ? 1 : 0))) return;
    void run({
      send: () => sendJson(`/api/admin/services/${service.id}`, "PATCH", { public: { visible } }),
      ok: visible ? `«${service.promoTitle}» показывается на странице — в конце блока.` : `«${service.promoTitle}» скрыта. Страница и тексты сохранены.`,
      error: serviceErrorText,
    });
  }

  function hideAll() {
    if (!confirmIntroLoss(0)) return;
    void run({
      send: () => sendJson("/api/admin/services/expanded-hide-all", "POST"),
      ok: "Блок скрыт. Услуги остались расширенными, содержимое сохранено.",
      error: serviceErrorText,
    });
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="expanded-services-heading">
      <SectionHeader
        id="expanded-services-heading"
        title="Особые возможности"
        counter={
          <CounterChip>
            На странице: {publishedCount} из {max}
          </CounterChip>
        }
      >
        Карточки расширенных услуг со своей страницей — на сайте первыми после верхнего блока. Настроить можно больше, чем показать: на странице не больше {max}.
      </SectionHeader>

      {shown.length === 0 && rest.length === 0 ? (
        <EmptyNote>
          Расширенных услуг нет. Назначьте услуге представление «Расширенная» в её редакторе — найти услугу можно в{" "}
          <Link href="/admin/services" className="underline underline-offset-2 hover:no-underline">
            «Все услуги»
          </Link>
          .
        </EmptyNote>
      ) : (
        <ul className="rounded-xl border border-black/10 divide-y divide-black/5" aria-label="Особые возможности">
          {shown.map((service, index) => (
            <ExpandedRow
              key={service.id}
              service={service}
              index={index}
              count={shown.length}
              busy={busy}
              limitReached={limitReached}
              drag={drag}
              onMove={(delta) => move(index, delta)}
              onToggle={(visible) => setVisible(service, visible)}
            />
          ))}
          {rest.map((service) => (
            <ExpandedRow key={service.id} service={service} index={null} count={0} busy={busy} limitReached={limitReached} drag={drag} onMove={() => {}} onToggle={(visible) => setVisible(service, visible)} />
          ))}
        </ul>
      )}

      {shownIds.length !== publishedCount && (
        <p role="status" className="text-sm text-amber-900">
          К показу отмечено {shownIds.length}, гость видит {publishedCount}: у части услуг не хватает обязательного. Лимит {max} считается по отмеченным.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || shownIds.length === 0} onClick={hideAll} className={secondaryButton}>
          Скрыть весь блок
        </button>
        {shownIds.length === 0 && <span className="text-xs opacity-60">Сейчас блока на сайте нет.</span>}
      </div>
      <NoticeLine notice={notice} />

      {/* Общий заголовок есть, только когда его видит гость: при 2–3 опубликованных. При 0–1 редактора нет совсем */}
      {publishedCount >= 2 && <IntroEditor intro={intro} onDirty={setIntroDirty} />}
    </section>
  );
}

function ExpandedRow({
  service,
  index,
  count,
  busy,
  limitReached,
  drag,
  onMove,
  onToggle,
}: {
  service: ServiceOverview;
  /** Место в промо; null — не отмечена к показу, места нет */
  index: number | null;
  count: number;
  busy: boolean;
  limitReached: boolean;
  drag: ReturnType<typeof useDragReorder>;
  onMove: (delta: -1 | 1) => void;
  onToggle: (visible: boolean) => void;
}) {
  const checked = service.visible;
  const notReady = service.problems.length > 0;
  // Неготовую включить нельзя, четвёртую — тоже; снять можно всегда
  const blocked = !checked && notReady;
  const limited = !checked && !blocked && limitReached;
  const reason = notReady ? missingText(service.problems) : checked && !service.onSite ? (service.notShownReason ? service.notShownReason[0]!.toLocaleUpperCase("ru-RU") + service.notShownReason.slice(1) : null) : null;
  const boxId = `expanded-show-${service.id}`;
  return (
    <li {...(index !== null ? drag.rowProps(service.id) : {})} className={`flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 sm:flex-nowrap ${index === null ? "bg-black/[0.02]" : drag.rowClass(service.id)}`}>
      {index !== null ? <DragHandle label={service.promoTitle} props={drag.handleProps(service.id)} /> : <HandleSpacer />}
      <RowIndex n={index === null ? null : index + 1} />
      <div className="min-w-0 flex-1 basis-40">
        <span className="block font-medium break-words">{service.promoTitle}</span>
        {service.promoTitle !== service.name && <span className="block text-xs opacity-60 break-words">{service.name}</span>}
        {reason && <span className="block text-xs text-amber-900">{reason}</span>}
        {limited && <span className="block text-xs opacity-60">Уже {SERVICE_PUBLIC_LIMITS.expandedMax} на странице — сначала выключите одну.</span>}
      </div>
      <label htmlFor={boxId} className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-2 ${blocked || limited ? "opacity-60" : "cursor-pointer hover:bg-accent-soft/50"}`}>
        <input id={boxId} type="checkbox" checked={checked} disabled={busy || blocked || limited} onChange={(event) => onToggle(event.target.checked)} className="h-5 w-5 accent-[var(--accent)]" />
        <CheckLabel>Показывать на сайте</CheckLabel>
      </label>
      {index !== null && count > 1 ? <MoveButtons title={service.promoTitle} index={index} count={count} busy={busy} onMove={onMove} /> : null}
      <EditLink id={service.id} title={service.promoTitle} label={blocked ? "Дополнить" : "Редактировать"} />
    </li>
  );
}

/**
 * Общий заголовок блока: надзаголовок и заголовок, одни на все услуги. Локальный редактор с «Сохранить» и
 * «Отмена»; виден только при 2–3 опубликованных. Сохранённые тексты не удаляются и не сбрасываются, даже
 * когда редактор не показан.
 */
function IntroEditor({ intro, onDirty }: { intro: ExpandedIntro; onDirty: (dirty: boolean) => void }) {
  const { busy, notice, run } = useDiscreteAction();
  const panel = usePanel();
  const draft = useServerDraft({ label: intro.label ?? "", heading: intro.heading });
  const { label, heading } = draft.draft;
  const headingMissing = heading.trim() === "";
  const headingValidation = useFieldValidation();
  const changed = label.trim() !== (intro.label ?? "") || heading.trim() !== intro.heading;

  useUnsavedGuard(panel.open && changed);
  const unsaved = panel.open && changed;
  useEffect(() => {
    onDirty(unsaved);
    return () => onDirty(false);
  }, [unsaved, onDirty]);

  function close() {
    if (changed && !window.confirm(UNSAVED_TEXT)) return;
    draft.reset();
    panel.hide();
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-black/10 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="text-sm font-medium">Заголовок секции</p>
          <p className="text-sm opacity-70 break-words">
            {intro.label ? `${intro.label} · ` : ""}
            {intro.heading}
          </p>
        </div>
        {!panel.open && (
          <button
            id={panel.triggerId}
            type="button"
            onClick={() => {
              draft.reset();
              panel.show();
            }}
            className={smallButton}
          >
            Настроить<span className="sr-only"> заголовок секции</span>
          </button>
        )}
      </div>
      <p className="text-xs opacity-60">Показывается над карточками, пока на странице две или три расширенные услуги.</p>
      {panel.open && (
        <form
          className="flex flex-col gap-3 border-t border-black/5 pt-3"
          onKeyDown={(event) => {
            if (event.key === "Escape") close();
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (!changed) return;
            if (!headingValidation.submit({ heading: headingMissing ? "Укажите заголовок" : undefined }, ["heading"], () => "expanded-intro-heading")) return;
            void run({
              send: () => sendJson("/api/admin/services/expanded-intro", "PUT", { label: label.trim() === "" ? null : label, heading }),
              ok: "Заголовок сохранён.",
              error: serviceErrorText,
              after: panel.hide,
            });
          }}
          noValidate
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="expanded-intro-label" className="text-sm font-medium">
                Надзаголовок
              </label>
              <input
                id="expanded-intro-label"
                autoFocus
                value={label}
                maxLength={EXPANDED_LIMITS.introLabel}
                onChange={(event) => draft.setDraft({ label: event.target.value, heading })}
                aria-describedby="expanded-intro-label-hint"
                className={fieldClass}
              />
              <p id="expanded-intro-label-hint" className="text-xs opacity-60">
                Необязательно. Предложенный: «{EXPANDED_INTRO_DEFAULT.label}».
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="expanded-intro-heading" className="text-sm font-medium">
                Заголовок
              </label>
              <input
                id="expanded-intro-heading"
                value={heading}
                maxLength={EXPANDED_LIMITS.introHeading}
                onChange={(event) => draft.setDraft({ label, heading: event.target.value })}
                onBlur={() => headingValidation.touch("heading")}
                aria-invalid={headingValidation.invalid("heading", headingMissing)}
                aria-describedby="expanded-intro-heading-hint"
                className={fieldClass}
              />
              <p id="expanded-intro-heading-hint" className="text-xs opacity-60">
                {`Предложенный: «${EXPANDED_INTRO_DEFAULT.heading}».`}
                <FieldProblem id="expanded-intro-heading-problem" text={headingValidation.checked("heading") && headingMissing ? "Укажите заголовок" : undefined} />
              </p>
            </div>
          </div>
          {draft.changedRemotely && <p className="text-xs text-amber-900">Заголовок на сервере уже изменился — ваш текст остался в полях.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !changed} className={primaryButton}>
              {busy ? "Сохраняем…" : "Сохранить"}
            </button>
            <button type="button" disabled={busy} onClick={close} className={secondaryButton}>
              Отмена
            </button>
          </div>
        </form>
      )}
      <NoticeLine notice={notice} />
    </div>
  );
}
