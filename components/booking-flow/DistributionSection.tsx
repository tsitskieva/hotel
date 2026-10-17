"use client";

import { useId } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { guestsGenitiveLabel } from "@/components/booking/formatting";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import type { BookingRoom } from "@/components/booking-flow/RoomParts";
import { partsLabel } from "@/components/booking-flow/flowTexts";
import { distribution, guestAddBlock, guestsIssues, type DraftContext, type DraftRoom, type DraftState } from "@/lib/bookingDraft";

interface Props {
  rooms: BookingRoom[];
  state: DraftState;
  ctx: DraftContext;
  onChange: (key: string, kind: "adults" | "children", delta: 1 | -1) => void;
  onRemove: (key: string, roomId: string) => void;
}

const flow = siteConfig.booking.flow;
const texts = flow.distribute;

/** Счётчик в строке номера. Очевидные причины («все распределены», «номер заполнен») не пишутся под каждым — только для скринридера */
function GuestCounter({
  state,
  ctx,
  room,
  kind,
  roomIndex,
  onChange,
}: {
  state: DraftState;
  ctx: DraftContext;
  room: DraftRoom;
  kind: "adults" | "children";
  roomIndex: number;
  onChange: Props["onChange"];
}) {
  const reasonId = useId();
  const label = texts[kind];
  const block = guestAddBlock(state, ctx, room.key, kind);
  const reason =
    block === null
      ? null
      : block.code === "all_distributed"
        ? kind === "adults"
          ? texts.allAdults
          : texts.allChildren
        : block.code === "room_full"
          ? texts.roomFull({ guestsLabel: guestsGenitiveLabel(block.capacity) })
          : block.code === "technical_limit"
            ? texts.technicalLimit
            : flow.summary.noGuestsReason;
  return (
    <div className="flex items-center justify-between gap-3 md:justify-start">
      <span className="text-sm font-medium md:w-28">{label}</span>
      <QuantityStepper
        value={room[kind]}
        groupLabel={`${label}, номер ${roomIndex}`}
        decreaseLabel={texts.decrease({ kindLabel: label, roomIndex })}
        increaseLabel={texts.increase({ kindLabel: label, roomIndex })}
        canDecrease={room[kind] > 0}
        blocked={block !== null}
        reasonId={reasonId}
        onDecrease={() => onChange(room.key, kind, -1)}
        onIncrease={() => onChange(room.key, kind, 1)}
      />
      {reason && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </div>
  );
}

/**
 * Распределение гостей по номерам: только при двух и больше номерах и выбранном составе (у одного номера
 * гости — весь состав, блока нет). Строка номера: название и вместимость, счётчики, удаление. Правило про
 * взрослого стоит один раз — в подсказке блока; остаток — нейтрально, лишние гости — красным.
 */
export function DistributionSection({ rooms, state, ctx, onChange, onRemove }: Props) {
  if (state.rooms.length < 2 || !state.stay.party) return null;
  const issues = guestsIssues(state, ctx);
  const left = distribution(state);
  const short = { adults: Math.max(0, left.remainingAdults), children: Math.max(0, left.remainingChildren) };
  const over = { adults: Math.max(0, -left.remainingAdults), children: Math.max(0, -left.remainingChildren) };
  const hasShort = short.adults > 0 || short.children > 0;
  const hasOver = over.adults > 0 || over.children > 0;

  return (
    <section aria-labelledby="booking-distribution-heading" className="mt-10">
      <h2 id="booking-distribution-heading" className="text-2xl font-semibold">
        {flow.placement.distributionHeading}
      </h2>
      <p className="mt-1 text-sm text-foreground/70">{texts.intro}</p>

      <p
        role="status"
        className={`mt-4 rounded-xl border px-4 py-2.5 text-sm font-medium ${hasOver ? "border-red-700/30 text-red-700" : "border-black/10 bg-accent-soft/40"}`}
      >
        {hasOver
          ? texts.excess({ partsLabel: partsLabel(over.adults, over.children, true) })
          : hasShort
            ? texts.remaining({ partsLabel: partsLabel(short.adults, short.children) })
            : texts.allDone}
      </p>

      <ol className="mt-4 flex flex-col gap-3">
        {state.rooms.map((room, index) => {
          const category = rooms.find((candidate) => candidate.id === room.roomId);
          const roomIndex = index + 1;
          const title = texts.position({ index: roomIndex, name: category?.name ?? room.roomId });
          const overCapacity = issues.some((issue) => issue.code === "room_over_capacity" && issue.key === room.key);
          return (
            <li
              key={room.key}
              aria-labelledby={`booking-guests-title-${room.key}`}
              className={`rounded-2xl border bg-card px-4 py-3 md:px-5 ${overCapacity ? "border-red-700/40" : "border-black/8"}`}
            >
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
                <div className="min-w-0 md:w-56 md:shrink-0">
                  <h3 id={`booking-guests-title-${room.key}`} className="text-base font-semibold leading-tight">
                    {title}
                  </h3>
                  {category && <p className="text-sm text-foreground/65">{texts.maxGuests({ guestsLabel: guestsGenitiveLabel(category.capacity) })}</p>}
                </div>
                <div className="flex flex-1 flex-col gap-2 md:flex-row md:items-center md:gap-6">
                  <GuestCounter state={state} ctx={ctx} room={room} kind="adults" roomIndex={roomIndex} onChange={onChange} />
                  <GuestCounter state={state} ctx={ctx} room={room} kind="children" roomIndex={roomIndex} onChange={onChange} />
                </div>
                <Button size="sm" variant="outline" aria-label={`Убрать: ${title}`} onClick={() => onRemove(room.key, room.roomId)} className="self-start md:self-center">
                  Убрать
                </Button>
              </div>
              {overCapacity && category && (
                <p className="mt-2 text-sm text-red-700">{texts.roomOverCapacity({ guestsLabel: guestsGenitiveLabel(category.capacity) })}</p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
