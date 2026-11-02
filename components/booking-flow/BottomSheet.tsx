"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnimatePresence, motion, useDragControls, useReducedMotion, type PanInfo } from "motion/react";

/** На сколько нужно потянуть вниз (px) или с какой скоростью, чтобы шторка закрылась */
const CLOSE_OFFSET = 96;
const CLOSE_VELOCITY = 500;

interface Props {
  open: boolean;
  onClose: () => void;
  /** Заголовок из разметки содержимого */
  labelledBy: string;
  /** Занимает почти весь экран (даты и гости); иначе — по содержимому */
  tall?: boolean;
  /** Куда вернуть фокус, если кнопки, открывшей шторку, больше нет */
  fallbackFocus?: RefObject<HTMLElement | null>;
  /** Шторка закрылась совсем: диалог закрыт, страница снова доступна, фокус возвращён. Раньше ставить фокус на странице бесполезно */
  onClosed?: () => void;
  children: ReactNode;
}

// Шторки живут одновременно: одна доигрывает закрытие, другая уже открыта. Блокировка общая, иначе первая снимет её под второй, а вторая навсегда вернёт чужое значение
let scrollLocks = 0;
let pageOverflow = "";

function lockPageScroll() {
  const root = document.documentElement;
  if (scrollLocks++ === 0) {
    pageOverflow = root.style.overflow;
    root.style.overflow = "hidden";
  }
}

function unlockPageScroll() {
  if (--scrollLocks === 0) document.documentElement.style.overflow = pageOverflow;
}

/**
 * Шторка снизу: панель дат и гостей на телефоне, «Ваша заявка» на телефоне и планшете. Нативный `<dialog>`, как у
 * `CatalogSheet`: фон инертен, фокус внутри, при закрытии фокус возвращается на кнопку. Поверх него — анимация: выезд и
 * уезд ~280 мс, затемнение плавно. Диалог живёт до конца анимации закрытия; Esc перехватывается, чтобы она успела пройти.
 * Закрывают Esc, касание фона и свайп вниз за ручку; кнопку «×» и кнопку действия рисует содержимое. Прокрутка страницы
 * заблокирована, пока шторка на экране. У диалога `overflow: clip`, а не `hidden` (`.booking-sheet-dialog`, браузеры без него остаются на `hidden`): `showModal` ставит фокус внутрь шторки, которая ещё
 * за краем, и браузер прокрутил бы диалог к фокусу, съев выезд.
 */
export function BottomSheet({ open, onClose, labelledBy, tall = false, fallbackFocus, onClosed, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const reduced = useReducedMotion();
  const drag = useDragControls();

  // Приём React «подстроить состояние под пропс»: шторка на экране, пока открыта или пока доигрывает закрытие
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);

  const closed = useRef(onClosed);
  useEffect(() => {
    closed.current = onClosed;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!present || !dialog) return;
    dialog.showModal();
    lockPageScroll();
    return () => {
      unlockPageScroll();
      if (dialog.open) dialog.close();
      // Кнопка, открывшая шторку, могла исчезнуть (другая шторка): браузеру вернуть фокус некуда
      requestAnimationFrame(() => {
        // Нужен именно элемент на момент закрытия
        // eslint-disable-next-line react-hooks/exhaustive-deps
        if (document.activeElement === document.body) fallbackFocus?.current?.focus();
        closed.current?.();
      });
    };
  }, [present, fallbackFocus]);

  if (!present) return null;

  function handleDragEnd(_event: unknown, info: PanInfo) {
    if (info.offset.y > CLOSE_OFFSET || info.velocity.y > CLOSE_VELOCITY) onClose();
  }

  const slide = reduced ? { duration: 0.12 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none booking-sheet-dialog w-full max-w-none bg-transparent p-0 text-foreground backdrop:bg-transparent"
    >
      <AnimatePresence initial onExitComplete={() => setPresent(false)}>
        {open && (
          <motion.div
            key="backdrop"
            aria-hidden
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0.12 : 0.22 }}
            className="absolute inset-0 bg-black/45"
          />
        )}
        {open && (
          <motion.div
            key="sheet"
            initial={reduced ? { opacity: 0 } : { y: "100%" }}
            animate={reduced ? { opacity: 1 } : { y: 0 }}
            exit={reduced ? { opacity: 0 } : { y: "100%" }}
            transition={slide}
            drag={reduced ? false : "y"}
            dragControls={drag}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.8 }}
            onDragEnd={handleDragEnd}
            className={`absolute inset-x-0 bottom-0 flex flex-col overflow-hidden rounded-t-[20px] bg-card shadow-2xl ${tall ? "h-[93dvh]" : "max-h-[86dvh]"}`}
          >
            {/* Ручка: только для пальца и мыши, с клавиатуры шторку закрывают Esc и «×» */}
            <div
              aria-hidden
              onPointerDown={(event) => drag.start(event)}
              className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center"
            >
              <span className="h-1 w-10 rounded-full bg-black/20" />
            </div>
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </dialog>
  );
}
