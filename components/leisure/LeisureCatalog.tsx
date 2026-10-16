"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LeisureCard } from "@/components/leisure/LeisureCard";
import { LeisureChips } from "@/components/leisure/LeisureChips";
import { LeisureMapSection } from "@/components/leisure/LeisureMapSection";
import { useLeisurePopup } from "@/components/leisure/LeisurePopup";
import { Button } from "@/components/ui/Button";
import { mappablePlaces, placesInCategory, showLeisureFilter, splitCatalog, visibleLeisureCategories } from "@/lib/leisureView";
import type { LeisureCategoryKey, LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

/**
 * Каталог «Чем заняться»: фильтр категорий, сетка объектов с раскрытием и карта впечатлений. Состав сетки и маркеры карты
 * берутся из одного выбора категории: «Все» — каждый объект один раз, категория — объекты, где она основная или
 * дополнительная; порядок — порядок каталога. В каждой выборке до шести объектов показываются все; больше — первые шесть и
 * «Показать ещё» (раскрывает остальные, кнопка становится «Скрыть»); смена фильтра сворачивает список. Раскрытие на карту не
 * влияет: маркеры строятся по всей выборке, включая спрятанные объекты.
 * Карты нет, если нет ключа тайлов (map.enabled = false) или в выборке нет внешних объектов с координатами.
 */
export function LeisureCatalog({
  views,
  texts,
  map,
}: {
  views: LeisurePlaceView[];
  texts: LeisurePageTexts;
  map: { enabled: boolean; apiKey: string; hotelPoint: { lat: number; lng: number } | null; hotelLabel: string };
}) {
  const [category, setCategory] = useState<LeisureCategoryKey | null>(null);
  const [expanded, setExpanded] = useState(false);
  const popup = useLeisurePopup();
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const collapsedByUser = useRef(false);

  const categories = visibleLeisureCategories(views);
  const filtered = placesInCategory(views, category);
  const { shown, canToggle } = splitCatalog(filtered, expanded);
  const onMap = map.enabled ? mappablePlaces(filtered) : [];

  // После «Скрыть» исчезнувший контент не должен оставлять пользователя ниже списка: кнопка возвращается в окно, фокус на ней
  useEffect(() => {
    if (expanded || !collapsedByUser.current) return;
    collapsedByUser.current = false;
    toggle.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [expanded]);

  function selectCategory(key: LeisureCategoryKey | null) {
    setCategory(key);
    setExpanded(false);
  }

  return (
    <div className="mx-auto max-w-[var(--container-width)]">
      {showLeisureFilter(categories) && (
        <LeisureChips categories={categories} selected={category} allLabel={texts.filters.allLabel} ariaLabel={texts.filters.ariaLabel} onSelect={selectCategory} />
      )}

      <ul id={listId} className={`grid gap-5 sm:grid-cols-2 lg:grid-cols-3 ${showLeisureFilter(categories) ? "mt-6" : ""}`}>
        {shown.map((place, index) => (
          <li key={place.id} className="min-w-0">
            {/* Первая карточка рядом с первым экраном: грузится сразу */}
            <LeisureCard place={place} onOpen={popup.open} eager={index === 0} />
          </li>
        ))}
      </ul>

      {canToggle && (
        <div className="mt-8 flex justify-center">
          <Button
            ref={toggle}
            variant="outline"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => {
              collapsedByUser.current = expanded;
              setExpanded(!expanded);
            }}
          >
            {expanded ? texts.filters.showLess : texts.filters.showMore}
          </Button>
        </div>
      )}

      {onMap.length > 0 && (
        <section aria-labelledby="leisure-map-heading" className="mt-14 md:mt-20">
          <h2 id="leisure-map-heading" className="text-2xl font-semibold md:text-3xl">
            {texts.map.heading}
          </h2>
          <p className="mb-5 mt-2 max-w-xl text-foreground/70">{texts.map.subheading}</p>
          <LeisureMapSection apiKey={map.apiKey} places={onMap} hotelPoint={map.hotelPoint} hotelLabel={map.hotelLabel} texts={texts.map} popupLabels={texts.popup} />
        </section>
      )}
    </div>
  );
}
