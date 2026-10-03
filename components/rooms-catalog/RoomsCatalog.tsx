"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { BookingDrawer } from "@/components/booking/BookingDrawer";
import { withStay } from "@/components/booking/stayParams";
import { RoomsIntro } from "@/components/rooms-catalog/RoomsIntro";
import { RoomsSearch } from "@/components/rooms-catalog/RoomsSearch";
import { RoomsStickyBar } from "@/components/rooms-catalog/RoomsStickyBar";
import { RoomsToolbar } from "@/components/rooms-catalog/RoomsToolbar";
import { RoomCatalogCard } from "@/components/rooms-catalog/RoomCatalogCard";
import { ContactCta } from "@/components/layout/ContactCta";
import { AvailabilityErrorNotice } from "@/components/rooms-catalog/CatalogNotices";
import { AllBusyNotice, NoneForGuestsNotice } from "@/components/booking/SearchNotices";
import { GroupStayNotice } from "@/components/booking/GroupStayNotice";
import { AnyNearestDates } from "@/components/booking/NearestDates";
import {
  freeSmallCapacity,
  maxRoomCapacity,
  outcomeHeading,
  roomsOnSale,
  searchOutcome,
} from "@/components/booking/roomReasons";
import {
  EMPTY_FILTERS,
  applyFilters,
  deriveCatalogControls,
  roomCatalogStatus,
  sortRooms,
  type CatalogFilters,
  type CatalogSort,
} from "@/components/rooms-catalog/catalogFilters";

/** Высота шапки живёт в CSS-переменной — читаем её, чтобы не дублировать число в JS. */
function headerHeight(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--header-height");
  return Number.parseInt(raw, 10) || 0;
}

