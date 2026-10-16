"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { Button } from "@/components/ui/Button";
import { CoverImage } from "@/components/layout/CoverImage";
import { serviceFactIcons } from "@/components/services/ServiceIcons";
import type { ServicePopup as ServicePopupData } from "@/lib/showcase";
import type { ServicesPageSection, ServiceStatus } from "@/types";

/**
 * Окно подробностей услуги на странице «Услуги» (шаг C6) — одно на страницу, общее для ключевых
 * карточек и строк списка «Ещё для вашего комфорта». Открывает его элемент услуги через
 * useServicePopup().open; одновременно открыто не больше одного окна.
 *
 * Нативный `<dialog>` в модальном режиме, как лист фильтров каталога (CatalogSheet): затемнение,
 * inert фона, фокус внутри и Escape даёт браузер; прокрутка страницы заблокирована, пока окно
 * открыто, и её положение не меняется. Закрывают «×», Escape и нажатие на затемнение; после
 * закрытия фокус возвращается на тот элемент, который окно открыл. Адрес страницы не меняется.
 *
 * На широком экране — окно по центру (с фото на lg — фото слева, текст справа), уже `sm` — лист
 * снизу, как у удобств номера. Длинный текст прокручивается внутри окна, «×» остаётся на месте.
 *
 * Фото: показывается весь список услуги в порядке владельца, при каждом открытии — с первого.
 * Если фото больше одного, в области фото появляются «Предыдущее/Следующее» (на границе нужная
 * кнопка неактивна, список не зациклен), счётчик «1 / 3» и на телефоне горизонтальный свайп; область
 * фото, пропорции и вертикальная прокрутка окна те же. Переключение окно не закрывает. Нет автосмены,
 * миниатюр и увеличения.
 */

/** Подписи листания по умолчанию; конфиг клиента может переопределить (types: ServicesPageSection.popup) */
const GALLERY_LABELS = {
  previous: "Предыдущее фото",
  next: "Следующее фото",
  position: "Фото {current} из {total}",
};

/** Свайп: от этого сдвига по горизонтали и только если он заметно больше вертикального */
const SWIPE_MIN_PX = 40;
const SWIPE_AXIS_RATIO = 1.5;

type PopupLabels = ServicesPageSection["popup"];

interface PopupContext {
  open: (popup: ServicePopupData, opener: HTMLElement) => void;
  labels: PopupLabels;
}

const Context = createContext<PopupContext | null>(null);

export function useServicePopup(): PopupContext {
  const value = useContext(Context);
  if (!value) throw new Error("useServicePopup вне ServicePopupProvider");
  return value;
}

export function ServicePopupProvider({
  labels,
  statusLabels,
  children,
}: {
  labels: PopupLabels;
  statusLabels: Record<ServiceStatus, string>;
  children: React.ReactNode;
}) {
  const [current, setCurrent] = useState<{ popup: ServicePopupData; opener: HTMLElement } | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Пока одно окно открыто, фон inert — второе открыть нельзя; проверка на всякий случай
  const open = useCallback((popup: ServicePopupData, element: HTMLElement) => {
    if (opener.current) return;
    opener.current = element;
    setCurrent({ popup, opener: element });
  }, []);

  const close = useCallback(() => {
    const element = opener.current;
    opener.current = null;
    setCurrent(null);
    // Фокус — на элемент, который открыл окно, когда диалог уже ушёл из top layer
    if (element) requestAnimationFrame(() => element.focus({ preventScroll: true }));
  }, []);

  return (
    <Context.Provider value={{ open, labels }}>
      {children}
      {current && (
        <ServicePopupDialog
          popup={current.popup}
          statusLabel={current.popup.status ? statusLabels[current.popup.status] : undefined}
          labels={labels}
          onClose={close}
        />
      )}
    </Context.Provider>
  );
}

/** Кнопки листания фото: круглые, как «×»; на границе списка — приглушены и неактивны */
const GALLERY_BUTTON =
  "absolute top-1/2 z-10 inline-flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-background/90 text-2xl leading-none shadow-sm transition " +
  "hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40 disabled:hover:bg-background/90";

/** Высота окна: не больше экрана с полями и не больше «страницы» */
const MAX_HEIGHT = "max-h-[min(88dvh,46rem)] max-sm:max-h-[92dvh]";

