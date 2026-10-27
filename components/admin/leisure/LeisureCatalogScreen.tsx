"use client";

import Link from "next/link";
import Image from "next/image";
import { useId, useRef, useState } from "react";
import { LeisureCreateDialog } from "@/components/admin/leisure/LeisureCreateDialog";
import { LeisureDeleteDialog } from "@/components/admin/leisure/LeisureDeleteDialog";
import { LeisureTabs } from "@/components/admin/leisure/LeisureTabs";
import { primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { CheckLabel, DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { Chip, CounterChip, MoveButtons, NoticeLine, useDiscreteAction } from "@/components/admin/services/ui";
import { LEISURE_PLACES_MAX } from "@/lib/leisureFields";
import type { LeisureCatalogAdminState, LeisureAdminRow } from "@/lib/leisureAdmin";
import { moveBy } from "@/lib/reorderList";

/**
 * «Чем заняться» → «Каталог»: список объектов страницы /things-to-do. Порядок списка — порядок каталога на сайте («Все»: первые
 * шесть видны сразу). Перестановка применяется сразу и целиком (версия каталога сверяется на сервере: состав мог измениться в
 * другой вкладке — тогда порядок не записывается). Содержимое объекта правится в редакторе одним черновиком с явным
 * сохранением. Удаление — с подтверждением и объяснением влияния на главную.
 */

/** Объекты, которые массовая публикация отказалась показывать, — названия и недостающее; больше трёх — счётчиком */
function incompleteText(data: Record<string, unknown>): string {
  const places = Array.isArray(data.places) ? (data.places as { title: string; missing: string[] }[]) : [];
  const shown = places.slice(0, 3).map((place) => `«${place.title}» (нужно: ${place.missing.join(", ")})`);
  const rest = places.length - shown.length;
  return `Ничего не показано: у ${places.length} объектов не хватает данных — ${shown.join("; ")}${rest > 0 ? ` и ещё ${rest}` : ""}. Дополните их в редакторе.`;
}

const ORIGIN_NOTE: Record<LeisureAdminRow["origin"], string | null> = {
  studio: null,
  owner: null,
  legacy: "Прежний демо-объект",
};

export function LeisureCatalogScreen({ state }: { state: LeisureCatalogAdminState }) {
  const { busy, notice, run } = useDiscreteAction();
  const serverIds = state.places.map((place) => place.id);
  const [order, setOrder] = useState<string[] | null>(null);
  // Локальный порядок живёт, пока не пришёл новый серверный (после сохранения и обновления страницы)
  const [seen, setSeen] = useState(serverIds.join(","));
  if (seen !== serverIds.join(",")) {
    setSeen(serverIds.join(","));
    setOrder(null);
  }
  const ids = order ?? serverIds;
  const byId = new Map(state.places.map((place) => [place.id, place]));
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<LeisureAdminRow | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const heading = useId();

  async function reorder(next: string[]) {
    setOrder(next);
    const ok = await run({
      send: () => sendJson("/api/admin/leisure/places/order", "PUT", { expectedCatalogVersion: state.catalogVersion, ids: next }),
      ok: "Порядок сохранён.",
      error: (data) =>
        data.error === "stale" || data.error === "order_mismatch"
          ? "Каталог изменили в другой вкладке. Порядок не записан — обновляем список."
          : "Не удалось сохранить порядок. Ничего не изменилось.",
    });
    if (!ok) setOrder(null);
  }

  const drag = useDragReorder({ listId: "leisure-catalog", ids, disabled: busy, onReorder: (next) => void reorder(next) });

  function move(index: number, delta: -1 | 1) {
    const next = moveBy(ids, index, delta);
    if (next) void reorder(next);
  }

  const published = state.places.filter((place) => place.published && !place.broken).length;
  const shownCount = state.places.filter((place) => place.published).length;
  const hiddenCount = state.places.length - shownCount;

  const publishError = (data: Record<string, unknown>) =>
    data.error === "stale"
      ? "Каталог изменили в другой вкладке. Ничего не записано — список обновлён, повторите действие."
      : data.error === "incomplete_places"
        ? incompleteText(data)
        : data.error === "incomplete"
          ? "Не хватает данных для публикации. Ничего не изменилось."
          : "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.";

  function setPublished(targets: LeisureAdminRow[], value: boolean, ok: string) {
    return run({
      send: () => sendJson("/api/admin/leisure/places/publish", "POST", { published: value, places: targets.map((place) => ({ id: place.id, expectedRevision: place.revision })) }),
      ok,
      error: publishError,
    });
  }

  function toggle(place: LeisureAdminRow, visible: boolean) {
    void setPublished([place], visible, visible ? `«${place.title}» показывается на сайте.` : `«${place.title}» скрыт. Данные, порядок и место на главной сохранены.`);
  }

  function showAll() {
    void setPublished(state.places, true, `Показано объектов: ${hiddenCount}. Все объекты каталога на сайте.`);
  }

  function hideAll() {
    if (!window.confirm(`Скрыть с сайта все опубликованные объекты каталога (${shownCount})? Данные, порядок и выбор на главной сохранятся; вернуть показ можно в любой момент.`)) return;
    void setPublished(state.places, false, `Скрыто объектов: ${shownCount}. Страница «Чем заняться» без опубликованных объектов не показывается.`);
  }

  return (
    <div className="flex flex-col gap-4 pb-12">
      <div>
        <h1 id={heading} className="text-2xl font-semibold">
          Чем заняться
        </h1>
        <p className="mt-1 max-w-3xl text-sm opacity-60">
          Каталог идей для отдыха: места Дагестана, экскурсии, активный отдых и активности отеля. Он показывается на странице «Чем заняться»; на главной — выбранные вами от нуля до трёх объектов
          (вкладка «На главной»).
        </p>
      </div>

      <LeisureTabs current="catalog" />

      <section className="flex flex-col gap-3 rounded-2xl border border-black/5 bg-card p-4 shadow-sm md:p-5" aria-labelledby={`${heading}-list`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id={`${heading}-list`} className="text-lg font-semibold">
            Объекты
          </h2>
          <CounterChip>Всего {state.places.length}</CounterChip>
          <CounterChip>Показано гостям {published}</CounterChip>
          <button ref={createButton} type="button" disabled={busy || state.places.length >= LEISURE_PLACES_MAX} onClick={() => setCreating(true)} className={`${primaryButton} ml-auto`}>
            + Новый объект
          </button>
        </div>
        <p className="max-w-3xl text-sm opacity-60">
          Порядок здесь — порядок на сайте. Скрытые объекты и черновики гостям не показываются. Категории, названия фактов и значки задаёт система.
        </p>

        {ids.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy || hiddenCount === 0} onClick={showAll} className={secondaryButton}>
              Показать все
            </button>
            <button type="button" disabled={busy || shownCount === 0} onClick={hideAll} className={secondaryButton}>
              Скрыть все
            </button>
            <span className="text-xs opacity-60">Действуют на все объекты каталога: показ сохраняется сразу, порядок и тексты не меняются.</span>
          </div>
        )}

        {ids.length === 0 ? (
          <p className="rounded-xl border border-dashed border-black/15 px-4 py-6 text-center text-sm opacity-70">В каталоге пока нет объектов. Создайте первый — страница «Чем заняться» без опубликованных объектов не показывается.</p>
        ) : (
          <ul className="divide-y divide-black/5 rounded-xl border border-black/10" aria-label="Объекты каталога">
            {ids.map((id, index) => {
              const place = byId.get(id);
              if (!place) return null;
              const note = ORIGIN_NOTE[place.origin];
              // Неполный скрытый объект включить нельзя: причина — в строке, переход — «Править»; снять показ можно всегда
              const blockedOn = !place.published && place.missing.length > 0;
              return (
                <li key={id} {...drag.rowProps(id)} className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2.5 xl:flex-nowrap ${drag.rowClass(id)}`}>
                  <DragHandle label={place.title} props={drag.handleProps(id)} />
                  <span className="w-6 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
                  {place.photo ? (
                    <Image src={place.photo.src} alt="" width={64} height={48} className="hidden h-12 w-16 shrink-0 rounded-md object-cover sm:block" />
                  ) : (
                    <span aria-hidden className="hidden h-12 w-16 shrink-0 rounded-md bg-accent-soft/60 sm:block" />
                  )}
                  <div className="min-w-0 flex-1 basis-48">
                    <Link href={`/admin/leisure/places/${place.id}`} className="block break-words font-medium hover:underline">
                      {place.title}
                    </Link>
                    <span className="block break-words text-xs opacity-60">
                      {place.categoryLabel} · {place.kindLabel}
                    </span>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {place.broken ? (
                        <Chip tone="warn" title={`Не хватает: ${place.missing.join(", ")}`}>
                          Не показывается: не хватает данных
                        </Chip>
                      ) : place.published ? (
                        <Chip tone="ok">Опубликован</Chip>
                      ) : place.missing.length > 0 ? (
                        <Chip tone="muted" title={`Для публикации нужно: ${place.missing.join(", ")}`}>
                          Черновик
                        </Chip>
                      ) : (
                        <Chip tone="muted">Скрыт</Chip>
                      )}
                      {place.onHome && <Chip tone="accent">На главной</Chip>}
                      {note && (
                        <Chip tone="muted" title="Сохранён скрытым при переходе на каталог в базе">
                          {note}
                        </Chip>
                      )}
                    </div>
                    {!place.published && place.missing.length > 0 && <p className="mt-1 text-xs text-amber-900">Для публикации нужно: {place.missing.join(", ")}.</p>}
                    {place.linkWarning && <p className="mt-1 text-xs text-amber-900">{place.linkWarning}</p>}
                  </div>
                  <label
                    htmlFor={`leisure-show-${place.id}`}
                    className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-2 ${blockedOn ? "opacity-60" : "cursor-pointer hover:bg-accent-soft/50"}`}
                    title={blockedOn ? `Для публикации нужно: ${place.missing.join(", ")}` : undefined}
                  >
                    <input
                      id={`leisure-show-${place.id}`}
                      type="checkbox"
                      checked={place.published}
                      disabled={busy || blockedOn}
                      onChange={(event) => toggle(place, event.target.checked)}
                      className="h-5 w-5 accent-[var(--accent)]"
                    />
                    <CheckLabel>
                      Показывать на сайте<span className="sr-only"> «{place.title}»</span>
                    </CheckLabel>
                  </label>
                  <MoveButtons title={place.title} index={index} count={ids.length} busy={busy} onMove={(delta) => move(index, delta)} />
                  <Link href={`/admin/leisure/places/${place.id}`} className="inline-flex min-h-8 items-center justify-center rounded-lg border border-black/10 px-3 text-sm transition hover:bg-accent-soft/60">
                    Править<span className="sr-only"> «{place.title}»</span>
                  </Link>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDeleting(place)}
                    className="inline-flex min-h-8 items-center justify-center rounded-lg border border-black/10 px-3 text-sm text-red-700 transition hover:bg-red-50 disabled:opacity-50"
                  >
                    Удалить<span className="sr-only"> «{place.title}»</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <NoticeLine notice={notice} />
      </section>

      {creating && (
        <LeisureCreateDialog
          catalogVersion={state.catalogVersion}
          onClose={() => {
            setCreating(false);
            requestAnimationFrame(() => createButton.current?.focus());
          }}
        />
      )}
      {deleting && <LeisureDeleteDialog place={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}
