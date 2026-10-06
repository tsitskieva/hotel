"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CheckIcon } from "@/components/rooms-catalog/CatalogIcons";
import { fitChips } from "@/components/room-card/fitChips";

/** Строк чипов на карточке — не больше */
const MAX_ROWS = 2;

/** Высота чипа фиксирована (h-7): так две строки — это ровно max-h-16 даже до измерения */
const chipClass = "inline-flex h-7 max-w-full shrink-0 items-center rounded-full border border-black/10 px-3 text-xs whitespace-nowrap";
const moreClass =
  "relative inline-flex h-7 shrink-0 items-center rounded-full border border-accent/40 px-3 text-xs font-medium whitespace-nowrap text-accent-deep " +
  "transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent " +
  // Цель для пальца выше самого чипа
  "after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']";

function moreLabel(hidden: number): string {
  return `Ещё ${hidden}`;
}

/** Ни один чип не поместился (первое название шире карточки) — кнопка одна, «ещё» ей не к чему */
function allLabel(total: number): string {
  return `Удобства: ${total}`;
}

function amenitiesWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "удобство";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "удобства";
  return "удобств";
}

/**
 * Удобства на карточке: чипы в порядке категории, сколько реально помещается в две строки по
 * ширине карточки, остальное — за «Ещё N» в диалоге «Удобства номера». Ширины меряет невидимый
 * слой с теми же чипами, раскладку считает fitChips; пересчёт — при смене ширины и после загрузки
 * шрифтов. До измерения (сервер) список просто обрезан по двум строкам.
 */
export function RoomCardAmenities({ items, roomName }: { items: string[]; roomName: string }) {
  const listRef = useRef<HTMLUListElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState<number | null>(null);
  const titleId = useId();

  const measure = useCallback(() => {
    const list = listRef.current;
    const layer = measureRef.current;
    if (!list || !layer) return;
    const chips = [...layer.querySelectorAll<HTMLElement>("[data-chip]")].map((chip) => chip.getBoundingClientRect().width);
    const mores = [...layer.querySelectorAll<HTMLElement>("[data-more]")].map((chip) => chip.getBoundingClientRect().width);
    const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
    const result = fitChips({
      widths: chips,
      // «Ещё 9», «Ещё 99», «Ещё 999» — по числу цифр
      moreWidth: (hidden) => mores[Math.min(String(hidden).length, mores.length) - 1] ?? 0,
      // Дробная ширина с запасом в 1 px: округлённая clientWidth могла бы «вместить» лишний чип,
      // и браузер перенёс бы его на третью строку
      containerWidth: list.getBoundingClientRect().width - 1,
      gap,
      maxRows: MAX_ROWS,
    });
    setVisible(result.visible);
  }, []);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    measure();
    const observer = new ResizeObserver(() => measure());
    observer.observe(list);
    let alive = true;
    document.fonts?.ready.then(() => alive && measure());
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [measure, items]);

  // Карточка исчезла при открытом списке (смена фильтра, переход) — прокрутка страницы возвращается
  useEffect(() => () => {
    if (document.documentElement.style.overflow === "hidden") document.documentElement.style.overflow = "";
  }, []);

  if (items.length === 0) return null;

  const shown = visible === null ? items : items.slice(0, visible);
  const hidden = visible === null ? 0 : items.length - visible;

  function openAll() {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    document.documentElement.style.overflow = "hidden";
  }

  function onClosed() {
    document.documentElement.style.overflow = "";
    moreRef.current?.focus();
  }

  return (
    <div className="relative min-w-0">
      {/* До измерения (сервер) список обрезан по двум строкам; после — в нём ровно то, что
          помещается, и обрезка не нужна (она срезала бы обводку фокуса у «Ещё N») */}
      <ul
        ref={listRef}
        aria-label="Удобства"
        className={`flex flex-wrap gap-2 ${visible === null ? "max-h-16 overflow-hidden" : ""}`}
      >
        {shown.map((item) => (
          <li key={item} className={chipClass} title={item}>
            <span className="min-w-0 truncate">{item}</span>
          </li>
        ))}
        {hidden > 0 && (
          <li className="shrink-0">
            <button
              ref={moreRef}
              type="button"
              onClick={openAll}
              aria-haspopup="dialog"
              aria-label={shown.length > 0 ? `Показать ещё ${hidden} ${amenitiesWord(hidden)}` : `Показать ${hidden} ${amenitiesWord(hidden)}`}
              className={moreClass}
            >
              {shown.length > 0 ? moreLabel(hidden) : allLabel(hidden)}
            </button>
          </li>
        )}
      </ul>

      {/* Те же чипы без переносов — только для измерения ширин; обёртка не даёт им раздвинуть страницу */}
      <div aria-hidden className="invisible pointer-events-none absolute inset-0 overflow-hidden">
      <div ref={measureRef} className="absolute left-0 top-0 flex w-max gap-2">
        {items.map((item, i) => (
          <span key={`${item}-${i}`} data-chip className={chipClass}>
            {item}
          </span>
        ))}
        {[9, 99, 999].map((n) => (
          <span key={n} data-more className={moreClass}>
            {moreLabel(n)}
          </span>
        ))}
      </div>
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={onClosed}
        // Клик по фону (вне содержимого) закрывает
        onClick={(event) => event.target === dialogRef.current && dialogRef.current?.close()}
        className="m-auto w-[min(34rem,calc(100vw-2rem))] max-h-[85vh] overflow-hidden rounded-2xl bg-card p-0 text-foreground shadow-xl
          backdrop:bg-black/45 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-black/8 px-5 pb-4 pt-5 md:px-6">
            <div className="min-w-0">
              <h2 id={titleId} className="text-xl font-semibold">
                Удобства номера
              </h2>
              <p className="mt-0.5 text-sm text-foreground/70">{roomName}</p>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Закрыть"
              className="-mr-2 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition
                hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span aria-hidden>×</span>
            </button>
          </div>
          <ul className="grid gap-x-6 gap-y-2.5 overflow-y-auto px-5 py-5 text-sm sm:grid-cols-2 md:px-6">
            {items.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <span className="min-w-0 break-words">{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </dialog>
    </div>
  );
}
