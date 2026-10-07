"use client";

import type { ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { adultsWord, childrenWord, guestsGenitiveLabel } from "@/components/booking/formatting";
import { FlowBar } from "@/components/booking-flow/FlowBar";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import { RoomPhoto, type BookingRoom } from "@/components/booking-flow/RoomParts";
import { roomsIssueText } from "@/components/booking-flow/flowTexts";
import {
  distribution,
  guestAddBlock,
  guestsIssues,
  roomsIssues,
  type DraftContext,
  type DraftRoom,
  type DraftState,
  type GuestAddBlock,
} from "@/lib/bookingDraft";

interface Props {
  rooms: BookingRoom[];
  state: DraftState;
  ctx: DraftContext;
  onChange: (key: string, kind: "adults" | "children", delta: 1 | -1) => void;
  onBackToRooms: () => void;
}

const flow = siteConfig.booking.flow;
const texts = flow.distribute;

function guestBlockText(block: GuestAddBlock): string {
  switch (block.code) {
    case "no_party":
      return flow.summary.noGuestsReason;
    case "all_distributed":
      return block.kind === "adults" ? texts.allAdults : texts.allChildren;
    case "room_full":
      return texts.roomFull({ guestsLabel: guestsGenitiveLabel(block.capacity) });
    case "technical_limit":
      return texts.technicalLimit;
  }
}

/**
 * «2 взрослых · 1 ребёнок» — только то, что не нулевое. `accusative` — после «уберите»: у единицы
 * винительный падеж одушевлённого другой («1 взрослого», «1 ребёнка»), у остальных чисел тот же.
 */
function partsLabel(adults: number, children: number, accusative = false): string {
  const one = (n: number) => n % 10 === 1 && n % 100 !== 11;
  const adultsText = accusative && one(adults) ? "взрослого" : adultsWord(adults);
  const childrenText = accusative && one(children) ? "ребёнка" : childrenWord(children);
  return [adults > 0 ? `${adults} ${adultsText}` : null, children > 0 ? `${children} ${childrenText}` : null]
    .filter(Boolean)
    .join(" · ");
}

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
  const label = texts[kind];
  const block = guestAddBlock(state, ctx, room.key, kind);
  const reasonId = `booking-guests-${room.key}-${kind}`;
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{label}</p>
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
      {block && (
        <p id={reasonId} className="mt-2 text-sm text-foreground/75">
          {guestBlockText(block)}
        </p>
      )}
    </div>
  );
}

function RemainingBanner({ state }: { state: DraftState }) {
  const left = distribution(state);
  const short = { adults: Math.max(0, left.remainingAdults), children: Math.max(0, left.remainingChildren) };
  const over = { adults: Math.max(0, -left.remainingAdults), children: Math.max(0, -left.remainingChildren) };
  const hasShort = short.adults > 0 || short.children > 0;
  const hasOver = over.adults > 0 || over.children > 0;

  let content: ReactNode;
  if (!hasShort && !hasOver) content = texts.allDone;
  else {
    content = (
      <>
        {hasShort && <span className="block">{texts.remaining({ partsLabel: partsLabel(short.adults, short.children) })}</span>}
        {hasOver && <span className="block">{texts.excess({ partsLabel: partsLabel(over.adults, over.children, true) })}</span>}
      </>
    );
  }
  const done = !hasShort && !hasOver;

  return (
    <div
      role="status"
      className={`mt-6 rounded-2xl border px-5 py-4 text-base font-semibold ${
        done ? "border-black/8 bg-card" : "border-accent/30 bg-accent-soft/50"
      }`}
    >
      {content}
    </div>
  );
}

