"use client";

import Image from "next/image";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { LeisureHomePicker } from "@/components/admin/leisure/LeisureHomePicker";
import { LeisureTabs } from "@/components/admin/leisure/LeisureTabs";
import { primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { Chip, CounterChip, MoveButtons, NoticeLine, useDiscreteAction, useServerDraft, useUnsavedGuard } from "@/components/admin/services/ui";
import { HOME_LEISURE_MAX } from "@/lib/leisureFields";
import type { HomeLeisureAdminState } from "@/lib/homeLeisure";
import { moveBy } from "@/lib/reorderList";

/**
 * «Чем заняться» → «На главной»: выбор объектов для блока «Идеи для вашего отдыха». Один общий черновик (состав и порядок) и
 * одно явное сохранение (`PUT /api/admin/leisure/home`, версия блока сверяется на сервере): ничего не уходит само. Закрыть
 * вкладку или уйти по ссылке с несохранённым — предупреждение; ответ с ошибкой черновик не стирает. Владелец выбирает от нуля до
 * трёх существующих объектов каталога, меняет порядок и убирает их с главной; сами объекты правятся на вкладке «Каталог».
 *
 * Скрытый объект остаётся в выборе на своём месте с предупреждением: гостям он не показывается и вернётся на главную вместе с
 * публикацией. Добавить в окне выбора можно только опубликованный (запись проверяет то же).
 */

function errorText(data: Record<string, unknown>, titles: Map<string, string>): string {
  const name = typeof data.id === "string" ? `«${titles.get(data.id) ?? data.id}»` : "";
  switch (data.error) {
    case "stale":
      return "Выбор объектов изменили в другой вкладке. Ничего не сохранено. Нажмите «Показать актуальные» — несохранённые правки на этом экране при этом пропадут.";
    case "too_many":
      return `На главной может быть не больше ${HOME_LEISURE_MAX} объектов. Сейчас выбрано: ${String(data.count)}.`;
    case "duplicate":
      return `Объект ${name} выбран дважды.`;
    case "not_found":
      return `Объекта ${name} больше нет в каталоге — обновите страницу.`;
    case "unavailable":
      return `Объект ${name} сейчас скрыт от гостей — добавить его на главную нельзя. Опубликуйте его на вкладке «Каталог».`;
    case "invalid_input":
      return "Не удалось разобрать выбор. Обновите страницу.";
    case "forbidden_origin":
      return "Запрос отклонён: откройте админку по обычному адресу сайта.";
    default:
      return "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.";
  }
}

export function LeisureHomeScreen({ state }: { state: HomeLeisureAdminState }) {
  const { busy, notice, run } = useDiscreteAction();
  const byId = new Map(state.candidates.map((candidate) => [candidate.id, candidate]));
  const titles = new Map(state.candidates.map((candidate) => [candidate.id, candidate.title]));
  const form = useServerDraft<{ ids: string[] }>({ ids: state.selectedIds });
  const { draft, setDraft, dirty } = form;
  useUnsavedGuard(dirty);

  // Версия, на которую опирается черновик: после «Показать актуальные» и успешного сохранения — новая,
  // иначе та, с которой он начат (чужая запись в другой вкладке → 409, а не молчаливая перезапись)
  const [baseVersion, setBaseVersion] = useState(state.version);
  if (!dirty && baseVersion !== state.version) setBaseVersion(state.version);
  const outdated = baseVersion !== state.version;

  const [pickerOpen, setPickerOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const ids = useId();

  const selected = draft.ids;
  const full = selected.length >= HOME_LEISURE_MAX;
  const visibleCount = selected.filter((id) => byId.get(id)?.visible).length;
  const patch = (next: string[]) => setDraft({ ids: next });
  const drag = useDragReorder({ listId: "home-leisure", ids: selected, disabled: busy, onReorder: patch });

  function move(index: number, delta: -1 | 1) {
    const next = moveBy(selected, index, delta);
    if (next) patch(next);
  }

  function closePicker() {
    setPickerOpen(false);
    // Фокус возвращается на кнопку, когда окно уже ушло из top layer
    requestAnimationFrame(() => addButton.current?.focus());
  }

  function save() {
    void run({
      send: async () => {
        const res = await sendJson("/api/admin/leisure/home", "PUT", { expectedVersion: baseVersion, ids: selected });
        if (res && res.status === 200 && typeof res.data.version === "string") setBaseVersion(res.data.version);
        return res;
      },
      ok: "Сохранено.",
      error: (data) => errorText(data, titles),
    });
  }

  function showCurrent() {
    form.reset();
    setBaseVersion(state.version);
  }

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div>
        <h1 className="text-2xl font-semibold">Чем заняться</h1>
        <p className="mt-1 max-w-3xl text-sm opacity-60">
          Выберите, какие объекты показывать на главной странице в блоке «Идеи для вашего отдыха». Содержимое объектов, фото и порядок каталога правятся на вкладке «Каталог».
        </p>
      </div>

      <LeisureTabs current="home" />

      <section className="flex flex-col gap-3 rounded-2xl border border-black/5 bg-card p-4 shadow-sm md:p-5" aria-labelledby={`${ids}-items`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={`${ids}-items`} className="text-lg font-semibold">
            Объекты на главной
          </h2>
          <CounterChip>
            Выбрано {selected.length} из {HOME_LEISURE_MAX}
          </CounterChip>
          <CounterChip>Показывается гостям {visibleCount}</CounterChip>
          {dirty && <Chip tone="warn">Не сохранено</Chip>}
        </div>
        <p className="max-w-3xl text-sm opacity-60">
          От нуля до {HOME_LEISURE_MAX} объектов. Если гостям не показывается ни один, блок на главной скрыт целиком. Новые объекты каталога в блок сами не попадают.
        </p>
        {selected.length > 0 && visibleCount === 0 && (
          <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">
            Сейчас блок на главной не показывается: выбранные объекты скрыты. Опубликуйте их на вкладке «Каталог» или выберите другие.
          </p>
        )}

        {selected.length === 0 ? (
          <p className="rounded-xl border border-dashed border-black/15 px-4 py-4 text-center text-sm opacity-70">Объектов на главной нет — блок скрыт.</p>
        ) : (
          <ul className="divide-y divide-black/5 rounded-xl border border-black/10" aria-label="Объекты на главной">
            {selected.map((id, index) => {
              const candidate = byId.get(id);
              const title = candidate?.title ?? id;
              return (
                <li key={id} {...drag.rowProps(id)} className={`flex flex-col gap-1.5 px-2 py-2.5 ${drag.rowClass(id)}`}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 lg:flex-nowrap">
                    <DragHandle label={title} props={drag.handleProps(id)} />
                    <span className="w-5 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
                    {candidate?.photo && <Image src={candidate.photo.src} alt="" width={56} height={42} className="hidden h-[42px] w-14 shrink-0 rounded-md object-cover sm:block" />}
                    <div className="min-w-0 flex-1 basis-40">
                      <span className="block break-words font-medium">{title}</span>
                      <span className="block break-words text-xs opacity-60">
                        {candidate?.categoryLabel} · {candidate?.kindLabel}
                      </span>
                    </div>
                    {candidate?.visible ? <Chip tone="ok">Показывается</Chip> : <Chip tone="warn">Скрыт — гостям не показывается</Chip>}
                    <MoveButtons title={title} index={index} count={selected.length} busy={busy} onMove={(delta) => move(index, delta)} />
                    <Link href={`/admin/leisure/places/${id}`} className="inline-flex min-h-8 items-center justify-center rounded-lg border border-black/10 px-3 text-sm transition hover:bg-accent-soft/60">
                      Объект<span className="sr-only"> «{title}»</span>
                    </Link>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => patch(selected.filter((other) => other !== id))}
                      className="inline-flex min-h-8 items-center justify-center rounded-lg border border-black/10 px-3 text-sm text-red-700 transition hover:bg-red-50 disabled:opacity-50"
                    >
                      Убрать с главной
                      <span className="sr-only"> «{title}»</span>
                    </button>
                  </div>
                  {candidate && !candidate.visible && (
                    <p className="pl-9 text-xs text-amber-900 sm:pl-[4.25rem]">
                      Гостям не показывается: {candidate.hiddenReason}. Объект сохранён в выборе на своём месте и вернётся на главную, когда его опубликуют.
                      {candidate.origin === "legacy" && " Это прежний демо-объект."}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button ref={addButton} type="button" disabled={busy || full} onClick={() => setPickerOpen(true)} className={secondaryButton}>
            + Добавить объект
          </button>
          {full && <span className="text-sm text-amber-900">Выбрано максимум — {HOME_LEISURE_MAX}. Чтобы добавить другой, сначала уберите один.</span>}
        </div>
        <p className="text-xs opacity-60">«Убрать с главной» убирает только размещение на главной — сам объект остаётся в каталоге «Чем заняться».</p>
      </section>

      <div className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-1 border-t border-black/10 bg-background/95 px-6 py-3 backdrop-blur md:-mx-12 md:px-12">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={busy || !dirty} className={primaryButton}>
            {busy ? "Сохраняем…" : "Сохранить изменения"}
          </button>
          <button type="button" onClick={showCurrent} disabled={busy || (!dirty && !outdated)} className={secondaryButton}>
            Отменить
          </button>
          {outdated && (
            <button type="button" onClick={showCurrent} disabled={busy} className={secondaryButton}>
              Показать актуальные
            </button>
          )}
          {!dirty && !outdated && <span className="text-sm opacity-60">Изменений нет.</span>}
        </div>
        {outdated && <p className="text-xs text-amber-900">На сервере выбор уже изменили (другая вкладка). Ваши правки остались на экране; сохранить их поверх нельзя — нажмите «Показать актуальные».</p>}
        <NoticeLine notice={notice} />
      </div>

      {pickerOpen && <LeisureHomePicker candidates={state.candidates} selectedIds={selected} full={full} onAdd={(id) => patch([...selected, id].slice(0, HOME_LEISURE_MAX))} onClose={closePicker} />}
    </div>
  );
}
