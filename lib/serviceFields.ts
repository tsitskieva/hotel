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
  /** Текст pop-up подробностей */
  popupDescription: 1000,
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

/**
 * Публичная модель услуги (services.public_visible, representation и т. д.). Хранится заранее:
 * сайт и админка начнут её читать и писать на следующих шагах. Представление — ровно одно; у
 * скрытой услуги оно может быть задано и сохраняется, обязательно — только у показанной на сайте.
 * Статус услуги — прежняя колонка card_status (CARD_STATUSES выше, пусто — «Без статуса»).
 */
export const SERVICE_REPRESENTATIONS = ["ordinary", "key", "expanded"] as const;
export type ServiceRepresentation = (typeof SERVICE_REPRESENTATIONS)[number];

export const SERVICE_REPRESENTATION_LABELS: Record<ServiceRepresentation, string> = {
  ordinary: "Обычная",
  key: "Ключевая",
  expanded: "Расширенная",
};

/** Что предлагает pop-up подробностей после просмотра */
export const SERVICE_POPUP_ACTIONS = ["none", "contact"] as const;
export type ServicePopupAction = (typeof SERVICE_POPUP_ACTIONS)[number];

export const SERVICE_POPUP_ACTION_LABELS: Record<ServicePopupAction, string> = {
  none: "Ничего",
  contact: "Связаться с отелем",
};

/**
 * Сколько показанных на сайте услуг может быть у представления: ключевых 0 или от keyMin до keyMax,
 * расширенных до expandedMax. Скрытая с сайта услуга лимит не занимает
 */
export const SERVICE_PUBLIC_LIMITS = {
  keyMin: 2,
  keyMax: 4,
  expandedMax: 3,
  /**
   * Текст показанной ключевой карточки — не длиннее (решение владельца, шаг C4): карточка краткая.
   * Само поле хранит до SERVICE_LIMITS.detailDescription: скрытая или не ключевая услуга длинный текст
   * не теряет, но показать её ключевой, пока текст длиннее, нельзя
   */
  keyTeaserMax: 300,
  /**
   * Сколько фактов показывает ключевая карточка — первые по порядку владельца (решение владельца,
   * правка C6). Окно подробностей показывает все. Отдельного набора фактов карточки нет
   */
  keyCardFacts: 2,
} as const;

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
