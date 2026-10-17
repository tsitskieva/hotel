"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { HotelContactText } from "@/components/booking/HotelContactText";
import { formatPrice, guestsGenitiveLabel, guestsLabel, nightsLabel } from "@/components/booking/formatting";
import { withStay } from "@/components/booking/stayParams";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { AddBlockText, datesRejectedText, roomsIssueText } from "@/components/booking-flow/flowTexts";
import { RoomCard as RoomCardCore } from "@/components/room-card/RoomCard";
import {
  addBlock,
  capacitySummary,
  countOf,
  exceedsOnlineLimit,
  freeOf,
  restoreBlock,
  roomsIssues,
  type DraftContext,
  type DraftState,
} from "@/lib/bookingDraft";
import { calculateRoomTotal } from "@/lib/pricing";
import { availabilityCapsule, type RoomCardCapsule } from "@/lib/roomCardSpecs";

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
}

const flow = siteConfig.booking.flow;
const problemClass = "text-sm text-red-700";

/** Состояние наличия над списком: проверка, сбой, отказ по датам. Нейтральное, не конфликт */
function AvailabilityNotice({ ctx, onRetry }: { ctx: DraftContext; onRetry: () => void }) {
  const { availability } = ctx;
  if (availability.status === "ready" || availability.status === "idle") return null;

  let content: ReactNode;
  if (availability.status === "loading") content = flow.availability.checking;
  else if (availability.status === "rejected") content = datesRejectedText(availability.error);
  else content = flow.availability.failed;

  return (
    <div role="status" className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-3 text-sm">
      <p className={availability.status === "rejected" || availability.status === "error" ? "font-medium" : ""}>{content}</p>
      {availability.status === "error" && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          {flow.availability.retry}
        </Button>
      )}
    </div>
  );
}

/**
 * Заметки шага: конфликты (красным, один раз и рядом с каталогом), «все занято» и предел онлайн-заявки.
 * Незавершённость — «выберите номера», «осталось распределить» — здесь не показывается вовсе:
 * об этом говорят плашка выбора и блок распределения.
 */
