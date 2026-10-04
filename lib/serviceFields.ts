import type { ServiceStatus, ServiceUnit } from "@/types";

/**
 * Поля услуги для админки и проверки ввода (задача 20, этап 9). Без базы: модуль читают и
 * браузер (редактор), и сервер (lib/validation.ts, lib/db/services.ts).
 */

export const SERVICE_LIMITS = {
  name: 120,
  description: 500,
  displayName: 120,
  detailDescription: 1000,
  schedule: 80,
  /** Сколько коротких фактов у карточки */
  details: 6,
  detail: 80,
  note: 300,
  price: 10_000_000,
} as const;

/** Как считается цена услуги в заявке — те же правила, что в lib/pricing.ts */
export const UNIT_LABELS: Record<ServiceUnit, string> = {
  once: "Разово за бронь",
  per_night: "За каждую ночь",
  per_person: "С человека",
  per_person_per_night: "С человека за ночь",
};

export const SERVICE_UNITS = ["once", "per_night", "per_person", "per_person_per_night"] as const satisfies readonly ServiceUnit[];

/** Бейдж карточки; подписи на сайте — servicesPage.statusLabels в конфиге */
export const CARD_STATUSES = ["included", "paid", "on_request"] as const satisfies readonly ServiceStatus[];

export const CARD_STATUS_LABELS: Record<ServiceStatus, string> = {
  included: "Включено",
  paid: "За доплату",
  on_request: "По запросу",
};

/** Витрина услуги — карточка на странице «Услуги». Пустое поле — null */
export interface ServiceShowcaseFields {
  /** Заголовок карточки; null — карточка показывает название услуги */
  displayName: string | null;
  /** Текст карточки; без него карточку не показать */
  detailDescription: string | null;
  cardStatus: ServiceStatus | null;
  schedule: string | null;
  details: string[];
  note: string | null;
}
