"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { primaryTone, outlineTone } from "@/components/booking-flow/buttonTones";
import { groupSummaryLabel, partsLabel, serviceCalcLabel, servicePriceParts } from "@/components/booking-flow/flowTexts";
import { CheckIcon } from "@/components/rooms-catalog/CatalogIcons";
import { serviceCategoryIcons } from "@/components/services/ServiceIcons";
import type { BookingFormMode } from "@/lib/bookingFormSettings";
import { groupFormServices, lowestPrice, splitFormServices, type FormCategory } from "@/lib/bookingFormServices";
import type { BookingService, PricedRoom } from "@/lib/bookingFlowTotals";
import { REQUEST_LEVEL_TITLE } from "@/lib/requestServices";

const texts = siteConfig.booking.flow.extras;

interface PickerProps {
  /** Номера заявки с их ценами (`draftTotals`). Услуга всей заявки стоит в первом */
  rooms: PricedRoom[];
  services: readonly BookingService[];
  categories: readonly FormCategory[];
  mode: BookingFormMode;
  nights: number;
  onToggle: (key: string, serviceId: string) => void;
  onAddToAll: (serviceId: string) => void;
}

/** Плавная высота: свёрнутое скрыто `visibility`, клавиатура и скринридер туда не заходят. Отступы строк внутри дают место контуру фокуса */
function Collapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div id={id} className="booking-collapse" data-open={open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`h-5 w-5 shrink-0 text-foreground/75 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** Раскрывающаяся карточка категории или номера: квадрат слева, название, подпись, число выбранного, стрелка */
function DisclosureCard({
  marker,
  title,
  subtitle,
  selected,
  defaultOpen,
  heading: Heading,
  children,
}: {
  marker: ReactNode;
  title: string;
  subtitle: string;
  selected: number;
  defaultOpen: boolean;
  heading: "h3" | "h4";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <section className={`overflow-hidden rounded-[18px] border bg-card ${selected > 0 ? "border-accent-deep/30" : "border-black/8"}`}>
      <Heading className="booking-plain-heading">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((current) => !current)}
          className="flex min-h-11 w-full items-center gap-3 rounded-[18px] px-4 py-3.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent md:gap-4 md:px-5"
        >
          {marker}
          <span className="min-w-0 flex-1">
            <span className="block break-words text-base font-semibold leading-snug md:text-[17px]">{title}</span>
            <span className="mt-0.5 line-clamp-2 block break-words text-sm font-normal text-foreground/75">{subtitle}</span>
          </span>
          {selected > 0 && (
            <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-accent-deep px-1.5 text-[13px] font-bold text-white">
              <span aria-hidden>{selected}</span>
              <span className="sr-only">{texts.selectedCount({ count: selected })}</span>
            </span>
          )}
          <Chevron open={open} />
        </button>
      </Heading>
      <Collapse id={panelId} open={open}>
        {children}
      </Collapse>
    </section>
  );
}

function CategoryMarker({ category }: { category: FormCategory }) {
  const Icon = serviceCategoryIcons[category.icon];
  return (
    <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-accent-soft text-accent-deep md:h-12 md:w-12">
      <Icon className="h-6 w-6" />
    </span>
  );
}

/** Описание в две строки; «подробнее» — только если текст и правда обрезан (проверяется по ширине, а не по числу знаков) */
function ServiceDescription({ text, name }: { text: string; name: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [clipped, setClipped] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    const measure = () => setClipped(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  return (
    <>
      <p ref={ref} className={`mt-0.5 break-words text-sm text-foreground/75 ${expanded ? "" : "line-clamp-2"}`}>
        {text}
      </p>
      {(clipped || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`${expanded ? texts.less : texts.more}: ${name}`}
          onClick={() => setExpanded((current) => !current)}
          className="inline-flex min-h-11 items-center rounded-lg text-sm font-medium text-accent-deep underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {expanded ? texts.less : texts.more}
        </button>
      )}
    </>
  );
}

/** Строка услуги: название, описание, цена, кнопка; под выбранной — расчёт и «Добавить во все номера», если услуга есть не везде */
function ServiceRow({
  service,
  room,
  roomNumber,
  nights,
  allRoomsCount,
  missingElsewhere,
  onToggle,
  onAddToAll,
}: {
  service: BookingService;
  room: PricedRoom;
  /** Номер для подписи кнопки; `null` — услуга не привязана к номеру */
  roomNumber: number | null;
  nights: number;
  allRoomsCount: number;
  /** Услуга есть не во всех номерах: при выборе предлагается добавить в остальные */
  missingElsewhere: boolean;
  onToggle: (key: string, serviceId: string) => void;
  onAddToAll: (serviceId: string) => void;
}) {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const chosen = room.services.find((entry) => entry.service.id === service.id);
  const { price, unit } = servicePriceParts(service);
  const calc = chosen ? serviceCalcLabel(service, chosen.line.amount, room.guests, nights) : null;
  const label = chosen ? texts.removeLabel : texts.addLabel;

  return (
    <li className="px-4 py-3.5 md:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="break-words text-base font-medium leading-snug">{service.name}</p>
          {service.description && <ServiceDescription text={service.description} name={service.name} />}
          <p className="mt-1 text-[15px]">
            <span className="font-semibold tabular-nums">{price}</span>
            {unit && <span className="text-foreground/75"> {unit}</span>}
          </p>
        </div>
        <Button
          ref={toggleRef}
          size="sm"
          variant={chosen ? "accent" : "outline"}
          emphasis="strong"
          aria-label={label({ serviceName: service.name, roomIndex: roomNumber })}
          onClick={() => onToggle(room.key, service.id)}
          className={`min-h-11 shrink-0 whitespace-nowrap px-4 ${chosen ? primaryTone : outlineTone}`}
        >
          {chosen && <CheckIcon className="h-4 w-4" />}
          {chosen ? texts.added : texts.add}
        </Button>
      </div>
      {calc && <p className="mt-2 text-sm tabular-nums text-foreground/75">{calc}</p>}
      {chosen && missingElsewhere && (
        <button
          type="button"
          aria-label={texts.addToAllLabel({ serviceName: service.name, count: allRoomsCount })}
          onClick={() => {
            // Эта кнопка сейчас исчезнет: фокус остаётся на услуге, а не теряется
            toggleRef.current?.focus();
            onAddToAll(service.id);
          }}
          className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border border-dashed border-accent-deep/45 px-3.5 text-sm font-semibold text-accent-deep transition hover:bg-accent-soft/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-deep"
        >
          <span aria-hidden>+</span>
          {texts.addToAll({ count: allRoomsCount })}
        </button>
      )}
    </li>
  );
}

/** Общий список: один номер в заявке или услуги всей заявки. «Категориями» — раскрывающиеся карточки, первая открыта; «Списком» — одна карточка */
function SharedServices({
  services,
  room,
  roomNumber,
  categories,
  mode,
  nights,
  heading,
  onToggle,
  onAddToAll,
}: Pick<PickerProps, "categories" | "mode" | "nights" | "onToggle" | "onAddToAll"> & { services: readonly BookingService[]; room: PricedRoom; roomNumber: number | null; heading: "h3" | "h4" }) {
  const row = (service: BookingService) => (
    <ServiceRow key={service.id} service={service} room={room} roomNumber={roomNumber} nights={nights} allRoomsCount={1} missingElsewhere={false} onToggle={onToggle} onAddToAll={onAddToAll} />
  );

  if (mode === "list") {
    return <ul className="divide-y divide-black/8 rounded-[18px] border border-black/8 bg-card">{services.map(row)}</ul>;
  }
  return (
    <div className="flex flex-col gap-3">
      {groupFormServices(services, categories).map((group, index) => {
        const names = room.services.filter((entry) => group.services.some((service) => service.id === entry.service.id)).map((entry) => entry.service.name);
        return (
          <DisclosureCard
            key={group.category.key}
            marker={<CategoryMarker category={group.category} />}
            title={group.category.name}
            subtitle={groupSummaryLabel(group.services.length, lowestPrice(group.services), names)}
            selected={names.length}
            defaultOpen={index === 0}
            heading={heading}
          >
            <ul className="divide-y divide-black/8 border-t border-black/8">{group.services.map(row)}</ul>
          </DisclosureCard>
        );
      })}
    </div>
  );
}

/** Карточка номера: услуги «на номер». В режиме «Категориями» группы с иконкой и названием не раскрываются: аккордеона в аккордеоне нет */
function RoomServices({
  room,
  rooms,
  services,
  categories,
  mode,
  nights,
  onToggle,
  onAddToAll,
}: Pick<PickerProps, "rooms" | "categories" | "mode" | "nights" | "onToggle" | "onAddToAll"> & { room: PricedRoom; services: readonly BookingService[] }) {
  // В первом номере лежат и услуги всей заявки: они не «для номера 1» и в его подпись не входят
  const own = room.services.filter((entry) => services.some((service) => service.id === entry.service.id));
  const guests = partsLabel(room.adults, room.children);
  const row = (service: BookingService) => (
    <ServiceRow
      key={service.id}
      service={service}
      room={room}
      roomNumber={room.index + 1}
      nights={nights}
      allRoomsCount={rooms.length}
      missingElsewhere={rooms.some((other) => !other.services.some((entry) => entry.service.id === service.id))}
      onToggle={onToggle}
      onAddToAll={onAddToAll}
    />
  );

  return (
    <DisclosureCard
      marker={
        <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-foreground text-lg font-bold text-background md:h-12 md:w-12">
          {room.index + 1}
        </span>
      }
      title={texts.roomTitle({ index: room.index + 1, name: room.name })}
      subtitle={[guests, ...own.map((entry) => entry.service.name)].join(" · ")}
      selected={own.length}
      defaultOpen={room.index === 0}
      heading="h4"
    >
      {mode === "list" ? (
        <ul className="divide-y divide-black/8 border-t border-black/8">{services.map(row)}</ul>
      ) : (
        <div className="border-t border-black/8">
          {groupFormServices(services, categories).map((group) => {
            const Icon = serviceCategoryIcons[group.category.icon];
            return (
              <div key={group.category.key} className="border-b border-black/8 last:border-b-0">
                <p className="flex items-center gap-2 px-4 pt-3.5 text-sm font-semibold text-foreground/75 md:px-5">
                  <Icon aria-hidden className="h-[18px] w-[18px] shrink-0 text-accent-deep" />
                  <span className="min-w-0 break-words">{group.category.name}</span>
                </p>
                <ul className="divide-y divide-black/8">{group.services.map(row)}</ul>
              </div>
            );
          })}
        </div>
      )}
    </DisclosureCard>
  );
}

/**
 * Услуги на шаге 2 (задание, раздел 8). Один номер — один общий список. Несколько — две части: «Для всей заявки» и
 * «Для каждого номера»; пустая часть не показывается. Услуга стоит только в своей части, поэтому положить её не туда
 * нельзя; редьюсер держит то же правило. Состояние раскрытия живёт в карточках: это не данные заявки.
 */
export function ServicePicker({ rooms, services, categories, mode, nights, onToggle, onAddToAll }: PickerProps) {
  const [first] = rooms;
  if (!first) return null;
  const shared = { categories, mode, nights, onToggle, onAddToAll };

  if (rooms.length === 1) {
    return <SharedServices {...shared} services={services} room={first} roomNumber={null} heading="h3" />;
  }

  const { requestLevel, perRoom } = splitFormServices(services);
  return (
    <div className="flex flex-col gap-7">
      {requestLevel.length > 0 && (
        <div>
          <h3 className="text-xl font-semibold">{REQUEST_LEVEL_TITLE}</h3>
          <p className="mb-3.5 mt-0.5 text-[15px] text-foreground/75">{texts.requestIntro}</p>
          <SharedServices {...shared} services={requestLevel} room={first} roomNumber={null} heading="h4" />
        </div>
      )}
      {perRoom.length > 0 && (
        <div>
          <h3 className="text-xl font-semibold">{texts.perRoomHeading}</h3>
          <p className="mb-3.5 mt-0.5 text-[15px] text-foreground/75">{texts.perRoomIntro}</p>
          <div className="flex flex-col gap-3">
            {rooms.map((room) => (
              <RoomServices key={room.key} {...shared} room={room} rooms={rooms} services={perRoom} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
