import { formCategoryOf } from "@/lib/bookingFormSettings";
import type { BookingService } from "@/lib/bookingFlowTotals";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import type { ServiceCategoryIcon } from "@/types";

/**
 * Раскладка услуг на шаге «Услуги и контакты» (задание, разделы 8.2–8.5). Чистые правила без базы и React: что показать и
 * в каком блоке. Услуга всей заявки стоит только в «Для всей заявки», услуга «на номер» — только в номерах: это и
 * есть граница, которую гость не может перейти на экране. Редьюсер держит её же (`lib/bookingDraft.ts`).
 */

export interface FormCategory {
  key: ServiceCategoryKey;
  name: string;
  icon: ServiceCategoryIcon;
}

export interface FormServiceGroup {
  category: FormCategory;
  services: BookingService[];
}

/** Несколько номеров: две части блока. Порядок услуг прежний — порядок формы */
export function splitFormServices(services: readonly BookingService[]): { requestLevel: BookingService[]; perRoom: BookingService[] } {
  return {
    requestLevel: services.filter((service) => service.bookingScope === "request"),
    perRoom: services.filter((service) => service.bookingScope !== "request"),
  };
}

/** Группы в порядке категорий владельца; пустых нет. Услуга без категории стоит в группе по умолчанию (`formCategoryOf`) */
export function groupFormServices(services: readonly BookingService[], categories: readonly FormCategory[]): FormServiceGroup[] {
  return categories.flatMap((category) => {
    const inGroup = services.filter((service) => formCategoryOf(service) === category.key);
    return inGroup.length > 0 ? [{ category, services: inGroup }] : [];
  });
}

/** Самая низкая ненулевая цена группы; `null` — все бесплатные: «от 0 ₽» гостю ничего не скажет */
export function lowestPrice(services: readonly BookingService[]): number | null {
  const paid = services.filter((service) => service.price > 0).map((service) => service.price);
  return paid.length > 0 ? Math.min(...paid) : null;
}
