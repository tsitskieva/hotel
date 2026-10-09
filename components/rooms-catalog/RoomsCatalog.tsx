"use client";

import { useCallback, useMemo, useRef, useState } from "react";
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
import { useRoomsShortlist } from "@/components/rooms-catalog/useRoomsShortlist";
import { ContactCta } from "@/components/layout/ContactCta";
import { Button } from "@/components/ui/Button";
import { AvailabilityErrorNotice } from "@/components/rooms-catalog/CatalogNotices";
import { AllBusyNotice } from "@/components/booking/SearchNotices";
import { AnyNearestDates } from "@/components/booking/NearestDates";
import { searchOutcome } from "@/components/booking/roomReasons";
import { roomCatalogStatus } from "@/components/rooms-catalog/catalogFilters";
import { recommendedOrder } from "@/lib/roomOrder";
import {
  DEFAULT_CATALOG_SORT,
  NO_CATALOG_FILTERS,
  applyCatalogFilters,
  hasActiveCatalogFilters,
  catalogUnavailableIds,
  deriveCatalogFilterOptions,
  sortCatalog,
  type CatalogFilters,
  type CatalogSort,
} from "@/lib/roomsCatalog";

/**
 * Короткая форма каталога знает только даты, поэтому состав гостей здесь неизвестен: вместимость не
 * проверяется, статусы карточек и итог поиска — только по датам и занятости. Скрытое «1 взрослый» не
 * подставляется; число гостей появится вместе с отдельным фильтром каталога.
 */
const GUESTS_UNKNOWN = null;

export function RoomsCatalog() {
  const {
    checkIn,
    checkOut,
    nights,
    availability,
    retryAvailability,
    requestDateFocus,
    party,
  } = useBooking();

  // Применённые фильтры (по ним строится список) и сортировка. Черновик фильтров живёт в панели.
  // Ни то ни другое не хранится в адресе и браузере и на подборку не влияет.
  const [filters, setFilters] = useState<CatalogFilters>(NO_CATALOG_FILTERS);
  const [sort, setSort] = useState<CatalogSort>(DEFAULT_CATALOG_SORT);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);

  // Выбраны предложенные даты: кнопка исчезла вместе с причиной — фокус на заголовок результатов,
  // который сразу скажет, что теперь свободно
  const focusResults = useCallback(() => {
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: false }));
  }, []);

  const { rooms } = useCatalog();
  const router = useRouter();
  const roomIds = useMemo(() => rooms.map((room) => room.id), [rooms]);
  const shortlist = useRoomsShortlist(roomIds);
  // Подборка восстановлена из вкладки — это не новость; озвучиваем только то, что гость сделал сам
  const [shortlistTouched, setShortlistTouched] = useState(false);
  const hasDates = Boolean(checkIn && checkOut) && nights > 0;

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

  const statuses = useMemo(
    () =>
      new Map(
        rooms.map((room) => [room.id, roomCatalogStatus(room, { availability, hasDates, guests: GUESTS_UNKNOWN })])
      ),
    [rooms, availability, hasDates]
  );

  // Занятые и снятые с продажи уходят во вторую часть списка, но только когда наличие на даты
  // проверено: пока проверка идёт, не удалась или дат нет, список просто отсортирован
  const unavailableIds = useMemo(
    () => catalogUnavailableIds(hasDates, availability),
    [hasDates, availability]
  );
  const visibleRooms = useMemo(
    () => sortCatalog(applyCatalogFilters(rooms, filters), sort, unavailableIds),
    [rooms, filters, sort, unavailableIds]
  );

  // Итог поиска — по всем категориям, а не по отфильтрованным. Заголовок от него не зависит:
  // он называет раздел, а состояние проверки показывает строка дат и уведомления ниже
  const outcome = searchOutcome(rooms, { availability, guests: GUESTS_UNKNOWN, hasDates });
  const texts = siteConfig.roomsPage.catalog;
  // Итог для скринридера. «Всё занято» и ошибку озвучивают их уведомления (role="status") —
  // здесь для них пусто, чтобы итог не прозвучал дважды
  const announcement =
    outcome === "checking" ? texts.checkingAnnouncement : outcome === "available" ? texts.checkedAnnouncement : "";

  const stay = { checkIn, checkOut, party };

  /* Один адрес для обоих входов в /booking — верхней формы и панели подборки: даты и гости из
     общего BookingProvider, подборка из useRoomsShortlist. Без дат тоже можно — /booking сам
     попросит их выбрать; поэтому параметры гостей уходят всегда, а даты — только парой. */
  const bookingHref = `/booking?${bookingQueryString(stay, null, shortlist.ids)}`;

  // «Изменить даты» в уведомлении «всё занято»: полоса дат сама прокручивается к себе и ставит курсор в «Заезд»
  const focusSearch = useCallback(() => {
    requestDateFocus("rooms");
  }, [requestDateFocus]);

  return (
    <>
      <div className="px-6 md:px-12 pt-10 md:pt-14 pb-16 md:pb-24">
        <div className="max-w-[var(--container-width)] mx-auto">
          <RoomsIntro />

          <div className="mt-8 md:mt-10">
            {/* Форма проверяет даты как раньше и ведёт в /booking — вместе с подборкой, если она есть */}
            <RoomsSearch onSubmitSuccess={() => router.push(bookingHref)} />
          </div>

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
              shownCount={visibleRooms.length}
              checking={outcome === "checking"}
              announcement={announcement}
              headingRef={headingRef}
              filtersButtonRef={filtersButtonRef}
            />

            {hasDates && availability.status === "error" && (
              <div className="mt-5">
                <AvailabilityErrorNotice onRetry={retryAvailability} />
              </div>
            )}

            {outcome === "allBusy" && (
              <div className="mt-6">
                <AllBusyNotice checkIn={checkIn} checkOut={checkOut} onEditDates={focusSearch}>
                  <AnyNearestDates onPicked={focusResults} />
                </AllBusyNotice>
              </div>
            )}

            {visibleRooms.length > 0 ? (
              <div className="mt-6 md:mt-8 flex flex-col gap-5 md:gap-6">
                {visibleRooms.map((room, index) => (
                  <RoomCatalogCard
                    key={room.id}
                    room={room}
                    priority={index === 0}
                    status={statuses.get(room.id) ?? "idle"}
                    shortlisted={shortlist.ids.includes(room.id)}
                    onToggleShortlist={() => {
                      shortlist.toggle(room.id);
                      setShortlistTouched(true);
                    }}
                    href={withStay(`/rooms/${room.slug}`, stay)}
                    nights={nights}
                    checkIn={checkIn}
                    checkOut={checkOut}
                    // Предложенные даты сменили даты всего каталога: кнопки дат исчезли — фокус на итог
                    onDatesPicked={focusResults}
                    nearestNoteShown={outcome === "allBusy"}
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
          </div>

          <div className="mt-12 md:mt-16">
            <ContactCta block={siteConfig.roomsPage.help} />
          </div>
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
