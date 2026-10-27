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
  /** Текст pop-up подробностей (обычная услуга) */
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
   * Короткое описание карточки — один лимит на ключевую (текст карточки, detail_description) и
   * расширенную (текст промо, promo_teaser). На сайте оно показывается целиком, без обрезки, поэтому
   * лимит — единственное, что держит высоту карточки. 120: две строки в самой узкой ячейке пары на
   * широком экране (≈58 знаков в строке), как «короткий текст» блока «Сервис и забота» на главной.
   * Меняется и проверяется по этому числу везде (браузер и запись). Колонки хранят больше
   * (SERVICE_LIMITS.detailDescription, EXPANDED_LIMITS.promoTeaser) — это предел хранения, не правило
   * показа. Прежний длинный текст не обрезается: он остаётся как есть, а владельцу редактор показывает,
   * что его пора сократить; новый или изменённый текст длиннее лимита запись отклоняет
   */
  cardTeaserMax: 120,
  /**
   * Сколько фактов («тегов») у ключевой карточки: показываются все, больше — нельзя. Фактов у услуги
   * вообще до SERVICE_FACTS_MAX; лишние у ключевой не удаляются, их нужно убрать в редакторе
   */
  keyCardFacts: 3,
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
