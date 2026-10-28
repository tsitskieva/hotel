"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import { bookingQueryString } from "@/lib/bookingDraft";
import { RoomsIntro } from "@/components/rooms-catalog/RoomsIntro";
import { RoomsSearch } from "@/components/rooms-catalog/RoomsSearch";
import { RoomsToolbar } from "@/components/rooms-catalog/RoomsToolbar";
import { RoomCatalogCard } from "@/components/rooms-catalog/RoomCatalogCard";
import { ShortlistBar } from "@/components/rooms-catalog/ShortlistBar";
import { useGuestCatalogView } from "@/components/rooms-catalog/useGuestCatalogView";
import { useRoomsShortlist } from "@/components/rooms-catalog/useRoomsShortlist";
import { HotelContactBlock } from "@/components/layout/ContactBlock";
import { Button } from "@/components/ui/Button";
import { recommendedOrder } from "@/lib/roomOrder";
import { effectiveCatalogView, type CatalogView } from "@/lib/roomsCatalogView";
import {
  DEFAULT_CATALOG_SORT,
  NO_CATALOG_FILTERS,
  applyCatalogFilters,
  hasActiveCatalogFilters,
  deriveCatalogFilterOptions,
  sortCatalog,
  type CatalogFilters,
  type CatalogSort,
} from "@/lib/roomsCatalog";

/**
 * Каталог /rooms: даты из короткой формы меняют только цену карточек (стоимость периода) и адрес
 * перехода в /booking. Занятость на даты каталог не проверяет (BookingProvider с
 * checkAvailability={false}): состав, порядок и вид карточек от неё не зависят, наличие проверяет
 * /booking. Состав выдачи — категории в продаже на момент загрузки страницы и применённые фильтры.
 *
 * Вид — «Список» или «Сетка» (lib/roomsCatalogView.ts): выбор гостя в этой вкладке, иначе начальный
 * вид (`defaultView`, его страница считает по настройке владельца и числу категорий каталога до
 * фильтров). Карточки в разметке одни; раскладку меняет `data-view` на списке и CSS от lg — ниже
 * lg всегда одна колонка, а выбор гостя остаётся в памяти вкладки. Вид не зависит от фильтров,
 * сортировки, дат и подборки.
 */
