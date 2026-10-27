"use client";

import { useEffect, useId, useMemo, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { qrModules, qrPath, QR_QUIET_ZONE } from "@/lib/qr";
import type { QrTarget } from "@/components/contacts/MessengerQr";

/**
 * Окно QR-кода мессенджера: название, код на белом фоне с полями, короткое пояснение, ссылка «Написать в …» и «Закрыть».
 * Нативный `<dialog>` в модальном режиме, как окно услуг (ServicePopup): затемнение, inert фона, фокус внутри и Escape даёт
 * браузер; прокрутка страницы заблокирована, пока окно открыто; закрывают «×», «Закрыть», Escape и нажатие на затемнение.
 * Класс `service-popup` — общая анимация появления окон (app/globals.css), своей у этого окна нет.
 *
 * QR кодирует ту же ссылку, что «Написать»: оба берут `target.href`. Это настоящий код (qrcode-generator), нарисованный
 * вектором (SVG), а не картинка из файла.
 */
export default function MessengerQrDialog({ target, onClose }: { target: QrTarget; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const code = useMemo(() => {
    const modules = qrModules(target.href);
    return { size: modules.size + QR_QUIET_ZONE * 2, path: qrPath(modules) };
  }, [target.href]);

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
      aria-describedby={descriptionId}
      data-qr-dialog
      // Escape, «×» и «Закрыть»: диалог закрывается сам и сообщает об этом
      onClose={onClose}
      // Нажатие на затемнение: у диалога нет внутренних отступов, поэтому цель — сам диалог
      onClick={(event) => event.target === ref.current && ref.current?.close()}
      className="service-popup m-auto w-[min(26rem,calc(100vw-3rem))] max-h-[min(92dvh,40rem)] overflow-y-auto rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <div className="relative flex flex-col items-center px-6 pb-6 pt-8 text-center">
        <button
          type="button"
          onClick={() => ref.current?.close()}
          aria-label="Закрыть"
          className="absolute right-3 top-3 inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span aria-hidden>×</span>
        </button>
        <h2 id={titleId} className="text-2xl font-semibold leading-tight">
          {target.label}
        </h2>
        {/* Белая подложка с полями: тихая зона кода уже внутри картинки, снаружи — ещё отступ рамки */}
        <div className="mt-5 w-full max-w-[16rem] rounded-2xl border border-foreground/10 bg-white p-3">
          <svg
            viewBox={`0 0 ${code.size} ${code.size}`}
            role="img"
            aria-label={`QR-код: ${target.label}`}
            shapeRendering="crispEdges"
            className="block h-auto w-full"
          >
            <rect width={code.size} height={code.size} fill="#fff" />
            <path d={code.path} fill="#000" />
          </svg>
        </div>
        <p id={descriptionId} className="mt-4 max-w-[18rem] text-sm leading-relaxed text-foreground/75">
          Наведите камеру телефона на код — откроется чат в {target.label}.
        </p>
        <div className="mt-5 flex w-full flex-col gap-2">
          <Button href={target.href} target="_blank" rel="noopener noreferrer" size="md" data-qr-write>
            Написать в {target.label}
            <span className="sr-only"> (откроется в новой вкладке)</span>
          </Button>
          <Button variant="outline" size="md" onClick={() => ref.current?.close()}>
            Закрыть
          </Button>
        </div>
      </div>
    </dialog>
  );
}
