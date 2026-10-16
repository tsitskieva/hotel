"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { LeisureDetails } from "@/components/leisure/LeisureDetails";
import { LeisureMap } from "@/components/leisure/LeisureMap";
import { LeisureMapPreview } from "@/components/leisure/LeisureMapPreview";
import { useLeisurePopup } from "@/components/leisure/LeisurePopup";
import { useIsDesktop } from "@/components/leisure/useIsDesktop";
import { Button } from "@/components/ui/Button";
import type { LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

interface Props {
  apiKey: string;
  places: LeisurePlaceView[];
  hotelPoint: { lat: number; lng: number } | null;
  hotelLabel: string;
  texts: LeisurePageTexts["map"];
  popupLabels: LeisurePageTexts["popup"];
}

/**
 * Раздел с картой. Широкий экран — карта в странице; «Подробнее» открывает общее окно подробностей (у объекта со связанной
 * страницей — переход на неё определяет карточка, плашка всегда открывает окно). Телефон — компактное превью настоящей карты
 * и кнопка «Открыть карту»: она открывает полноценную карту на весь экран с закрытием; подробности места показываются там же
 * вторым экраном («Назад к карте» возвращает к той же карте — выбранный объект и положение сохраняются), без вложенных
 * модальных окон. Экземпляр полной карты один: либо в странице, либо в диалоге; превью на время диалога снимается.
 * Не отвечают тайлы или не загрузился Leaflet — вместо карты сообщение, кнопки нет; каталог рядом работает.
 */
export function LeisureMapSection({ apiKey, places, hotelPoint, hotelLabel, texts, popupLabels }: Props) {
  const isDesktop = useIsDesktop();
  const popup = useLeisurePopup();
  const [open, setOpen] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const markUnavailable = useCallback(() => setUnavailable(true), []);

  // Окно с картой не переживает переход на широкий экран: там карта живёт в странице
  if (isDesktop && open) setOpen(false);

  if (unavailable) {
    return (
      <p role="status" className="rounded-2xl bg-accent-soft/50 px-5 py-4 text-sm text-foreground/80">
        {texts.unavailable}
      </p>
    );
  }

  return (
    <div>
      {/* Нейтральная высота до того, как стало известно, какой вид нужен: страница не прыгает */}
      {isDesktop === null && <div aria-hidden className="h-52 md:h-[28rem]" />}

      {isDesktop === true && (
        <div className="relative h-[26rem] overflow-hidden rounded-[28px] bg-accent-soft/30 lg:h-[30rem]">
          <LeisureMap apiKey={apiKey} places={places} hotelPoint={hotelPoint} hotelLabel={hotelLabel} texts={texts} mode="page" onDetails={popup.open} onUnavailable={markUnavailable} />
        </div>
      )}

      {isDesktop === false && (
        <div className="flex flex-col gap-3">
          <LeisureMapPreview apiKey={apiKey} places={places} hotelPoint={hotelPoint} hotelLabel={hotelLabel} texts={texts} paused={open} onUnavailable={markUnavailable} />
          <Button ref={opener} variant="outline" onClick={() => setOpen(true)} className="w-full gap-3">
            {texts.openLabel}
            <span aria-hidden>→</span>
          </Button>
          {open && (
            <LeisureMapDialog
              apiKey={apiKey}
              places={places}
              hotelPoint={hotelPoint}
              hotelLabel={hotelLabel}
              texts={texts}
              popupLabels={popupLabels}
              onClose={() => {
                setOpen(false);
                requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LeisureMapDialog({
  apiKey,
  places,
  hotelPoint,
  hotelLabel,
  texts,
  popupLabels,
  onClose,
}: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mapTitleId = useId();
  const detailsTitleId = useId();
  const [details, setDetails] = useState<LeisurePlaceView | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    // Прокрутка страницы заблокирована, пока карта открыта; прежнее значение возвращается при закрытии
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  // Подробности открылись — фокус на их заголовок (кнопка плашки ушла вместе с экраном карты)
  useEffect(() => {
    if (details) headingRef.current?.focus({ preventScroll: true });
  }, [details]);

  function backToMap() {
    setDetails(null);
    // Экран карты снова виден — фокус на кнопку плашки того же объекта
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>("[data-leisure-plate-button]")?.focus({ preventScroll: true }));
  }

  const iconButton =
    "inline-flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-full px-3 text-base transition hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent";

  return (
    <dialog
      ref={ref}
      aria-labelledby={details ? detailsTitleId : mapTitleId}
      onClose={onClose}
      // Escape на экране подробностей возвращает к карте, а не закрывает всё
      onCancel={(event) => {
        if (details) {
          event.preventDefault();
          backToMap();
        }
      }}
      className="m-0 h-dvh max-h-none w-dvw max-w-none bg-background p-0 text-foreground backdrop:bg-black/50"
    >
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-foreground/10 px-2 py-1.5">
          {details ? (
            <button type="button" onClick={backToMap} className={iconButton}>
              <span aria-hidden className="mr-1.5">←</span>
              {texts.backLabel}
            </button>
          ) : (
            <h2 id={mapTitleId} className="px-3 text-lg font-semibold">
              {texts.heading}
            </h2>
          )}
          <button type="button" onClick={() => ref.current?.close()} aria-label={texts.closeLabel} className={`${iconButton} text-2xl leading-none`}>
            <span aria-hidden>×</span>
          </button>
        </div>

        {/* Карта не размонтируется на экране подробностей, а только скрывается: выбранный объект и положение
            сохраняются; скрытый контейнер (0×0) пересчёта размера не вызывает (LeisureLeafletMap) */}
        <div className={`relative min-h-0 flex-1 ${details ? "hidden" : ""}`}>
          <LeisureMap apiKey={apiKey} places={places} hotelPoint={hotelPoint} hotelLabel={hotelLabel} texts={texts} mode="dialog" onDetails={(place) => setDetails(place)} />
        </div>

        {details && <LeisureDetails key={details.id} place={details} labels={popupLabels} titleId={detailsTitleId} split={false} headingRef={headingRef} />}
      </div>
    </dialog>
  );
}
