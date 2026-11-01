"use client";

import { useId } from "react";
import { motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { guestsGenitiveLabel } from "@/components/booking/formatting";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import { guestAddBlock, type DraftContext, type DraftRoom, type DraftState } from "@/lib/bookingDraft";

const texts = siteConfig.booking.flow.assign;

interface Handlers {
  onChange: (key: string, kind: "adults" | "children", delta: 1 | -1) => void;
  onRemove: (key: string) => void;
}

/** Счётчик гостей в номере: «+» работает, только пока есть неразмещённые этого вида и в номере есть место. Причина — для скринридера */
function GuestCounter({
  state,
  ctx,
  room,
  kind,
  index,
  onChange,
}: {
  state: DraftState;
  ctx: DraftContext;
  room: DraftRoom;
  kind: "adults" | "children";
  index: number;
  onChange: Handlers["onChange"];
}) {
  const reasonId = useId();
  const label = texts[kind];
  const block = guestAddBlock(state, ctx, room.key, kind);
  const reason =
    block === null
      ? null
      : block.code === "all_distributed" || block.code === "no_party"
        ? texts.allPlaced({ kindLabel: label })
        : block.code === "room_full"
          ? texts.roomFull({ guestsLabel: guestsGenitiveLabel(block.capacity) })
          : texts.technicalLimit;
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-sm">{label}</span>
      <QuantityStepper
        value={room[kind]}
        groupLabel={`${label}, ${texts.room({ index })}`}
        decreaseLabel={texts.decrease({ kindLabel: label, index })}
        increaseLabel={texts.increase({ kindLabel: label, index })}
        canDecrease={room[kind] > 0}
        blocked={block !== null}
        reasonId={reasonId}
        blockedTitle={reason ?? undefined}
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
 * Блок «Кто будет жить» под выбранной карточкой: только при двух и больше номерах в заявке. По строке на каждый номер этой
 * категории; нумерация сквозная, по порядку добавления. Общее число гостей отсюда не меняется: «−» только снимает гостя с
 * размещения. Строка детей — только если в поиске есть дети (или в номере ещё остался ребёнок).
 */
export function RoomGuestsBlock({
  state,
  ctx,
  roomId,
  capacity,
  onChange,
  onRemove,
}: { state: DraftState; ctx: DraftContext; roomId: string; capacity: number } & Handlers) {
  const reduced = useReducedMotion();
  const entries = state.rooms.flatMap((room, position) => (room.roomId === roomId ? [{ room, index: position + 1 }] : []));
  const showChildren = (state.stay.party?.children ?? 0) > 0;

  return (
    <motion.div
      initial={reduced ? false : { height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="overflow-hidden"
    >
      <div className="px-4 pb-1.5 pt-4 md:px-6">
        <h4 className="booking-plain-heading text-[15px] font-bold">{entries.length > 1 ? texts.titleMany : texts.titleOne}</h4>
        <ul>
          {entries.map(({ room, index }) => {
            const taken = room.adults + room.children;
            const warn = room.adults < 1;
            return (
              <li key={room.key} className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-black/8 py-3.5 first:mt-3">
                <div className="min-w-0 flex-[1_1_100%] md:flex-[0_0_11rem]">
                  <p className="text-[15px] font-semibold">{texts.room({ index })}</p>
                  <p className={`text-[13px] leading-snug ${warn ? "booking-amber-text font-semibold" : "text-foreground/70"}`}>
                    {room.adults < 1 && room.children > 0 ? texts.noAdult : taken === 0 ? texts.empty : texts.occupancy({ taken, capacity })}
                  </p>
                </div>
                <GuestCounter state={state} ctx={ctx} room={room} kind="adults" index={index} onChange={onChange} />
                {(showChildren || room.children > 0) && <GuestCounter state={state} ctx={ctx} room={room} kind="children" index={index} onChange={onChange} />}
                <button
                  type="button"
                  aria-label={texts.removeLabel({ index })}
                  onClick={() => onRemove(room.key)}
                  className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm text-foreground/75 transition hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                  {texts.remove}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </motion.div>
  );
}
