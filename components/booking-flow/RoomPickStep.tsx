"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { HotelContactText } from "@/components/booking/HotelContactText";
import { formatDateRange, formatPrice, guestsGenitiveLabel, nightsLabel } from "@/components/booking/formatting";
import { withStay } from "@/components/booking/stayParams";
import { inactiveTone, outlineTone, primaryTone } from "@/components/booking-flow/buttonTones";
import { PlacementBanner } from "@/components/booking-flow/PlacementBanner";
import { RoomGuestsBlock } from "@/components/booking-flow/RoomGuestsBlock";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { addBlockLabel, bannerText, datesRejectedText } from "@/components/booking-flow/flowTexts";
import { RoomCard as RoomCardCore } from "@/components/room-card/RoomCard";
import { GridViewIcon, ListViewIcon } from "@/components/rooms-catalog/RoomsViewSwitch";
import {
  addBlock,
  canAddAny,
  countOf,
  everythingBusy,
  exceedsOnlineLimit,
  freeOf,
  guestsNeeded,
  largestRoomCapacity,
  placementBannerVisible,
  type DraftContext,
  type DraftState,
  type PlacementStatus,
} from "@/lib/bookingDraft";
import { suggestRooms } from "@/lib/bookingSuggestion";
import { calculateRoomTotal } from "@/lib/pricing";
import type { CatalogView } from "@/lib/roomsCatalogView";
import { availabilityCapsule, type RoomCardCapsule } from "@/lib/roomCardSpecs";

export const PLACEMENT_BANNER_ID = "booking-placement-banner";
export const ROOMS_LIST_ID = "booking-rooms-list";
export const AVAILABILITY_NOTICE_ID = "booking-availability-notice";
const ROOMS_HEADING_ID = "booking-rooms-heading";

/** Элемент с фокусом исчез вместе с действием: фокус не падает в начало страницы. После отрисовки: цели может ещё не быть */
function focusLater(find: () => HTMLElement | null | undefined) {
  requestAnimationFrame(() => find()?.focus());
}

interface Props {
  rooms: BookingRoom[];
  state: DraftState;
  ctx: DraftContext;
  status: PlacementStatus;
  nights: number;
  /** Категория, с которой гость пришёл со страницы номера (`room=<id>`) */
  highlightRoomId: string | null;
  /** Подборка из каталога: в `rooms` эти категории уже стоят первыми */
  shortlist: readonly string[];
  /** Названия категорий подборки, снятых с продажи */
  withdrawnShortlist: readonly string[];
  view: CatalogView;
  onViewChange: (view: CatalogView) => void;
  /** Гость нажал «Продолжить», когда не всё готово: плашка выделяется */
  attention: boolean;
  attentionNonce: number;
  continueLabel: string;
  onContinue: () => void;
  onAdd: (roomId: string) => void;
  onAddRooms: (roomIds: readonly string[]) => void;
  onRemove: (roomId: string, key?: string) => void;
  onChangeGuests: (key: string, kind: "adults" | "children", delta: 1 | -1) => void;
  onChangeDates: () => void;
  onRetry: () => void;
  /** Страница контактов, если она доступна гостю */
  contactsHref: string | null;
}

const flow = siteConfig.booking.flow;

/** Состояние наличия над списком: проверка, сбой, отказ по датам. Нейтральное, не конфликт */
function AvailabilityNotice({ ctx, onRetry }: { ctx: DraftContext; onRetry: () => void }) {
  const { availability } = ctx;
  if (availability.status === "ready" || availability.status === "idle") return null;

  let content: ReactNode;
  if (availability.status === "loading") content = flow.availability.checking;
  else if (availability.status === "rejected") content = datesRejectedText(availability.error);
  else content = flow.availability.failed;

  return (
    <div id={AVAILABILITY_NOTICE_ID} role="status" className="mt-4 flex scroll-mt-[calc(var(--header-height)+16px)] flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-3 text-sm">
      <p className={availability.status === "rejected" || availability.status === "error" ? "font-medium" : ""}>{content}</p>
      {availability.status === "error" && (
        <Button
          size="sm"
          variant="outline"
          className={outlineTone}
          onClick={() => {
            onRetry();
            focusLater(() => document.getElementById(ROOMS_HEADING_ID));
          }}
        >
          {flow.availability.retry}
        </Button>
      )}
    </div>
  );
}

