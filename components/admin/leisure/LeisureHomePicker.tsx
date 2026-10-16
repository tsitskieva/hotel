"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fieldClass, primaryButton } from "@/components/admin/rooms/roomAdmin";
import { Chip } from "@/components/admin/services/ui";
import { HOME_LEISURE_MAX } from "@/lib/leisureFields";
import type { HomeLeisureCandidate } from "@/lib/homeLeisure";

/** Поиск появляется, когда мест больше этого числа: в маленьком каталоге он только мешает */
const SEARCH_FROM = 6;

/**
 * Окно выбора существующего объекта для блока на главной (новых мест здесь не создают). Нативный `<dialog>` в
 * модальном режиме, как окно выбора услуги для «Сервиса и заботы»: фон inert, фокус внутри, прокрутка
 * страницы заблокирована; закрывают «Готово», «×», Escape и нажатие на затемнение — фокус возвращает
 * родитель. Выбранные помечены; скрытый объект добавить нельзя (его сначала публикуют); на пределе (3) все «Добавить» выключены.
 */
export function LeisureHomePicker({
  candidates,
  selectedIds,
  full,
  onAdd,
  onClose,
}: {
  candidates: HomeLeisureCandidate[];
  selectedIds: string[];
  full: boolean;
  onAdd: (id: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const withSearch = candidates.length > SEARCH_FROM;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    (search.current ?? doneButton.current)?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  const selected = new Set(selectedIds);
  const needle = query.trim().toLocaleLowerCase("ru-RU");
  const shown = useMemo(
    () => candidates.filter((candidate) => !needle || `${candidate.title} ${candidate.categoryLabel}`.toLocaleLowerCase("ru-RU").includes(needle)),
    [candidates, needle]
  );

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === ref.current && onClose()}
      className="m-auto w-[min(34rem,calc(100vw-2rem))] max-h-[min(40rem,calc(100dvh-2rem))] overflow-hidden rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <div className="flex max-h-[inherit] flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            Добавить объект на главную
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft"
          >
            ×
          </button>
        </div>

        {withSearch && (
          <input ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск объектов…" aria-label="Поиск объектов" className={fieldClass} />
        )}
        {full && (
          <p role="status" className="text-sm text-amber-900">
            Выбрано максимум — {HOME_LEISURE_MAX}. Чтобы добавить другой объект, сначала уберите один с главной.
          </p>
        )}

        <ul className="-mx-1 flex min-h-0 flex-1 flex-col divide-y divide-black/5 overflow-y-auto px-1" aria-label="Объекты">
          {shown.length === 0 && <li className="py-6 text-center text-sm opacity-70">{candidates.length === 0 ? "В каталоге пока нет объектов." : "Ничего не найдено."}</li>}
          {shown.map((candidate) => {
            const isSelected = selected.has(candidate.id);
            return (
              <li key={candidate.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 sm:flex-nowrap">
                <div className="min-w-0 flex-1 basis-44">
                  <span className="block break-words font-medium">{candidate.title}</span>
                  <span className="block break-words text-xs opacity-60">
                    {candidate.categoryLabel} · {candidate.kindLabel}
                  </span>
                  {!candidate.visible && !isSelected && <span className="block text-xs text-amber-900">Гостям не показывается: {candidate.hiddenReason}. Сначала опубликуйте на вкладке «Каталог».</span>}
                </div>
                {isSelected ? (
                  <Chip tone="ok">Уже на главной</Chip>
                ) : (
                  <button
                    type="button"
                    disabled={full || !candidate.visible}
                    onClick={() => onAdd(candidate.id)}
                    aria-label={`Добавить на главную: ${candidate.title}`}
                    className="inline-flex min-h-9 items-center justify-center rounded-lg border border-black/10 px-3 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent"
                  >
                    Добавить
                  </button>
                )}
              </li>
            );
          })}
        </ul>

        <div className="flex justify-end">
          <button ref={doneButton} type="button" onClick={onClose} className={primaryButton}>
            Готово
          </button>
        </div>
      </div>
    </dialog>
  );
}
