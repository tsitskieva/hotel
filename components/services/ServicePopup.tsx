"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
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
 */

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
  const { image } = popup;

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
            <div className="relative aspect-[16/10] max-h-[36dvh] w-full lg:aspect-auto lg:max-h-none lg:min-h-[28rem] lg:w-[46%] lg:shrink-0">
              <CoverImage image={image} sizes="(min-width: 1024px) 28rem, (min-width: 640px) 38rem, 100vw" />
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

            {popup.action === "contact" && (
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
