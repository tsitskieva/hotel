"use client";

import { Fragment, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { HotelContactText } from "@/components/booking/HotelContactText";
import {
  formatPrice,
  guestsGenitiveLabel,
  guestsLabel,
  nightsLabel,
  nightsWord,
  roomsWord,
  placesWord,
} from "@/components/booking/formatting";
import { FlowBar } from "@/components/booking-flow/FlowBar";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { RoomCard as RoomCardCore } from "@/components/room-card/RoomCard";
import { AddBlockText, datesRejectedText, roomsIssueText } from "@/components/booking-flow/flowTexts";
import {
  addBlock,
  canAddAny,
  capacitySummary,
  countOf,
  exceedsOnlineLimit,
  freeOf,
  guestsNeeded,
  restoreBlock,
  roomsIssues,
  type DraftContext,
  type DraftState,
} from "@/lib/bookingDraft";
import { calculateRoomTotal } from "@/lib/pricing";
import { roomCardCapsule } from "@/lib/roomCardSpecs";

interface Props {
  rooms: BookingRoom[];
  state: DraftState;
  ctx: DraftContext;
  nights: number;
  /** Категория, с которой гость пришёл со страницы номера (`room=<id>`) */
  highlightRoomId: string | null;
  /** Подборка из каталога: в `rooms` эти категории уже стоят первыми */
  shortlist: readonly string[];
  /** Названия категорий подборки, снятых с продажи */
  withdrawnShortlist: readonly string[];
  onAdd: (roomId: string) => void;
  onRemove: (roomId: string) => void;
  onRestore: () => void;
  onDismissRemoved: () => void;
  onRetry: () => void;
  onNext: () => void;
}

const flow = siteConfig.booking.flow;
const problemClass = "text-sm text-red-700";

/** Состояние наличия над списком: дат нет, проверяем, не вышло или даты не приняты */
function AvailabilityNotice({ ctx, onRetry }: { ctx: DraftContext; onRetry: () => void }) {
  const { availability } = ctx;
  if (availability.status === "ready") return null;

  let content: ReactNode;
  if (availability.status === "idle") content = flow.availability.noDates;
  else if (availability.status === "loading") content = flow.availability.checking;
  else if (availability.status === "rejected") content = datesRejectedText(availability.error);
  else content = flow.availability.failed;

  return (
    <div role="status" className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-4 text-sm">
      <p className={availability.status === "rejected" || availability.status === "error" ? "font-medium" : ""}>{content}</p>
      {availability.status === "error" && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          {flow.availability.retry}
        </Button>
      )}
    </div>
  );
}

