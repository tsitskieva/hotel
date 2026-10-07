"use client";

import { useEffect, useMemo, useReducer, useRef } from "react";
import { siteConfig } from "@/config/site.config";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { withStay } from "@/components/booking/stayParams";
import { nightsBetween } from "@/lib/pricing";
import { FlowStepper } from "@/components/booking-flow/FlowStepper";
import { GuestsStep } from "@/components/booking-flow/GuestsStep";
import { RoomPickStep } from "@/components/booking-flow/RoomPickStep";
import { StayBar } from "@/components/booking-flow/StayBar";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { useStayAvailability } from "@/components/booking-flow/useStayAvailability";
import {
  bookingQueryString,
  draftReducer,
  initialDraft,
  type DraftContext,
  type DraftStay,
} from "@/lib/bookingDraft";

interface Props {
  rooms: BookingRoom[];
  initialStay: DraftStay;
  /** `room=<id>` из адреса, уже проверенный: категория есть в продаже */
  highlightRoomId: string | null;
  /** Подборка из каталога — только категории в продаже; в `rooms` они уже стоят первыми */
  shortlist: string[];
  /** `shortlist=` как пришёл (разобранный): возвращается в адрес как есть, чтобы смена дат ничего не теряла */
  shortlistParam: string[];
  /** Названия категорий подборки, снятых с продажи: о них — короткое уведомление */
  withdrawnShortlist: string[];
}

const flow = siteConfig.booking.flow;

/**
 * Страница заявки (задача 11, этап 4а): шаги «Номера» и «Гости». Состояние — черновик
 * `lib/bookingDraft.ts`: живёт в этой странице, в адресе только даты и гости. Всё, что решает
 * «можно или нельзя», решает черновик; здесь — связка с наличием с сервера, адресом и фокусом.
 */
export function BookingFlow({ rooms, initialStay, highlightRoomId, shortlist, shortlistParam, withdrawnShortlist }: Props) {
  const [draft, dispatch] = useReducer(draftReducer, initialStay, initialDraft);
  const { availability, retry } = useStayAvailability(draft.stay.checkIn, draft.stay.checkOut);

  const ctx = useMemo<DraftContext>(
    () => ({
      categories: rooms.map((room) => ({ id: room.id, capacity: room.capacity, units: room.unitsCount })),
      availability,
      maxRooms: siteConfig.booking.maxRoomsPerRequest,
    }),
    [rooms, availability]
  );

  const nights = draft.stay.checkIn && draft.stay.checkOut ? nightsBetween(draft.stay.checkIn, draft.stay.checkOut) : 0;

  // Гость пришёл со страницы номера: категория подсвечена и прокручена в фокус, счётчик остаётся 0
  useEffect(() => {
    if (!highlightRoomId) return;
    const card = document.getElementById(`booking-room-${highlightRoomId}`);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
  }, [highlightRoomId]);

  // Смена шага — фокус на заголовок нового шага: гость с клавиатуры или скринридера не остаётся
  // на кнопке, которой уже нет
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(draft.step);
  useEffect(() => {
    if (shownStep.current === draft.step) return;
    shownStep.current = draft.step;
    headingRef.current?.focus();
  }, [draft.step]);

  function applyStay(stay: DraftStay) {
    dispatch({ type: "setStay", stay });
    // Адрес следует за параметрами: перезагрузка и «скопировать ссылку» не теряют даты и гостей.
    // Без навигации Next — страница не перезапрашивается и черновик остаётся
    window.history.replaceState(window.history.state, "", `/booking?${bookingQueryString(stay, highlightRoomId, shortlistParam)}`);
  }

  const onRooms = draft.step === "rooms";
  const heading = onRooms ? flow.rooms.heading : flow.guests.heading;
  const intro = onRooms ? flow.rooms.intro : flow.guests.intro;

  return (
    <div className="px-6 pb-16 pt-10 md:px-12 md:pb-24 md:pt-14">
      <div className="mx-auto max-w-[var(--container-width)]">
        <Breadcrumbs items={[{ label: "Главная", href: withStay("/", draft.stay) }, { label: flow.eyebrow }]} />

        <div className="mt-6 md:mt-8 md:max-w-[640px]">
          <p className="mb-2 text-sm uppercase tracking-wide text-accent">{flow.eyebrow}</p>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="scroll-mt-[calc(var(--header-height)+16px)] text-3xl font-semibold leading-tight outline-none md:text-4xl"
          >
            {heading}
          </h1>
          <p className="mt-3 text-base text-foreground/70 md:text-lg">{intro}</p>
        </div>

        <div className="mt-8">
          <FlowStepper step={draft.step} onBackToRooms={() => dispatch({ type: "goToRooms" })} />
        </div>

        <div className="mt-6">
          {/* Пришли без дат (например, с подборкой из каталога) — сразу просим их выбрать */}
          <StayBar stay={draft.stay} onApply={applyStay} initiallyOpen={!initialStay.checkIn || !initialStay.checkOut} />
        </div>

        {onRooms ? (
          <RoomPickStep
            rooms={rooms}
            state={draft}
            ctx={ctx}
            nights={nights}
            highlightRoomId={highlightRoomId}
            shortlist={shortlist}
            withdrawnShortlist={withdrawnShortlist}
            onAdd={(roomId) => dispatch({ type: "addRoom", roomId, ctx })}
            onRemove={(roomId) => dispatch({ type: "removeRoom", roomId })}
            onRestore={() => dispatch({ type: "restoreRoom", ctx })}
            onDismissRemoved={() => dispatch({ type: "dismissRemoved" })}
            onRetry={retry}
            onNext={() => dispatch({ type: "goToGuests", ctx })}
          />
        ) : (
          <GuestsStep
            rooms={rooms}
            state={draft}
            ctx={ctx}
            onChange={(key, kind, delta) => dispatch({ type: "changeGuests", key, kind, delta, ctx })}
            onBackToRooms={() => dispatch({ type: "goToRooms" })}
          />
        )}
      </div>
    </div>
  );
}
