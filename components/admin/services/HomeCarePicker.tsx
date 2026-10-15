"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fieldClass, primaryButton } from "@/components/admin/rooms/roomAdmin";
import { Chip } from "@/components/admin/services/ui";
import { HOME_CARE_LIMITS, type HomeCareCandidate } from "@/lib/homeCareFields";

/**
 * Окно выбора существующей услуги для блока «Сервис и забота» (новых услуг здесь не создают). Нативный
 * `<dialog>` в модальном режиме, как «Новая услуга»: фон inert, фокус внутри окна, прокрутка страницы
 * заблокирована; закрывают «Готово», «×», Escape и нажатие на затемнение — фокус возвращается на кнопку,
 * которая окно открыла (её возвращает родитель). Поиск — по заголовку на сайте и названию услуги.
 *
 * Недоступные гостю услуги видны с точной причиной и без активной кнопки: добавить можно только то, что
 * гость видит сейчас (запись проверяет то же). Уже выбранные помечены. Окно не закрывается после
 * добавления — можно выбрать несколько; на пределе (4) все «Добавить» выключены с пояснением.
 */
export function HomeCarePicker({
  candidates,
  selectedIds,
  full,
  onAdd,
  onClose,
}: {
  candidates: HomeCareCandidate[];
  selectedIds: string[];
  /** Выбрано предельное число — добавлять нельзя */
  full: boolean;
  onAdd: (id: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    search.current?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  const selected = new Set(selectedIds);
  const needle = query.trim().toLocaleLowerCase("ru-RU");
  const shown = useMemo(() => {
    const matches = candidates.filter((candidate) => !needle || `${candidate.title} ${candidate.name}`.toLocaleLowerCase("ru-RU").includes(needle));
    // Сначала доступные, затем недоступные; внутри — по заголовку
    return [...matches].sort((a, b) => Number(b.available) - Number(a.available) || a.title.localeCompare(b.title, "ru"));
  }, [candidates, needle]);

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
            Добавить услугу на главную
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

        <input
          ref={search}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Поиск услуг…"
          aria-label="Поиск услуг"
          className={fieldClass}
        />
        {full && (
          <p role="status" className="text-sm text-amber-900">
            Выбрано максимум — {HOME_CARE_LIMITS.itemsMax}. Чтобы добавить другую услугу, сначала уберите одну с главной.
          </p>
        )}

        <ul className="-mx-1 flex min-h-0 flex-1 flex-col divide-y divide-black/5 overflow-y-auto px-1" aria-label="Услуги">
          {shown.length === 0 && <li className="py-6 text-center text-sm opacity-70">{candidates.length === 0 ? "Услуг пока нет." : "Ничего не найдено."}</li>}
          {shown.map((candidate) => {
            const isSelected = selected.has(candidate.id);
            const disabled = isSelected || !candidate.available || full;
            return (
              <li key={candidate.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 sm:flex-nowrap">
                <div className="min-w-0 flex-1 basis-44">
                  <span className="block break-words font-medium">{candidate.title}</span>
                  {candidate.name !== candidate.title && <span className="block break-words text-xs opacity-60">{candidate.name}</span>}
                  {!candidate.available && candidate.reason && <span className="block text-xs text-amber-900">Недоступна: {candidate.reason}</span>}
                </div>
                {isSelected ? (
                  <Chip tone="ok">Уже на главной</Chip>
                ) : (
                  <button
                    type="button"
                    disabled={disabled}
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
          <button type="button" onClick={onClose} className={primaryButton}>
            Готово
          </button>
        </div>
      </div>
    </dialog>
  );
}