/** Итог по вместимости: сколько гостей, хватает ли выбранных номеров, что делать, если нет */
function SelectionSummary({ state, ctx }: { state: DraftState; ctx: DraftContext }) {
  const summary = capacitySummary(state, ctx);
  const texts = flow.summary;
  const issues = roomsIssues(state, ctx);
  // Состав не выбран (`need` — `null`) — вместимость не сравнивается ни с чем: ни «хватает», ни «не хватает»
  const needLabel = summary.need === null ? null : guestsGenitiveLabel(summary.need);
  const tooBig = exceedsOnlineLimit(ctx, summary.need);
  const ready = ctx.availability.status === "ready";
  const short = summary.rooms > 0 && summary.missing !== null && summary.missing > 0;
  const fits = summary.rooms > 0 && summary.missing === 0;
  const fewAdults = issues.find((issue) => issue.code === "few_adults");
  const tooMany = issues.find((issue) => issue.code === "too_many_rooms");

  return (
    <div role="status" className="mt-6 rounded-2xl border border-black/8 bg-card px-5 py-4 md:px-6">
      {needLabel === null ? (
        <p className="text-base font-semibold">{texts.noGuests}</p>
      ) : (
        <>
          <p className="text-base font-semibold">{texts.need({ guestsLabel: needLabel })}</p>
          <p className={`mt-1 text-sm ${short ? "font-medium text-red-700" : "text-foreground/75"}`}>
            {fits
              ? texts.fits({ capacityLabel: guestsGenitiveLabel(summary.capacity) })
              : short && summary.missing !== null
                ? texts.short({ missingLabel: `${summary.missing} ${placesWord(summary.missing)}` })
                : texts.pickRooms}
          </p>
        </>
      )}

      {tooBig && needLabel !== null ? (
        <p className={`mt-3 ${problemClass}`}>
          <HotelContactText
            text={texts.groupTooBig({ guestsLabel: needLabel, max: siteConfig.booking.maxRoomsPerRequest })}
          />
        </p>
      ) : (
        ready &&
        !canAddAny(state, ctx) &&
        (short || summary.rooms === 0) && (
          <p className={`mt-3 ${problemClass}`}>
            <HotelContactText text={summary.rooms === 0 ? texts.allBusy : texts.cannotAddMore} />
          </p>
        )
      )}
      {fewAdults && <p className={`mt-3 ${problemClass}`}>{roomsIssueText(fewAdults)}</p>}
      {tooMany && <p className={`mt-3 ${problemClass}`}>{roomsIssueText(tooMany)}</p>}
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
  onRemove: () => void;
}) {
  const texts = flow.card;
  const count = countOf(state.rooms, room.id);
  const free = freeOf(ctx, room.id);
  const block = addBlock(state, ctx, room.id);
  const overFree = free !== null && count > free;
  const reasonId = `booking-reason-${room.id}`;
  const noFree = free === 0;
  const stayPrice = nights > 0 ? calculateRoomTotal({ pricePerNight: room.pricePerNight, nights }) : 0;

  // Остаток на даты — тот же ответ наличия, что ограничивает «+»; 3 и больше — капсула владельца
  const capsule = roomCardCapsule(free, room.contextLabel, texts);

  return (
    <RoomCardCore
      id={`booking-room-${room.id}`}
      room={room}
      // Без ссылок на страницу номера: переход сбросил бы выбранные номера (как и до карточки)
      capsule={capsule}
      dimmed={noFree}
      priority={priority}
      aside={highlighted && <p className="text-xs font-medium uppercase tracking-wide text-accent-deep">{texts.fromRoomPage}</p>}
      className={`scroll-mt-[calc(var(--header-height)+16px)] ${
        highlighted
          ? "border-accent ring-2 ring-accent/25"
          : count > 0
            ? "border-accent/60"
            : shortlisted
              ? "border-accent/35"
              : "border-black/8"
      }`}
    >
      <div className="flex flex-col gap-3 border-t border-black/8 pt-4 @md:flex-row @md:flex-wrap @md:items-end @md:justify-between">
        <div>
          <p className="text-xl font-semibold tabular-nums">
            {formatPrice(room.pricePerNight)}
            <span className="text-sm font-normal text-foreground/65"> / {nightsWord(1)}</span>
          </p>
          {stayPrice > 0 && (
            <p className="text-sm text-foreground/65">
              {formatPrice(stayPrice)} {texts.forStay({ nightsLabel: nightsLabel(nights) })}
            </p>
          )}
          {free !== null && free > 0 && <p className="mt-1 text-sm font-medium">{texts.free({ free })}</p>}
        </div>

        <div className="flex flex-col gap-2 @md:items-end">
          <QuantityStepper
            value={count}
            groupLabel={texts.quantity({ roomName: room.name })}
            decreaseLabel={texts.decrease({ roomName: room.name })}
            increaseLabel={texts.increase({ roomName: room.name })}
            canDecrease={count > 0}
            blocked={block !== null}
            reasonId={reasonId}
            onDecrease={onRemove}
            onIncrease={onAdd}
          />

          {/* Причина стоит рядом со счётчиком всегда, пока «+» заблокирован */}
          {block && (
            <p id={reasonId} className="max-w-xs text-sm text-foreground/75 @md:text-right">
              <AddBlockText block={block} short />
            </p>
          )}
        </div>

        {overFree && free !== null && (
          <p role="alert" className={`${problemClass} @md:basis-full`}>
            {texts.overFree({ selected: count, free })}
          </p>
        )}
      </div>
    </RoomCardCore>
  );
}