function PlacementNotes({ state, ctx }: { state: DraftState; ctx: DraftContext }) {
  const issues = roomsIssues(state, ctx);
  const summary = capacitySummary(state, ctx);
  const ready = ctx.availability.status === "ready";
  const everythingBusy = ready && ctx.categories.length > 0 && ctx.categories.every((category) => freeOf(ctx, category.id) === 0);
  const tooBig = exceedsOnlineLimit(ctx, summary.need);
  const conflicts = issues.filter((issue) => issue.code === "few_adults" || issue.code === "capacity_short" || issue.code === "too_many_rooms");

  return (
    <>
      {everythingBusy && state.rooms.length === 0 && (
        <p role="status" className="mt-6 rounded-2xl border border-black/10 bg-card px-5 py-3 text-sm">
          <HotelContactText text={flow.summary.allBusy} />
        </p>
      )}
      {tooBig && summary.need !== null && (
        <p role="status" className="mt-6 rounded-2xl border border-black/10 bg-card px-5 py-3 text-sm">
          <HotelContactText text={flow.summary.groupTooBig({ guestsLabel: guestsGenitiveLabel(summary.need), max: siteConfig.booking.maxRoomsPerRequest })} />
        </p>
      )}
      {conflicts.length > 0 && (
        <div role="alert" className="mt-6 flex flex-col gap-1 rounded-2xl border border-red-700/30 bg-card px-5 py-3">
          {conflicts.map((issue, index) => (
            <p key={`${issue.code}-${index}`} className={problemClass}>
              {roomsIssueText(issue)}
            </p>
          ))}
        </div>
      )}
    </>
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
  const busy = free === 0 && count === 0;
  const stayPrice = nights > 0 ? calculateRoomTotal({ pricePerNight: room.pricePerNight, nights }) : 0;
  const href = withStay(`/rooms/${room.slug}`, state.stay);

  // Только бейдж наличия на даты (остаток 1–2 и «нет мест»); маркетинговые подписи категории здесь не выводятся
  const left = availabilityCapsule(free);
  const capsule: RoomCardCapsule | null =
    left?.kind === "none"
      ? { text: texts.noneLeft, tone: "muted" }
      : left?.kind === "last"
        ? { text: texts.fewLeft({ free: left.free }), tone: "alert" }
        : null;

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
        highlighted ? "border-accent ring-2 ring-accent/25" : count > 0 ? "border-accent/60" : shortlisted ? "border-accent/35" : "border-black/8"
      }`}
      side={
        <>
          <div className="@2xl:text-right">
            <p className="text-xl font-semibold tabular-nums">{flow.placement.priceNight({ priceLabel: formatPrice(room.pricePerNight) })}</p>
            {stayPrice > 0 && (
              <p className="text-sm text-foreground/75">{flow.placement.priceStay({ priceLabel: formatPrice(stayPrice), nightsLabel: nightsLabel(nights) })}</p>
            )}
            {count > 1 && stayPrice > 0 && (
              <p className="text-sm font-medium">{flow.placement.priceSelected({ count, priceLabel: formatPrice(stayPrice * count) })}</p>
            )}
          </div>

          {busy ? null : (
            <div className="flex flex-col gap-2 @2xl:items-end">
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
              {/* Причина стоит рядом со счётчиком, пока «+» заблокирован */}
              {block && (
                <p id={reasonId} className="max-w-[16rem] text-sm text-foreground/75 @2xl:text-right">
                  <AddBlockText block={block} short />
                </p>
              )}
            </div>
          )}

          {overFree && free !== null && (
            <p role="alert" className={`${problemClass} @2xl:text-right`}>
              {texts.overFree({ selected: count, free })}
            </p>
          )}
        </>
      }
    >
      <Link href={href} className="text-sm font-medium text-accent-deep underline-offset-2 hover:underline">
        {flow.placement.details}
        <span className="sr-only"> «{room.name}»</span> <span aria-hidden>→</span>
      </Link>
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
}: Props) {
  const removed = state.removed.at(-1);
  const removedRoom = removed ? rooms.find((room) => room.id === removed.roomId) : undefined;
  const restoreReason = restoreBlock(state, ctx);

  // Категории без мест на даты — отдельной группой после доступных: видны, выбор не предлагают.
  // Категория, где номера уже выбраны, остаётся в основном списке: конфликт показывает её карточка
  const isBusy = (room: BookingRoom) => freeOf(ctx, room.id) === 0 && countOf(state.rooms, room.id) === 0;
  const busyRooms = rooms.filter(isBusy);
  const openRooms = rooms.filter((room) => !isBusy(room));

  // Подборка из каталога — своя группа сверху; без подборки список один. Порядок уже задала страница
  const picked = new Set(shortlist);
  const pickedRooms = openRooms.filter((room) => picked.has(room.id));
  const otherRooms = openRooms.filter((room) => !picked.has(room.id));
  const groups =
    pickedRooms.length === 0
      ? [{ key: "all", heading: flow.placement.availableHeading, rooms: openRooms, busy: false }]
      : [
          { key: "shortlist", heading: flow.shortlist.heading, rooms: pickedRooms, busy: false },
          ...(otherRooms.length > 0 ? [{ key: "others", heading: flow.shortlist.othersHeading, rooms: otherRooms, busy: false }] : []),
        ];
  if (busyRooms.length > 0) groups.push({ key: "busy", heading: flow.placement.unavailableHeading, rooms: busyRooms, busy: true });

  return (
    <>
      <AvailabilityNotice ctx={ctx} onRetry={onRetry} />
      <PlacementNotes state={state} ctx={ctx} />

      {removed && removedRoom && (
        <div role="status" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-3 text-sm">
          <p>
            {flow.removed.notice({
              roomName: removedRoom.name,
              guestsLabel: guestsLabel(removed.adults, removed.children),
            })}
            {removed.services.length > 0 && " Выбранные для него услуги тоже убраны."}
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
        <p role="status" className="mt-4 rounded-2xl border border-black/10 px-5 py-3 text-sm">
          {flow.shortlist.withdrawn({
            namesLabel: withdrawnShortlist.map((name) => `«${name}»`).join(", "),
            count: withdrawnShortlist.length,
          })}
        </p>
      )}

      {groups
        .filter((group) => group.rooms.length > 0)
        .map((group, groupIndex) => (
          <section key={group.key} aria-labelledby={`booking-group-${group.key}`}>
            <h2 id={`booking-group-${group.key}`} className={`text-2xl font-semibold ${groupIndex === 0 ? "mt-6" : "mt-10"}`}>
              {group.heading}
            </h2>
            {group.busy && <p className="mt-1 text-sm text-foreground/75">{flow.placement.unavailableNote}</p>}
            <div role="list" aria-label={group.heading} className="mt-4 flex flex-col gap-4">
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
    </>
  );
}