export function RoomsCatalog({ defaultView, viewScript }: { defaultView: CatalogView; viewScript?: ReactNode }) {
  const { checkIn, checkOut, nights, party } = useBooking();
  const guestView = useGuestCatalogView();
  const view = effectiveCatalogView(guestView.view, defaultView);

  // Применённые фильтры (по ним строится список) и сортировка. Черновик фильтров живёт в панели.
  // Ни то ни другое не хранится в адресе и браузере и на подборку не влияет.
  const [filters, setFilters] = useState<CatalogFilters>(NO_CATALOG_FILTERS);
  const [sort, setSort] = useState<CatalogSort>(DEFAULT_CATALOG_SORT);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);

  // Фильтры применены: фокус на заголовок результатов, рядом с которым число показанных категорий
  const focusResults = useCallback(() => {
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: false }));
  }, []);

  const { rooms } = useCatalog();
  const router = useRouter();
  const roomIds = useMemo(() => rooms.map((room) => room.id), [rooms]);
  const shortlist = useRoomsShortlist(roomIds);
  // Подборка восстановлена из вкладки — это не новость; озвучиваем только то, что гость сделал сам
  const [shortlistTouched, setShortlistTouched] = useState(false);

  // Список в панели подборки — по всему каталогу, а не по выдаче: скрытая фильтром категория
  // остаётся в подборке и видна в списке. Порядок — канонические «Рекомендуемые», как у группы
  // «Ваша подборка» на /booking, а не порядок нажатий и не выбранная сортировка
  const shortlistItems = recommendedOrder(rooms)
    .filter((room) => shortlist.ids.includes(room.id))
    .map((room) => ({ id: room.id, name: room.name }));

  // Убрана последняя категория или подборка очищена — панели не стало вместе с кнопкой, на которой
  // был фокус: он переходит на заголовок «Все номера», но страница остаётся где была — гость
  // мог чистить подборку глубоко в списке. Об опустевшей подборке скажет живая область панели
  const focusHeadingInPlace = () => {
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
  };
  const removeFromShortlist = (id: string) => {
    const emptied = shortlist.ids.length === 1 && shortlist.ids[0] === id;
    shortlist.remove(id);
    setShortlistTouched(true);
    if (emptied) focusHeadingInPlace();
  };
  const clearShortlist = () => {
    shortlist.clear();
    setShortlistTouched(true);
    focusHeadingInPlace();
  };

  // Варианты фильтров — по каталогу целиком, а не по текущей выдаче: применённый фильтр их не меняет
  const filterOptions = useMemo(() => deriveCatalogFilterOptions(rooms), [rooms]);

  // Порядок — только выбранная сортировка: деления на свободные и занятые нет
  const visibleRooms = useMemo(
    () => sortCatalog(applyCatalogFilters(rooms, filters), sort),
    [rooms, filters, sort]
  );

  const texts = siteConfig.roomsPage.catalog;

  const stay = { checkIn, checkOut, party };

  /* Один адрес для обоих входов в /booking — верхней формы и панели подборки: даты и гости из
     общего BookingProvider, подборка из useRoomsShortlist. Без дат тоже можно — /booking сам
     попросит их выбрать; поэтому параметры гостей уходят всегда, а даты — только парой. */
  const bookingHref = `/booking?${bookingQueryString(stay, null, shortlist.ids)}`;

  return (
    <>
      <RoomsIntro />

      <div className="px-6 md:px-12 pt-[var(--page-hero-gap)] pb-16 md:pb-24">
        <div className="max-w-[var(--container-width)] mx-auto">
          {/* Форма — отдельным блоком под фото плашки, без наложения, в оформлении формы Hero главной; ведёт в /booking с датами — вместе с подборкой, если она есть */}
          <RoomsSearch onSubmitSuccess={() => router.push(bookingHref)} />

          <div className="mt-12 md:mt-16">
            <RoomsToolbar
              rooms={rooms}
              options={filterOptions}
              filters={filters}
              onFiltersChange={setFilters}
              onFiltersApplied={focusResults}
              sort={sort}
              onSortChange={setSort}
              showSort={rooms.length >= 2}
              view={view}
              onViewChange={guestView.choose}
              shownCount={visibleRooms.length}
              headingRef={headingRef}
              filtersButtonRef={filtersButtonRef}
            />

            {visibleRooms.length > 0 ? (
              /* Список: карточки друг под другом. Сетка (только от lg): две колонки равной ширины, ряды
                 равны по высоте; единственная карточка занимает одну колонку и на всю ширину не растягивается.
                 data-view перед гидратацией мог выставить RoomsViewBootstrap — расхождение с сервером ожидаемо */
              <div
                data-rooms-list
                data-view={view}
                suppressHydrationWarning
                className="mt-6 md:mt-8 flex flex-col gap-5 md:gap-6 lg:data-[view=grid]:grid lg:data-[view=grid]:grid-cols-2"
              >
                {visibleRooms.map((room, index) => (
                  <RoomCatalogCard
                    key={room.id}
                    room={room}
                    priority={index === 0}
                    shortlisted={shortlist.ids.includes(room.id)}
                    onToggleShortlist={() => {
                      shortlist.toggle(room.id);
                      setShortlistTouched(true);
                    }}
                    href={withStay(`/rooms/${room.slug}`, stay)}
                    nights={nights}
                  />
                ))}
              </div>
            ) : (
              /* Применённые фильтры не оставили ни одной категории — бывает после снятия одной группы в
                 «Категории» (там ИЛИ). Два выхода: поправить фильтры в панели или сбросить их. Это
                 единственное место вне панели, где на телефоне есть «Сбросить все» */
              <div className="mt-6 rounded-2xl border border-black/10 px-5 py-6">
                <p role="status" className="font-medium">
                  {texts.emptyResult}
                </p>
                {hasActiveCatalogFilters(filters) && (
                  <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
                    {filterOptions.any && (
                      // Та же кнопка «Фильтры»: панель открывается с применёнными значениями
                      <Button size="sm" onClick={() => filtersButtonRef.current?.click()}>
                        {texts.editFilters}
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setFilters(NO_CATALOG_FILTERS);
                        focusResults();
                      }}
                      className="min-h-10 text-sm font-medium underline underline-offset-2 transition hover:text-accent-deep"
                    >
                      {texts.resetAll}
                    </button>
                  </div>
                )}
              </div>
            )}
            {/* Сразу за списком, вне условия: монтируется один раз, а не вместе со списком после сброса фильтров */}
            {viewScript}
          </div>

          {/* Общий блок связи: страница уже держит поля и контейнер (bare), положение и тексты прежние */}
          <HotelContactBlock {...siteConfig.contactBlocks.rooms} headingId="rooms-contact-heading" bare className="mt-12 md:mt-16" />
        </div>
      </div>

      <ShortlistBar
        items={shortlistItems}
        href={bookingHref}
        announce={shortlistTouched}
        onRemove={removeFromShortlist}
        onClear={clearShortlist}
      />
    </>
  );
}