export function RoomPickStep({
  rooms,
  state,
  ctx,
  nights,
  highlightRoomId,
  shortlist,
  withdrawnShortlist,
  onAdd,
  onRemove,
  onRestore,
  onDismissRemoved,
  onRetry,
  onNext,
}: Props) {
  const issues = roomsIssues(state, ctx);
  const summary = capacitySummary(state, ctx);
  const canContinue = issues.length === 0;
  const removed = state.removed.at(-1);
  const removedRoom = removed ? rooms.find((room) => room.id === removed.roomId) : undefined;
  const restoreReason = restoreBlock(state, ctx);

  // Подборка из каталога — своя группа сверху; без подборки список один и без подзаголовков.
  // Порядок уже задала страница (lib/roomsShortlist.ts → orderByShortlist), здесь только деление
  const picked = new Set(shortlist);
  const pickedRooms = rooms.filter((room) => picked.has(room.id));
  const otherRooms = rooms.filter((room) => !picked.has(room.id));
  const groups =
    pickedRooms.length === 0
      ? [{ key: "all", heading: null, rooms }]
      : [
          { key: "shortlist", heading: flow.shortlist.heading, rooms: pickedRooms },
          ...(otherRooms.length > 0 ? [{ key: "others", heading: flow.shortlist.othersHeading, rooms: otherRooms }] : []),
        ];

  const total =
    nights > 0
      ? state.rooms.reduce((sum, picked) => {
          const room = rooms.find((candidate) => candidate.id === picked.roomId);
          return room ? sum + calculateRoomTotal({ pricePerNight: room.pricePerNight, nights }) : sum;
        }, 0)
      : 0;

  const composition = rooms
    .map((room) => ({ room, count: countOf(state.rooms, room.id) }))
    .filter((entry) => entry.count > 0);

  const needed = guestsNeeded(state.stay);
  const blockingText = issues.length > 0 ? roomsIssueText(issues[0], {
        guestsNeededLabel: needed === null ? undefined : guestsGenitiveLabel(needed),
        roomName: (id) => rooms.find((room) => room.id === id)?.name,
      }) : null;

  return (
    <>
      <AvailabilityNotice ctx={ctx} onRetry={onRetry} />
      <SelectionSummary state={state} ctx={ctx} />

      {removed && removedRoom && (
        <div role="status" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-4 text-sm">
          <p>
            {flow.removed.notice({
              roomName: removedRoom.name,
              guestsLabel: guestsLabel(removed.adults, removed.children),
            })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              aria-disabled={restoreReason !== null}
              aria-describedby={restoreReason ? "booking-restore-reason" : undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              onClick={() => !restoreReason && onRestore()}
            >
              {flow.removed.restore}
            </Button>
            <Button size="sm" variant="outline" onClick={onDismissRemoved}>
              {flow.removed.dismiss}
            </Button>
          </div>
          {restoreReason && (
            <p id="booking-restore-reason" className="basis-full text-foreground/75">
              <AddBlockText block={restoreReason} short />
            </p>
          )}
        </div>
      )}

      {withdrawnShortlist.length > 0 && (
        <p role="status" className="mt-4 rounded-2xl border border-black/10 px-5 py-4 text-sm">
          {flow.shortlist.withdrawn({
            namesLabel: withdrawnShortlist.map((name) => `«${name}»`).join(", "),
            count: withdrawnShortlist.length,
          })}
        </p>
      )}

      {groups.map((group, groupIndex) => (
        <section key={group.key} aria-labelledby={group.heading ? `booking-group-${group.key}` : undefined}>
          {group.heading && (
            <h2 id={`booking-group-${group.key}`} className={`font-sans! text-sm font-medium uppercase tracking-wide text-foreground/65 ${groupIndex === 0 ? "mt-8" : "mt-10"}`}>
              {group.heading}
            </h2>
          )}
          <div role="list" aria-label={group.heading ?? flow.rooms.listLabel} className={`${group.heading ? "mt-3" : "mt-6"} flex flex-col gap-5`}>
            {group.rooms.map((room) => (
              <div role="listitem" key={room.id}>
                <RoomCard
                  room={room}
                  state={state}
                  ctx={ctx}
                  nights={nights}
                  highlighted={highlightRoomId === room.id}
                  shortlisted={picked.has(room.id)}
                  priority={room.id === rooms[0]?.id}
                  onAdd={() => onAdd(room.id)}
                  onRemove={() => onRemove(room.id)}
                />
              </div>
            ))}
          </div>
        </section>
      ))}

      <FlowBar>
        <div className="min-w-0 text-sm">
          <p className="font-semibold">
            {flow.summary.selectedRooms({ roomsLabel: `${summary.rooms} ${roomsWord(summary.rooms)}` })}
            {summary.rooms > 0 && (
              <span className="font-normal text-foreground/70">
                {" · "}
                {flow.summary.capacityLine({ capacityLabel: guestsGenitiveLabel(summary.capacity) })}
              </span>
            )}
          </p>
          {composition.length > 0 && (
            <p className="mt-0.5 hidden truncate text-foreground/70 md:block">
              {composition.map(({ room, count }, index) => (
                <Fragment key={room.id}>
                  {index > 0 && " · "}
                  {room.name} × {count}
                </Fragment>
              ))}
            </p>
          )}
          {!canContinue && blockingText && (
            <p
              id="booking-next-reason"
              className={`mt-1 line-clamp-2 max-w-[56ch] text-xs md:line-clamp-none md:text-sm ${issues[0].code === "no_rooms" ? "text-foreground/70" : "text-red-700"}`}
            >
              {blockingText}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end md:shrink-0">
          {total > 0 && (
            <p className="text-sm sm:text-right">
              <span className="block text-lg font-semibold tabular-nums">
                {flow.summary.total({ priceLabel: formatPrice(total), nightsLabel: nightsLabel(nights) })}
              </span>
              <span className="block text-xs text-foreground/65">{flow.summary.totalNote}</span>
            </p>
          )}
          <Button
            emphasis="strong"
            aria-disabled={!canContinue}
            aria-describedby={!canContinue ? "booking-next-reason" : undefined}
            className="w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:w-auto"
            onClick={() => canContinue && onNext()}
          >
            {flow.actions.toGuests}
            <span aria-hidden>→</span>
          </Button>
        </div>
      </FlowBar>
    </>
  );
}