/** Выбор нельзя собрать из свободных номеров: заняты все или компания больше, чем помещается в заявку */
function GroupNotes({
  state,
  ctx,
  hasSuggestion,
  contactsHref,
  onChangeDates,
}: {
  state: DraftState;
  ctx: DraftContext;
  hasSuggestion: boolean;
  contactsHref: string | null;
  onChangeDates: () => void;
}) {
  const need = guestsNeeded(state.stay);
  const ready = ctx.availability.status === "ready";

  const noCategories = ctx.categories.length === 0;
  if (noCategories || (everythingBusy(ctx) && state.rooms.length === 0)) {
    return (
      <div role="status" className="mt-4 rounded-2xl border border-black/10 bg-card px-5 py-4 text-sm">
        <p>
          <HotelContactText text={noCategories ? flow.summary.noCategories : flow.summary.allBusy} />
        </p>
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
          {!noCategories && (
            <Button size="sm" variant="outline" className={outlineTone} onClick={onChangeDates}>
              {flow.summary.changeDates}
            </Button>
          )}
          {contactsHref && (
            <Button size="sm" variant="outline" className={outlineTone} href={contactsHref}>
              {flow.summary.contactHotel}
            </Button>
          )}
        </div>
      </div>
    );
  }
  if (need !== null && exceedsOnlineLimit(ctx, need)) {
    return (
      <p role="status" className="mt-4 rounded-2xl border border-black/10 bg-card px-5 py-3 text-sm">
        <HotelContactText text={flow.summary.groupTooBig({ guestsLabel: guestsGenitiveLabel(need), max: ctx.maxRooms })} />
      </p>
    );
  }
  if (ready && state.rooms.length === 0 && !hasSuggestion && need !== null && need > largestRoomCapacity(ctx)) {
    return (
      <p role="status" className="mt-4 rounded-2xl border border-black/10 bg-card px-5 py-3 text-sm">
        <HotelContactText text={flow.summary.cannotAddMore} />
      </p>
    );
  }
  return null;
}

/** Переключатель вида: от 768 px; ниже всегда одна колонка, выбор при этом не теряется */
function ViewSwitch({ value, onChange }: { value: CatalogView; onChange: (view: CatalogView) => void }) {
  const texts = flow.placement.view;
  const items = [
    { view: "list" as const, label: texts.list, Icon: ListViewIcon },
    { view: "grid" as const, label: texts.grid, Icon: GridViewIcon },
  ];
  return (
    <div role="group" aria-label={texts.label} className="hidden shrink-0 items-center gap-0.5 rounded-xl bg-black/[0.05] p-1 md:inline-flex">
      {items.map(({ view, label, Icon }) => (
        <button
          key={view}
          type="button"
          aria-pressed={value === view}
          onClick={() => onChange(view)}
          className={`inline-flex min-h-10 items-center gap-1.5 rounded-[9px] px-3.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            value === view ? "bg-card text-foreground shadow-sm" : "text-foreground/75 hover:text-foreground"
          }`}
        >
          <Icon className="h-[18px] w-[18px]" />
          {label}
        </button>
      ))}
    </div>
  );
}