export function RoomsCatalog() {
  const {
    checkIn,
    checkOut,
    nights,
    guests,
    selectedRoomId,
    setSelectedRoomId,
    setStep,
    step,
    resetBooking,
    availability,
    retryAvailability,
    requestDateFocus,
    adults,
    children,
  } = useBooking();

  const [filters, setFilters] = useState<CatalogFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<CatalogSort>("recommended");
  /** Не null, как только гость нажал «Выбрать номер» — до этого ни одна карточка не помечена */
  const [bookingStarted, setBookingStarted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchInView, setSearchInView] = useState(true);

  const searchRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Выбраны предложенные даты: кнопка исчезла вместе с причиной — фокус на заголовок результатов,
  // который сразу скажет, что теперь свободно
  const focusResults = useCallback(() => {
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: false }));
  }, []);

  /* Компактная строка появляется ровно тогда, когда полноразмерная форма ушла из зоны
     видимости под шапкой — отсюда отрицательный отступ сверху у наблюдателя. */
  useEffect(() => {
    const element = searchRef.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      ([entry]) => setSearchInView(entry.isIntersecting),
      { rootMargin: `-${headerHeight()}px 0px 0px 0px` }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { rooms } = useCatalog();
  const hasDates = Boolean(checkIn && checkOut) && nights > 0;

  const controls = useMemo(() => deriveCatalogControls(rooms), [rooms]);

  const statuses = useMemo(
    () =>
      new Map(
        rooms.map((room) => [room.id, roomCatalogStatus(room, { availability, hasDates, guests })])
      ),
    [rooms, availability, hasDates, guests]
  );

  // Снятые с продажи уходят в конец вместе с занятыми: выбрать их всё равно нельзя
  const unselectableIds = useMemo(
    () => [...availability.unavailableRoomIds, ...availability.withdrawnRoomIds],
    [availability.unavailableRoomIds, availability.withdrawnRoomIds]
  );
  const visibleRooms = useMemo(
    () => sortRooms(applyFilters(rooms, filters), sort, unselectableIds),
    [rooms, filters, sort, unselectableIds]
  );

  // Итог поиска — по всем категориям, а не по отфильтрованным: заголовок называет причину,
  // а пустой результат фильтров объясняет отдельное сообщение ниже
  const outcome = searchOutcome(rooms, { availability, guests, hasDates });
  const heading =
    outcome === "checking" ? "Проверяем доступность" : (outcomeHeading(outcome, guests) ?? "Все номера");

  const stay = { checkIn, checkOut, adults, children };

  const focusSearch = useCallback(() => {
    // Полоса дат сама прокручивается к себе и ставит курсор в «Заезд».
    requestDateFocus("rooms");
  }, [requestDateFocus]);

  const focusGuests = useCallback(() => {
    requestDateFocus("rooms", "guests");
  }, [requestDateFocus]);

  const scrollToResults = useCallback(() => {
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  function handleSelect(roomId: string) {
    setSelectedRoomId(roomId);
    setStep("rooms");
    setBookingStarted(true);
    setDrawerOpen(true);
  }

  function handleDrawerClose() {
    setDrawerOpen(false);
    /* Бронь оформлена: если оставить шаг «success», повторное открытие панели покажет
       чужое подтверждение вместо формы. Сбрасываем поиск — дальше начинается новый. */
    if (step === "success") {
      setBookingStarted(false);
      resetBooking();
    }
  }

  /* Заголовок панели берём из провайдера, а не из локального состояния: если выбранный номер
     окажется занят, BookingWidget сам переключит выбор на свободный — название должно
     следовать за тем, что реально будет забронировано. */
  const activeRoom = rooms.find((room) => room.id === selectedRoomId) ?? null;
  const markedRoomId = bookingStarted ? selectedRoomId : null;

  return (
    <>
      <RoomsStickyBar visible={!searchInView} onEdit={focusSearch} />

      <div className="px-6 md:px-12 pt-10 md:pt-14 pb-16 md:pb-24">
        <div className="max-w-[var(--container-width)] mx-auto">
          <RoomsIntro />

          <div ref={searchRef} className="mt-8 md:mt-10">
            <RoomsSearch onSubmitSuccess={scrollToResults} />
          </div>

          {/* Запас сверху = шапка + компактная строка поиска: к моменту прокрутки к результатам
              форма уже ушла из вида, и строка встанет ровно на этот запас. */}
          <div
            ref={resultsRef}
            className="mt-12 md:mt-16 scroll-mt-[calc(var(--header-height)+72px)]"
          >
            <RoomsToolbar
              controls={controls}
              filters={filters}
              onFiltersChange={setFilters}
              sort={sort}
              onSortChange={setSort}
              shownCount={visibleRooms.length}
              heading={heading}
              headingRef={headingRef}
            />

            {hasDates && availability.status === "error" && (
              <div className="mt-5">
                <AvailabilityErrorNotice onRetry={retryAvailability} />
              </div>
            )}

            {outcome === "group" && (
              <div className="mt-6">
                <GroupStayNotice
                  guests={guests}
                  capacity={maxRoomCapacity(roomsOnSale(rooms, availability))}
                  showHeading={false}
                  onChangeGuests={focusGuests}
                />
              </div>
            )}

            {outcome === "allBusy" && (
              <div className="mt-6">
                <AllBusyNotice checkIn={checkIn} checkOut={checkOut} onEditDates={focusSearch}>
                  <AnyNearestDates onPicked={focusResults} />
                </AllBusyNotice>
              </div>
            )}

            {outcome === "noneForGuests" && checkIn && checkOut && (
              <div className="mt-6">
                <NoneForGuestsNotice
                  checkIn={checkIn}
                  checkOut={checkOut}
                  guests={guests}
                  smallCapacity={freeSmallCapacity(rooms, availability, guests)}
                  onEditDates={focusSearch}
                  onEditGuests={focusGuests}
                >
                  <AnyNearestDates onPicked={focusResults} />
                </NoneForGuestsNotice>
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
                    selected={markedRoomId === room.id}
                    href={withStay(`/rooms/${room.slug}`, stay)}
                    nights={nights}
                    guests={guests}
                    checkIn={checkIn}
                    checkOut={checkOut}
                    onSelect={() => handleSelect(room.id)}
                    onEditDates={focusSearch}
                    onEditGuests={focusGuests}
                    // Даты у карточки выбирают и этот номер: панель заявки открывается с новыми датами
                    onDatesPicked={() => handleSelect(room.id)}
                    nearestNoteShown={outcome === "allBusy" || outcome === "noneForGuests"}
                  />
                ))}
              </div>
            ) : (
              <div className="mt-6 rounded-2xl border border-black/10 px-5 py-6" role="status">
                <p className="font-medium">Под выбранные фильтры ничего не подошло</p>
                <button
                  type="button"
                  onClick={() => setFilters(EMPTY_FILTERS)}
                  className="mt-2 text-sm text-accent font-medium hover:brightness-110 transition"
                >
                  Сбросить фильтры
                </button>
              </div>
            )}
          </div>

          <div className="mt-12 md:mt-16">
            <ContactCta block={siteConfig.roomsPage.help} />
          </div>
        </div>
      </div>

      <BookingDrawer
        open={drawerOpen}
        onClose={handleDrawerClose}
        roomName={activeRoom?.name ?? ""}
      />
    </>
  );
}
