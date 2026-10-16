"use client";

import { useEffect, useId, useRef } from "react";
import { LeisureDetails } from "@/components/leisure/LeisureDetails";
import type { LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

/**
 * Окно подробностей: нативный `<dialog>` в модальном режиме, как окно услуг и лист фильтров каталога
 * (затемнение, inert фона, фокус внутри и Escape даёт браузер). Прокрутка страницы заблокирована, пока
 * окно открыто, и её положение не меняется; при закрытии прежнее значение восстанавливается. Закрывают
 * «×», Escape и нажатие на затемнение. Адрес страницы не меняется.
 *
 * Широкий экран — окно по центру (с фото на lg — фото слева, текст справа), уже `sm` — лист снизу.
 * Длинный текст прокручивается внутри окна, «×» остаётся на месте.
 */

const MAX_HEIGHT = "max-h-[min(88dvh,46rem)] max-sm:max-h-[92dvh]";

export default function LeisurePopupDialog({
  place,
  labels,
  onClose,
}: {
  place: LeisurePlaceView;
  labels: LeisurePageTexts["popup"];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hasImage = place.photos.length > 0;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя.
    // Закрывать окно при очистке тоже нельзя: событие close сняло бы его
    if (!dialog.open) dialog.showModal();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape и «×»: диалог закрывается сам и сообщает об этом
      onClose={onClose}
      // Нажатие на затемнение: у диалога нет внутренних отступов, поэтому цель — сам диалог
      onClick={(event) => event.target === ref.current && ref.current?.close()}
      className={`leisure-popup m-auto overflow-hidden rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50
        ${hasImage ? "w-[min(60rem,calc(100vw-3rem))]" : "w-[min(38rem,calc(100vw-3rem))]"} ${MAX_HEIGHT}
        max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none`}
    >
      <div className={`relative flex flex-col ${MAX_HEIGHT}`}>
        {/* Верхняя зона листа на телефоне; на широком экране «×» в углу поверх окна */}
        <div className="flex shrink-0 justify-end px-2 pt-2 sm:absolute sm:right-3 sm:top-3 sm:z-10 sm:p-0">
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label={labels.closeLabel}
            className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-2xl leading-none transition
              hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent sm:bg-background/90 sm:shadow-sm"
          >
            <span aria-hidden>×</span>
          </button>
        </div>
        <LeisureDetails place={place} labels={labels} titleId={titleId} split />
      </div>
    </dialog>
  );
}
