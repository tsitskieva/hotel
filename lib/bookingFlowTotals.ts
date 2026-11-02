import { calculateBreakdown, nightsBetween, type PricingLine } from "@/lib/pricing";
import type { DraftState } from "@/lib/bookingDraft";
import type { ServiceRecord } from "@/types";

/**
 * Предварительная стоимость заявки на странице `/booking` — ровно та же арифметика, что считает
 * сервер при приёме (lib/pricing.ts: calculateBreakdown), по ценам, которые страница получила с
 * сервера. Второго алгоритма здесь нет: гости номера — взрослые и дети вместе, услуги — на всех
 * гостей номера и весь период, как считали всегда. Итог показывается как предварительный; сумму
 * записи определяет сервер.
 */

/** Услуга, которую страница предлагает добавить к заявке (услуги формы из базы) */
export type BookingService = Pick<ServiceRecord, "id" | "name" | "description" | "price" | "unit" | "bookingScope" | "category">;

export interface PricedRoom {
  key: string;
  index: number;
  roomId: string;
  name: string;
  adults: number;
  children: number;
  guests: number;
  /** Услуги номера: выбранные, которые есть в предложении. В первом номере — и услуги всей заявки */
  services: { service: BookingService; line: PricingLine }[];
  /** Проживание без услуг */
  stayAmount: number;
  servicesAmount: number;
  total: number;
}

export interface DraftTotals {
  nights: number;
  rooms: PricedRoom[];
  stayAmount: number;
  servicesAmount: number;
  total: number;
  /** Выбранные услуги, которых нет в предложении: в сумму не входят, их нужно убрать */
  missingServiceIds: string[];
}

export function draftTotals(
  state: Pick<DraftState, "stay" | "rooms">,
  categories: readonly { id: string; name: string; pricePerNight: number }[],
  services: readonly BookingService[]
): DraftTotals {
  const { checkIn, checkOut } = state.stay;
  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;
  const missing = new Set<string>();

  const rooms = state.rooms.flatMap((room, index): PricedRoom[] => {
    const category = categories.find((candidate) => candidate.id === room.roomId);
    // Без дат номер всё равно в заявке: строка есть, сумм нет (ночей 0)
    if (!category) return [];
    const chosen = room.services.flatMap((id) => {
      const service = services.find((candidate) => candidate.id === id);
      if (!service) missing.add(id);
      return service ? [service] : [];
    });
    const guests = room.adults + room.children;
    const lines = calculateBreakdown({
      pricePerNight: category.pricePerNight,
      nights,
      guests,
      services: chosen.map((service) => ({ ...service, photo: "" })),
    });
    const [stay, ...extra] = lines;
    const servicesAmount = extra.reduce((sum, line) => sum + line.amount, 0);
    return [
      {
        key: room.key,
        index,
        roomId: room.roomId,
        name: category.name,
        adults: room.adults,
        children: room.children,
        guests,
        services: chosen.map((service, i) => ({ service, line: extra[i] })),
        stayAmount: stay.amount,
        servicesAmount,
        total: stay.amount + servicesAmount,
      },
    ];
  });

  return {
    nights,
    rooms,
    stayAmount: rooms.reduce((sum, room) => sum + room.stayAmount, 0),
    servicesAmount: rooms.reduce((sum, room) => sum + room.servicesAmount, 0),
    total: rooms.reduce((sum, room) => sum + room.total, 0),
    missingServiceIds: [...missing],
  };
}

/** Услуга в сводке заявки: одна строка на услугу, в каких бы номерах она ни была */
export interface ServiceSummaryLine {
  service: BookingService;
  /** Номера заявки с этой услугой, с единицы */
  roomNumbers: number[];
  /** Услуга есть во всех номерах заявки */
  allRooms: boolean;
  /** Услуга всей заявки: она в первом номере, но не «для номера 1», и подпись это не утверждает */
  requestLevel: boolean;
  /** Гостей в этих номерах */
  guests: number;
  /** Сумма готовых строк расчёта: отдельной арифметики здесь нет, итог с сервером разойтись не может */
  amount: number;
}

export function serviceSummaryLines(totals: Pick<DraftTotals, "rooms">): ServiceSummaryLine[] {
  const lines = new Map<string, ServiceSummaryLine>();
  for (const room of totals.rooms) {
    for (const { service, line } of room.services) {
      const entry = lines.get(service.id) ?? { service, roomNumbers: [], allRooms: false, requestLevel: service.bookingScope === "request", guests: 0, amount: 0 };
      entry.roomNumbers.push(room.index + 1);
      entry.guests += room.guests;
      entry.amount += line.amount;
      lines.set(service.id, entry);
    }
  }
  return [...lines.values()].map((entry) => ({ ...entry, allRooms: entry.roomNumbers.length === totals.rooms.length }));
}

/** Тело `POST /api/bookings` (реальный формат, `parseGuestRequest`): новое тело с `rooms` */
export function bookingRequestBody(state: Pick<DraftState, "stay" | "rooms" | "contact">) {
  const { checkIn, checkOut } = state.stay;
  return {
    checkIn,
    checkOut,
    rooms: state.rooms.map((room) => ({
      roomId: room.roomId,
      adults: room.adults,
      children: room.children,
      upsellIds: room.services,
    })),
    guestName: state.contact.name.trim(),
    contact: state.contact.phone.trim(),
    contactEmail: state.contact.email.trim(),
  };
}