function ServicePopupDialog({
  popup,
  statusLabel,
  labels,
  onClose,
}: {
  popup: ServicePopupData;
  statusLabel?: string;
  labels: PopupLabels;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Весь список в порядке владельца; старый вид данных (только обложка) тоже понятен
  const photos = popup.images.length > 0 ? popup.images : popup.image ? [popup.image] : [];
  const [index, setIndex] = useState(0);
  const last = photos.length - 1;
  const position = Math.min(index, Math.max(last, 0));
  const image = photos[position];
  const gallery = photos.length > 1;
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const previousLabel = labels.previousPhotoLabel ?? GALLERY_LABELS.previous;
  const nextLabel = labels.nextPhotoLabel ?? GALLERY_LABELS.next;
  const positionLabel = (labels.photoPositionLabel ?? GALLERY_LABELS.position)
    .replace("{current}", String(position + 1))
    .replace("{total}", String(photos.length));

  /** Шаг по списку без зацикливания. Нажатая кнопка на границе становится неактивной — фокус переходит к соседней */
  function step(delta: -1 | 1) {
    const next = position + delta;
    if (next < 0 || next > last) return;
    if (delta < 0 && next === 0) nextButton.current?.focus();
    if (delta > 0 && next === last) previousButton.current?.focus();
    setIndex(next);
  }

  // Свайп только пальцем/пером; вертикальный жест забирает браузер (touch-pan-y) и присылает pointercancel
  function swipeStart(event: PointerEvent) {
    if (!gallery || event.pointerType === "mouse") return;
    swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  }
  function swipeEnd(event: PointerEvent) {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO) step(dx < 0 ? 1 : -1);
  }

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя.
    // Закрывать окно при очистке тоже нельзя: событие close сняло бы его. Убранный из разметки
    // диалог сам уходит из top layer
    if (!dialog.open) dialog.showModal();
    // Прокрутка страницы заблокирована, положение сохраняется (scrollTop не меняется)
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
      className={`service-popup m-auto overflow-hidden rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50
        ${image ? "w-[min(60rem,calc(100vw-3rem))]" : "w-[min(38rem,calc(100vw-3rem))]"} ${MAX_HEIGHT}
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

        {/* Ниже lg прокручивается всё окно; на lg с фото — только текстовая колонка */}
        <div className={`min-h-0 overflow-y-auto overscroll-contain ${image ? "lg:flex lg:overflow-hidden" : ""}`}>
          {image && (
            // Фото над текстом не выше трети экрана — иначе на планшете текст уходит под сгиб
            <div
              onPointerDown={swipeStart}
              onPointerUp={swipeEnd}
              onPointerCancel={() => (swipe.current = null)}
              className={`relative aspect-[16/10] max-h-[36dvh] w-full lg:aspect-auto lg:max-h-none lg:min-h-[28rem] lg:w-[46%] lg:shrink-0 ${gallery ? "touch-pan-y" : ""}`}
            >
              {/* key: у каждого фото своё состояние загрузки — упавшее не должно заслонять следующее */}
              <CoverImage key={image.src} image={image} sizes="(min-width: 1024px) 28rem, (min-width: 640px) 38rem, 100vw" />
              {gallery && (
                <>
                  <button
                    ref={previousButton}
                    type="button"
                    onClick={() => step(-1)}
                    disabled={position === 0}
                    aria-label={previousLabel}
                    className={GALLERY_BUTTON + " left-3"}
                  >
                    <span aria-hidden>‹</span>
                  </button>
                  <button
                    ref={nextButton}
                    type="button"
                    onClick={() => step(1)}
                    disabled={position === last}
                    aria-label={nextLabel}
                    className={GALLERY_BUTTON + " right-3"}
                  >
                    <span aria-hidden>›</span>
                  </button>
                  <span
                    aria-hidden
                    className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs font-medium tabular-nums text-white"
                  >
                    {position + 1} / {photos.length}
                  </span>
                  {/* Положение для чтения с экрана: объявляется при каждой смене фото */}
                  <p role="status" className="sr-only">
                    {positionLabel}
                  </p>
                </>
              )}
            </div>
          )}

          <div
            // Внизу листа на телефоне — отступ от системной полосы жестов
            className={`px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 sm:px-8 sm:pb-8 ${image ? "sm:pt-7 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:px-10 lg:pt-10" : "pt-1 sm:pt-8"}`}
          >
            {statusLabel && (
              <span className="mb-4 inline-block rounded-full bg-card px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-accent-deep">
                {statusLabel}
              </span>
            )}
            {/* Отступ справа под «×» в углу, пока он над текстом */}
            <h2
              id={titleId}
              className={`text-2xl font-semibold leading-snug text-balance break-words sm:text-[28px] ${image ? "lg:pr-10" : "sm:pr-12"}`}
            >
              {popup.title}
            </h2>
            <p className="mt-4 whitespace-pre-line break-words text-base leading-relaxed opacity-80">{popup.description}</p>

            {/* Все факты услуги — по порядку владельца, каждый своей строкой: иконка, подпись типа, значение */}
            {popup.facts.length > 0 && (
              <ul className="mt-6 flex flex-col gap-4 border-t border-foreground/10 pt-6">
                {popup.facts.map((fact) => {
                  const Icon = serviceFactIcons[fact.icon];
                  return (
                    <li key={fact.key} className="flex min-w-0 items-start gap-3">
                      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                      <div className="min-w-0">
                        <p className="text-xs uppercase tracking-wide opacity-60">{fact.label}</p>
                        <p className={`mt-0.5 break-words text-[15px] leading-snug ${fact.key === "price" ? "font-semibold" : ""}`}>{fact.value}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {popup.action === "contact" && labels.contactHref && (
              <div className="mt-8">
                <Button href={labels.contactHref} className="w-full sm:w-auto">
                  {labels.contactLabel}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
