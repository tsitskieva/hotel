import type { Service, ServiceUnit } from "@/types";

export interface PricingInput {
  pricePerNight: number;
  nights: number;
  guests: number;
  services: Service[];
}

/**
 * Одна строка расчёта — номер или услуга.
 * Названий здесь намеренно нет: подписи собирает UI, чтобы правила тарификации
 * не зависели от текстов и оставались общими для клиента и сервера.
 */
export interface PricingLine {
  kind: "room" | "service";
  /** id услуги; у строки номера — null */
  serviceId: string | null;
  /** Сколько единиц тарифа: ночей, гостей или гость × ночь */
  quantity: number;
  unitPrice: number;
  amount: number;
}

/** Сколько раз тариф услуги укладывается в бронь — единственное место с этими правилами. */
function serviceQuantity(unit: ServiceUnit, nights: number, guests: number): number {
  switch (unit) {
    case "once":
      return 1;
    case "per_night":
      return nights;
    case "per_person":
      return guests;
    case "per_person_per_night":
      return guests * nights;
    default:
      return 0;
  }
}

/**
 * Стоимость проживания в номере: цена за ночь × ночи. Единственное место этой арифметики —
 * её используют строка номера в разбивке ниже и `calculateRoomTotal`.
 */
function roomAmount(pricePerNight: number, nights: number): number {
  return pricePerNight * nights;
}

/**
 * Построчный расчёт для итоговой зоны виджета.
 * calculateTotal суммирует ровно эти строки, поэтому показанная гостю разбивка
 * не может разойтись с итогом.
 */
export function calculateBreakdown({
  pricePerNight,
  nights,
  guests,
  services,
}: PricingInput): PricingLine[] {
  const lines: PricingLine[] = [
    {
      kind: "room",
      serviceId: null,
      quantity: nights,
      unitPrice: pricePerNight,
      amount: roomAmount(pricePerNight, nights),
    },
  ];

  for (const service of services) {
    const quantity = serviceQuantity(service.unit, nights, guests);
    lines.push({
      kind: "service",
      serviceId: service.id,
      quantity,
      unitPrice: service.price,
      amount: service.price * quantity,
    });
  }

  return lines;
}

/**
 * Общая функция для клиента (живой пересчёт в форме) и сервера
 * (авторитетный пересчёт при создании брони) — суммы не могут разойтись,
 * потому что это один и тот же код.
 */
export function calculateTotal(input: PricingInput): number {
  return calculateBreakdown(input).reduce((sum, line) => sum + line.amount, 0);
}

/**
 * Стоимость проживания в номере без услуг. От числа гостей не зависит (гости влияют только на
 * услуги «за человека»), поэтому годится там, где состав гостей неизвестен: подборка по датам,
 * ближайшие свободные даты, карточка категории. Это тот же расчёт, что строка номера в
 * `calculateBreakdown`, а не второй.
 */
export function calculateRoomTotal({ pricePerNight, nights }: Pick<PricingInput, "pricePerNight" | "nights">): number {
  return roomAmount(pricePerNight, nights);
}

/**
 * Ночи между двумя календарными датами. `new Date("ГГГГ-ММ-ДД")` по спецификации —
 * полночь UTC (а не локальная), причём для обеих границ одинаково, поэтому разность точная
 * и от часового пояса не зависит. Суффикс времени здесь добавлять нельзя: `T00:00:00` без `Z`
 * дал бы локальную полночь и вернул бы зависимость от пояса.
 */
export function nightsBetween(checkIn: string, checkOut: string): number {
  const inDate = new Date(checkIn);
  const outDate = new Date(checkOut);
  const ms = outDate.getTime() - inDate.getTime();
  return Math.round(ms / (1000 * 60 * 60 * 24));
}
