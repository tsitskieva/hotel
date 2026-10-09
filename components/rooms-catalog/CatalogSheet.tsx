"use client";

import { useEffect, useRef } from "react";

/**
 * Модальный лист снизу — общий для фильтров каталога и подборки на телефоне. Нативный `<dialog>`
 * даёт затемнение, inert фона, фокус внутри и Escape; в top layer он выше любых fixed-панелей
 * страницы, в том числе подборки. Пока лист открыт, прокрутка страницы заблокирована. Закрывают
 * Escape и касание фона (onClose); кнопку «×» и закрытие при смене ширины решает тот, кто его открыл.
 */
export function CatalogSheet({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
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
      // Escape: диалог закрывается сам и сообщает об этом — закрываем и панель
      onClose={onClose}
      // Касание фона (за пределами листа) закрывает: лист занимает всю площадь диалога
      onClick={(event) => event.target === ref.current && onClose()}
      className="catalog-sheet fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-hidden
        rounded-b-none rounded-t-2xl bg-card p-0 text-foreground shadow-2xl backdrop:bg-black/45"
    >
      <div className="flex max-h-[90dvh] flex-col">{children}</div>
    </dialog>
  );
}
