"use client";

import Link from "next/link";
import { primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { keyCompositionErrorText } from "@/components/admin/services/serviceAdmin";
import { CheckLabel, DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import {
  Chip,
  CounterChip,
  EditLink,
  EmptyNote,
  MoveButtons,
  NoticeLine,
  SectionHeader,
  useDiscreteAction,
  useServerDraft,
  useUnsavedGuard,
} from "@/components/admin/services/ui";
import { moveBy } from "@/lib/reorderList";
import { SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";
import type { ServiceOverview } from "@/lib/servicesAdminView";
import { missingText } from "@/lib/servicesListView";

export const KEY_ONE_HINT = "Выберите ещё одну услугу или выключите все: на сайте блок бывает из 0 или 2–4 услуг.";
const KEY_MAX_HINT = `На сайте не больше ${SERVICE_PUBLIC_LIMITS.keyMax} ключевых услуг. Чтобы выбрать другую, сначала выключите одну.`;

const sorted = (ids: string[]) => [...ids].sort();

/**
 * «Ключевые услуги» на экране «Страница „Услуги“». Список — ВСЕ услуги с представлением «Ключевая»: сколько их
 * настроено, не ограничено (1, 5 и больше допустимы), скрытые и неготовые остаются в списке. Ограничение
 * 0 или 2–4 относится только к опубликованному составу.
 *
 * Чекбоксы «Показывать на сайте» меняют локальный выбор; под списком появляются «Применить» и «Отмена».
 * Применение — одна операция `setKeyBlock` (транзакция, сверка с `expectedShown`): либо весь выбор, либо
 * ничего; представление не показанных не меняется. Неготовую услугу выбрать нельзя (причина рядом), пятую —
 * тоже. Порядок (↑/↓, перетаскивание) сохраняется сразу, но пока выбор не применён или не отменён,
 * заблокирован — иначе порядок и состав записались бы вместе неочевидным образом. «Скрыть весь блок» всегда
 * на месте, вторичная, и сразу выключает опубликованный состав.
 */
export function KeyServicesSection({
  services,
  order,
  shownIds,
  onSiteCount,
}: {
  services: ServiceOverview[];
  /** Все ключевые по порядку */
  order: string[];
  /** Показаны ключевыми — по порядку блока (подсписок `order`) */
  shownIds: string[];
  /** Сколько ключевых гость видит сейчас */
  onSiteCount: number;
}) {
  const { busy, notice, run } = useDiscreteAction();
  const byId = new Map(services.map((service) => [service.id, service]));
  const entities = order.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const titleOf = (id: string) => byId.get(id)?.title ?? id;

  // Локальный выбор; сервер прислал другой состав — выбор не стирается (useServerDraft), а владелец увидит это
  const selection = useServerDraft<string[]>(sorted(shownIds));
  const selected = new Set(selection.draft);
  const dirty = selection.dirty;
  useUnsavedGuard(dirty);

  const max = SERVICE_PUBLIC_LIMITS.keyMax;
  const full = selected.size >= max;
  const canApply = dirty && (selected.size === 0 || selected.size >= SERVICE_PUBLIC_LIMITS.keyMin) && selected.size <= max;
  const markedNotShown = shownIds.length - onSiteCount;

  const errorText = (data: Record<string, unknown>) =>
    data.error === "stale"
      ? "Состав блока изменили в другой вкладке или в редакторе услуги. Ваш выбор не потерян — проверьте его и примените снова."
      : keyCompositionErrorText(data, titleOf);

  function save(nextOrder: string[], shown: string[], ok: string, after?: () => void) {
    return run({
      send: () => sendJson("/api/admin/services/key-block", "PUT", { order: nextOrder, shown, expectedShown: shownIds }),
      ok,
      error: errorText,
      after,
    });
  }

  function apply() {
    // Показанные — подсписок полного порядка
    void save(order, order.filter((id) => selected.has(id)), selected.size === 0 ? "Сохранено: ключевых услуг на сайте нет." : "Состав блока сохранён.");
  }

  function hideAll() {
    // Выбор синхронизируется с подтверждённым составом: все чекбоксы выключены
    void save(order, [], "Блок скрыт с сайта. Услуги остались ключевыми.", () => selection.setDraft([]));
  }

  function reorder(next: string[]) {
    void save(next, shownIds, "Порядок сохранён.");
  }

  function toggle(id: string, checked: boolean) {
    selection.setDraft(sorted(checked ? [...selection.draft, id] : selection.draft.filter((x) => x !== id)));
  }

  const reorderBlocked = busy || dirty;
  const drag = useDragReorder({ listId: "key", ids: order, disabled: reorderBlocked, onReorder: reorder });

  function move(index: number, delta: -1 | 1) {
    const next = moveBy(order, index, delta);
    if (next) reorder(next);
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="key-services-heading">
      <SectionHeader
        id="key-services-heading"
        title="Ключевые услуги"
        counter={
          <>
            <CounterChip>
              На сайте: {onSiteCount} из {max}
            </CounterChip>
            {dirty && <Chip tone="warn">Не сохранено: выбрано {selected.size}</Chip>}
          </>
        }
      >
        Крупные карточки с фото в начале страницы. Настроить можно любое число ключевых услуг, на сайте — 0 или {SERVICE_PUBLIC_LIMITS.keyMin}–{max}.
      </SectionHeader>

      {entities.length === 0 ? (
        <EmptyNote>
          Ключевых услуг нет. Назначьте услуге представление «Ключевая» в её редакторе — найти услугу можно в{" "}
          <Link href="/admin/services" className="underline underline-offset-2 hover:no-underline">
            «Все услуги»
          </Link>
          .
        </EmptyNote>
      ) : (
        <ul className="rounded-xl border border-black/10 divide-y divide-black/5" aria-label="Ключевые услуги">
          {entities.map((service, index) => {
            const checked = selected.has(service.id);
            const reason = service.problems.length > 0 ? missingText(service.problems) : null;
            const blocked = !checked && service.problems.length > 0;
            const limited = !checked && !blocked && full;
            const boxId = `key-show-${service.id}`;
            return (
              <li key={service.id} {...drag.rowProps(service.id)} className={`flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 sm:flex-nowrap ${drag.rowClass(service.id)}`}>
                <DragHandle label={service.title} props={drag.handleProps(service.id)} />
                <span className="w-5 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
                <div className="min-w-0 flex-1 basis-40">
                  <span className="block font-medium break-words">{service.title}</span>
                  {service.name !== service.title && <span className="block text-xs opacity-60 break-words">{service.name}</span>}
                  {reason && <span className="block text-xs text-amber-900">{reason}</span>}
                </div>
                <label htmlFor={boxId} className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-2 ${blocked || limited ? "opacity-60" : "cursor-pointer hover:bg-accent-soft/50"}`} title={limited ? KEY_MAX_HINT : undefined}>
                  <input
                    id={boxId}
                    type="checkbox"
                    checked={checked}
                    disabled={busy || blocked || limited}
                    onChange={(event) => toggle(service.id, event.target.checked)}
                    className="h-5 w-5 accent-[var(--accent)]"
                  />
                  <CheckLabel>Показывать на сайте</CheckLabel>
                </label>
                <MoveButtons title={service.title} index={index} count={entities.length} busy={reorderBlocked} onMove={(delta) => move(index, delta)} />
                <EditLink id={service.id} title={service.title} label="Редактировать" />
              </li>
            );
          })}
        </ul>
      )}

      {dirty && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-accent-soft/50 px-3 py-2">
          <button type="button" onClick={apply} disabled={busy || !canApply} className={primaryButton}>
            {busy ? "Сохраняем…" : "Применить"}
          </button>
          <button type="button" onClick={selection.reset} disabled={busy} className={secondaryButton}>
            Отмена
          </button>
          <p role="status" className={`text-sm ${selected.size === 1 ? "text-amber-900" : "opacity-70"}`}>
            {selected.size === 1 ? KEY_ONE_HINT : full ? KEY_MAX_HINT : `Выбрано ${selected.size} из ${max}. Изменения вступят в силу после «Применить».`}
          </p>
        </div>
      )}
      {selection.changedRemotely && <p className="text-xs text-amber-900">Опубликованный состав на сервере изменился — ваш выбор остался как был.</p>}
      {!dirty && entities.length > 1 && <p className="text-xs opacity-60">Порядок можно менять перетаскиванием за ручку слева или кнопками ↑/↓ — он сохраняется сразу.</p>}
      {dirty && entities.length > 1 && <p className="text-xs opacity-60">Пока выбор не применён или не отменён, порядок менять нельзя.</p>}
      {shownIds.length === 1 && <p role="status" className="text-sm text-amber-900">Отмечена одна ключевая услуга — блок на сайте не показан. {KEY_ONE_HINT}</p>}
      {markedNotShown > 0 && shownIds.length !== 1 && (
        <p role="status" className="text-sm text-amber-900">
          К показу отмечено {shownIds.length}, но гость видит {onSiteCount}: у части услуг не хватает обязательного — причина указана у услуги.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || shownIds.length === 0} onClick={hideAll} className={secondaryButton}>
          Скрыть весь блок
        </button>
        {shownIds.length === 0 && <span className="text-xs opacity-60">Сейчас блока на сайте нет.</span>}
      </div>
      <NoticeLine notice={notice} />
    </section>
  );
}