export function GuestsStep({ rooms, state, ctx, onChange, onBackToRooms }: Props) {
  const issues = guestsIssues(state, ctx);
  const roomProblems = roomsIssues(state, ctx);
  const single = state.rooms.length === 1;

  const first = issues[0];
  const left = distribution(state);
  const blockingText =
    roomProblems.length > 0
      ? texts.roomsInvalid
      : !first
        ? null
        : first.code === "remaining"
          ? left.remainingAdults < 0 || left.remainingChildren < 0
            ? texts.excess({
                partsLabel: partsLabel(Math.max(0, -left.remainingAdults), Math.max(0, -left.remainingChildren), true),
              })
            : texts.remaining({
                partsLabel: partsLabel(Math.max(0, left.remainingAdults), Math.max(0, left.remainingChildren)),
              })
          : first.code === "room_no_adult"
            ? texts.roomNoAdult
            : texts.roomOverCapacity({ guestsLabel: guestsGenitiveLabel(first.capacity) });

  return (
    <>
      {roomProblems.length > 0 && (
        <div role="alert" className="mt-6 rounded-2xl border border-red-700/30 bg-card px-5 py-4 text-sm">
          <p className="font-medium text-red-700">{texts.roomsInvalid}</p>
          <ul className="mt-2 list-disc pl-5 text-red-700">
            {roomProblems.map((issue, index) => (
              <li key={`${issue.code}-${index}`}>{roomsIssueText(issue, { roomName: (id) => rooms.find((room) => room.id === id)?.name })}</li>
            ))}
          </ul>
          <Button size="sm" className="mt-3" onClick={onBackToRooms}>
            {flow.actions.backToRooms}
          </Button>
        </div>
      )}

      <RemainingBanner state={state} />
      {single && <p className="mt-3 text-sm text-foreground/70">{texts.singleRoom}</p>}

      <ol className="mt-6 flex flex-col gap-5">
        {state.rooms.map((room, index) => {
          const category = rooms.find((candidate) => candidate.id === room.roomId);
          const roomIndex = index + 1;
          const problems = issues.filter((issue) => issue.code !== "remaining" && issue.key === room.key);
          return (
            <li
              key={room.key}
              aria-labelledby={`booking-guests-title-${room.key}`}
              className={`overflow-hidden rounded-2xl border bg-card ${
                problems.length > 0 && room.adults + room.children > 0 ? "border-red-700/40" : "border-black/8"
              }`}
            >
              <div className="grid md:grid-cols-[200px_minmax(0,1fr)] lg:grid-cols-[200px_minmax(0,1fr)_minmax(0,420px)]">
                {category && <RoomPhoto room={category} className="aspect-[16/9] md:aspect-auto md:min-h-[150px]" />}
                <div className="min-w-0 p-5 md:p-6">
                  <p className="text-xs font-medium uppercase tracking-wide text-foreground/65">{texts.roomTitle({ index: roomIndex })}</p>
                  <h3 id={`booking-guests-title-${room.key}`} className="mt-1 text-xl font-semibold leading-tight">
                    {category?.name ?? room.roomId}
                  </h3>
                  {category && (
                    <p className="mt-1.5 text-sm text-foreground/70">
                      {texts.maxGuests({ guestsLabel: guestsGenitiveLabel(category.capacity) })}
                    </p>
                  )}
                  {problems.map((issue) => (
                    // Пустой номер — подсказка, а не ошибка: красным только когда в нём уже кто-то есть
                    <p
                      key={issue.code}
                      className={`mt-3 text-sm ${room.adults + room.children > 0 ? "text-red-700" : "text-foreground/75"}`}
                    >
                      {issue.code === "room_no_adult"
                        ? texts.roomNoAdult
                        : issue.code === "room_over_capacity"
                          ? texts.roomOverCapacity({ guestsLabel: guestsGenitiveLabel(issue.capacity) })
                          : null}
                    </p>
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-5 border-t border-black/8 p-5 sm:grid-cols-2 md:col-span-2 md:px-6 lg:col-span-1 lg:border-l lg:border-t-0">
                  <GuestCounter state={state} ctx={ctx} room={room} kind="adults" roomIndex={roomIndex} onChange={onChange} />
                  <GuestCounter state={state} ctx={ctx} room={room} kind="children" roomIndex={roomIndex} onChange={onChange} />
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <FlowBar>
        <div className="flex gap-3 md:contents">
          <Button
            variant="outline"
            onClick={onBackToRooms}
            aria-label={flow.actions.backToRooms}
            className="max-md:flex-1 max-md:px-3"
          >
            <span aria-hidden>←</span>
            <span className="md:hidden" aria-hidden>
              Назад
            </span>
            <span className="max-md:hidden" aria-hidden>
              {flow.actions.backToRooms}
            </span>
          </Button>
          <Button
            emphasis="strong"
            aria-disabled
            aria-describedby="booking-guests-next-reason"
            className="cursor-not-allowed opacity-60 max-md:flex-[2] max-md:px-3 md:order-last"
            onClick={(event) => event.preventDefault()}
          >
            {flow.actions.next}
            <span aria-hidden>→</span>
          </Button>
        </div>
        {/* Следующий шаг (услуги) — этап 4б: кнопка не нажимается всегда, подпись называет это
            честно. Если распределение неверное, причина названа и в плашке над списком — на
            телефоне здесь она остаётся только для скринридера */}
        <p id="booking-guests-next-reason" className="text-xs text-foreground/65 md:order-2 md:ml-auto md:text-right">
          {blockingText && <span className="block text-red-700 max-md:sr-only md:text-sm">{blockingText}</span>}
          {flow.actions.nextSoon}
        </p>
      </FlowBar>
    </>
  );
}