function RoomCard({
  room,
  state,
  ctx,
  nights,
  highlighted,
  shortlisted,
  priority,
  onAdd,
  onRemove,
  onChangeGuests,
}: {
  room: BookingRoom;
  state: DraftState;
  ctx: DraftContext;
  nights: number;
  highlighted: boolean;
  /** Категория из подборки каталога — спокойная рамка; подпись даёт заголовок группы */
  shortlisted: boolean;
  priority: boolean;
  onAdd: () => void;
  onRemove: (key?: string) => void;
  onChangeGuests: Props["onChangeGuests"];
}) {
  const texts = flow.card;
  const count = countOf(state.rooms, room.id);
  const free = freeOf(ctx, room.id);
  const block = addBlock(state, ctx, room.id);
  const busy = free === 0 && count === 0;
  const overFree = free !== null && count > free;
  const stayPrice = nights > 0 ? calculateRoomTotal({ pricePerNight: room.pricePerNight, nights }) : 0;
  const href = withStay(`/rooms/${room.slug}`, state.stay);
  const need = guestsNeeded(state.stay);
  const selected = count > 0;

  // Остаток — по настоящему наличию минус уже выбранные, и только когда свободных этого типа ≤ 2
  const left = free === null ? 0 : free - count;
  const capsule: RoomCardCapsule | null = availabilityCapsule(free)?.kind === "last" && left > 0 ? { text: texts.fewLeft({ free: left }), tone: "alert" } : null;

  // Одна главная особенность: характеристика «Особенность номера», иначе подпись категории
  const feature = room.cardSpecs.find((spec) => spec.key === "feature")?.value ?? room.contextLabel.trim();

  const fitsFew = !busy && state.rooms.length === 0 && need !== null && need > room.capacity;
  // Блока расселения при одном номере нет, поэтому убрать единственный номер можно прямо здесь
  const soleRoom = selected && state.rooms.length === 1;

  // Нажатая «Убрать» исчезает вместе с номером: фокус — на главную кнопку карточки. По адресу, а не по ссылке: карточка из подборки при этом переезжает в другую группу и создаётся заново
  function removeAndKeepFocus(key?: string) {
    onRemove(key);
    focusLater(() => document.getElementById(`booking-room-${room.id}`)?.querySelector<HTMLElement>(".booking-room-action button"));
  }

  return (
    <RoomCardCore
      id={`booking-room-${room.id}`}
      variant="booking"
      room={room}
      // Страница категории — существующая; выбор не теряется: черновик лежит в sessionStorage, в ссылке даты и гости
      href={href}
      capsule={capsule}
      dimmed={busy}
      priority={priority}
      className={`scroll-mt-[calc(var(--header-height)+72px)] ${
        selected
          ? "border-accent-deep shadow-[0_0_0_1px_var(--accent-deep)]"
          : highlighted
            ? "border-accent ring-2 ring-accent/25"
            : shortlisted
              ? "border-accent/35"
              : "border-black/8"
      }`}
      side={
        <>
          <div className="flex flex-col gap-2">
            <div className={busy ? "opacity-70" : ""}>
              <p className="text-xl font-bold tabular-nums">{flow.placement.priceNight({ priceLabel: formatPrice(room.pricePerNight) })}</p>
              {stayPrice > 0 && <p className="text-sm text-foreground/75">{flow.placement.priceStay({ priceLabel: formatPrice(stayPrice), nightsLabel: nightsLabel(nights) })}</p>}
            </div>
            {fitsFew && <p className="text-[13px] leading-snug text-foreground/75">{texts.fitsFew({ guestsLabel: guestsGenitiveLabel(room.capacity) })}</p>}
            {overFree && free !== null && (
              <p role="alert" className="booking-amber-text text-[13px] font-semibold leading-snug">
                {texts.overFree({ selected: count, free })}
              </p>
            )}
          </div>

          {/* Отдельный ряд карточки: главные кнопки соседей на одной линии и одной высоты при любых текстах и состояниях; «Убрать» стоит в этом же ряду и её не сдвигает.
              Неактивная кнопка остаётся в порядке Tab: её подпись и есть причина, клавиатура и экранный диктор должны её прочитать */}
          <div className="booking-room-action flex items-stretch gap-2">
            {block ? (
              <Button aria-disabled aria-label={`${room.name}: ${addBlockLabel(block, count)}`} emphasis="strong" className={`min-w-0 flex-1 px-3 ${inactiveTone}`}>
                {addBlockLabel(block, count)}
              </Button>
            ) : selected ? (
              <Button variant="outline" emphasis="strong" aria-label={texts.moreLabel({ roomName: room.name })} className={`min-w-0 flex-1 px-3 ${outlineTone}`} onClick={onAdd}>
                {/* Одним текстом: при переносе на две строки плюс не отрывается от подписи */}
                <span>
                  <span aria-hidden>+</span> {texts.more}
                </span>
              </Button>
            ) : (
              <Button emphasis="strong" aria-label={texts.selectLabel({ roomName: room.name })} className={`min-w-0 flex-1 px-3 ${primaryTone}`} onClick={onAdd}>
                {texts.select}
              </Button>
            )}
            {soleRoom && (
              <button
                type="button"
                aria-label={texts.removeLabel({ roomName: room.name })}
                title={texts.remove}
                onClick={() => removeAndKeepFocus()}
                className="flex w-12 shrink-0 items-center justify-center rounded-xl border border-black/15 text-foreground/75 transition hover:bg-black/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>
        </>
      }
      footer={
        selected && state.rooms.length >= 2 ? (
          <RoomGuestsBlock state={state} ctx={ctx} roomId={room.id} capacity={room.capacity} onChange={onChangeGuests} onRemove={removeAndKeepFocus} />
        ) : null
      }
    >
      {feature && <span className="inline-block max-w-full rounded-full bg-accent-soft/70 px-3 py-1 text-xs font-medium text-accent-deep [overflow-wrap:anywhere]">{feature}</span>}
      <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-accent-deep underline-offset-2 hover:underline md:min-h-6">
        {flow.placement.details}
        <span className="sr-only"> «{room.name}»</span> <span aria-hidden>→</span>
      </Link>
    </RoomCardCore>
  );
}

/**
 * Шаг 1, колонка номеров: заголовок и вид, плашка расселения, подбор варианта, карточки. Занятые на даты категории не
 * исчезают: стоят в конце приглушённо, вместо кнопки — причина. Карточки в разметке одни; раскладку задаёт `data-view`
 * на обёртке (тот же признак `data-rooms-list`, что у каталога: выбор гостя ставит `RoomsViewBootstrap` до гидратации).
 */
export function RoomPickStep({
  rooms,
  state,
  ctx,
  status,
  nights,
  highlightRoomId,
  shortlist,
  withdrawnShortlist,
  view,
  onViewChange,
  attention,
  attentionNonce,
  continueLabel,
  onContinue,
  onAdd,
  onAddRooms,
  onRemove,
  onChangeGuests,
  onChangeDates,
  onRetry,
  contactsHref,
}: Props) {
  const { checkIn, checkOut, party } = state.stay;
  const texts = flow.placement;
  const hasDates = Boolean(checkIn && checkOut);
  const noneFree = everythingBusy(ctx);
  const need = guestsNeeded(state.stay);

  // Подбор варианта: номера ещё не выбраны, а один номер всех не вмещает. Цена — той же функцией, что у карточки
  const suggestion = useMemo(() => {
    const { availability } = ctx;
    if (availability.status !== "ready" || state.rooms.length > 0 || !party || need === null || need <= largestRoomCapacity(ctx)) return null;
    return suggestRooms(
      rooms.map((room) => ({ id: room.id, capacity: room.capacity, free: availability.free[room.id] ?? 0, pricePerNight: room.pricePerNight })),
      need,
      { maxRooms: ctx.maxRooms, adults: party.adults }
    );
  }, [ctx, rooms, state.rooms.length, party, need]);

  const roomOf = (roomId: string) => rooms.find((room) => room.id === roomId);
  // Пока идёт проверка наличия, плашка остаётся прежней: она не исчезает, и список под ней не прыгает
  const fresh = placementBannerVisible(state, status) ? bannerText(status, state, canAddAny(state, ctx)) : null;
  const checking = status.code === "checking";
  const [shownBanner, setShownBanner] = useState(fresh);
  if (!checking && JSON.stringify(fresh) !== JSON.stringify(shownBanner)) setShownBanner(fresh);
  const banner = state.rooms.length > 0 ? (checking ? shownBanner : fresh) : null;

  // Категории без мест на даты — в конце списка. Категория, где номера уже выбраны, остаётся на месте: конфликт показывает её карточка
  const isBusy = (room: BookingRoom) => freeOf(ctx, room.id) === 0 && countOf(state.rooms, room.id) === 0;
  const picked = new Set(shortlist);
  const open = rooms.filter((room) => !isBusy(room));
  const busy = rooms.filter(isBusy);
  const pickedRooms = open.filter((room) => picked.has(room.id));
  const groups =
    pickedRooms.length === 0
      ? [{ key: "all", heading: null as string | null, rooms: [...open, ...busy] }]
      : [
          { key: "shortlist", heading: flow.shortlist.heading, rooms: pickedRooms },
          { key: "others", heading: flow.shortlist.othersHeading, rooms: [...open.filter((room) => !picked.has(room.id)), ...busy] },
        ];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 id={ROOMS_HEADING_ID} tabIndex={-1} className="text-2xl font-semibold outline-none md:text-[30px] md:leading-tight">
            {checkIn && checkOut
              ? (noneFree ? texts.roomsHeadingNone : texts.roomsHeading)({ datesLabel: formatDateRange(checkIn, checkOut) })
              : texts.roomsHeadingNoDates}
          </h2>
          {!noneFree && rooms.length > 0 && <p className="mt-1 text-[15px] text-foreground/75">{hasDates ? texts.roomsIntro({ nightsLabel: nightsLabel(nights) }) : texts.roomsIntroNoDates}</p>}
        </div>
        <ViewSwitch value={view} onChange={onViewChange} />
      </div>

      <AvailabilityNotice ctx={ctx} onRetry={onRetry} />
      <GroupNotes state={state} ctx={ctx} hasSuggestion={suggestion !== null} contactsHref={contactsHref} onChangeDates={onChangeDates} />

      {banner && (
        <PlacementBanner id={PLACEMENT_BANNER_ID} banner={banner} attention={attention} pulseKey={attentionNonce} continueLabel={continueLabel} checking={checking} onContinue={onContinue} />
      )}

      {suggestion && party && need !== null && (
        <div className="booking-banner mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl px-4 py-4 md:px-5">
          <div className="min-w-0 flex-[1_1_16rem]">
            <p className="text-base font-bold leading-snug md:text-[17px]">{flow.suggestion.title({ guestsLabel: guestsGenitiveLabel(need) })}</p>
            <p className="mt-0.5 text-sm leading-snug [overflow-wrap:anywhere]">
              {flow.suggestion.text({
                variantLabel: suggestion.counts
                  .map(({ roomId, count }) => `${count > 1 ? `${count} × ` : ""}${roomOf(roomId)?.name ?? ""}`)
                  .join(" + "),
                priceLabel: formatPrice(
                  suggestion.roomIds.reduce((sum, roomId) => sum + calculateRoomTotal({ pricePerNight: roomOf(roomId)?.pricePerNight ?? 0, nights }), 0)
                ),
                nightsLabel: nightsLabel(nights),
              })}
            </p>
          </div>
          <Button emphasis="strong" className={`w-full sm:w-auto ${primaryTone}`}
            onClick={() => {
              onAddRooms(suggestion.roomIds);
              focusLater(() => document.getElementById(ROOMS_HEADING_ID));
            }}
          >
            {flow.suggestion.apply}
          </Button>
        </div>
      )}

      {withdrawnShortlist.length > 0 && (
        <p role="status" className="mt-4 rounded-2xl border border-black/10 px-5 py-3 text-sm [overflow-wrap:anywhere]">
          {flow.shortlist.withdrawn({
            namesLabel: withdrawnShortlist.map((name) => `«${name}»`).join(", "),
            count: withdrawnShortlist.length,
          })}
        </p>
      )}

      {/* data-view до гидратации мог выставить RoomsViewBootstrap — расхождение с сервером ожидаемо */}
      <div id={ROOMS_LIST_ID} data-rooms-list data-view={view} suppressHydrationWarning className="mt-4 scroll-mt-[calc(var(--header-height)+16px)]">
        {groups.filter((group) => group.rooms.length > 0).map((group, groupIndex) => (
          <section key={group.key} aria-label={group.heading ?? texts.roomsHeadingNoDates}>
            {group.heading && <h3 className={`text-xl font-semibold ${groupIndex > 0 ? "mt-8" : ""} mb-3`}>{group.heading}</h3>}
            <div role="list" className="booking-rooms">
              {group.rooms.map((room) => (
                <div role="listitem" key={room.id} className="booking-room-item">
                  <RoomCard
                    room={room}
                    state={state}
                    ctx={ctx}
                    nights={nights}
                    highlighted={highlightRoomId === room.id}
                    shortlisted={picked.has(room.id)}
                    priority={room.id === rooms[0]?.id}
                    onAdd={() => onAdd(room.id)}
                    onRemove={(key) => onRemove(room.id, key)}
                    onChangeGuests={onChangeGuests}
                  />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
