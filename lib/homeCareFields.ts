import { SERVICE_MEDIA_ALT_MAX } from "@/lib/serviceMedia";

/**
 * Блок «Сервис и забота» на главной — поля, лимиты и правила, которым не нужна база: их читают и
 * браузер (экран «Услуги → На главной»), и сервер (запись lib/db/homeCare.ts, читатель сайта
 * lib/homeCare.ts). Модель — комментарий к таблице home_care_block в lib/db/schema.sql.
 */

/** Значение showcase_placements.block у «Сервиса и заботы» */
export const HOME_CARE_BLOCK = "home_care";

export const HOME_CARE_LIMITS = {
  eyebrow: 80,
  heading: 120,
  intro: 400,
  /** Свой текст пункта на главной */
  teaser: 120,
  /**
   * Публичный текст услуги подставляется вместо своего, только если не длиннее: пункт на главной —
   * одна-две строки, длинный текст не обрезается, а остаётся без подстановки
   */
  fallbackMax: 120,
  /** Сохранённых размещений, включая недоступные гостю (они занимают место) */
  itemsMax: 4,
  /** Доступных гостю услуг, с которых блок показывается */
  availableMin: 2,
  alt: SERVICE_MEDIA_ALT_MAX,
} as const;

/** Пункт в записи: свой текст пустой — своего текста нет */
export interface HomeCareItemInput {
  serviceId: string;
  teaser: string | null;
  /**
   * Временно скрыто с главной. Не прислано — остаётся как сохранено (у новой услуги — показывается): запись, не знающая о
   * скрытии, его не сбрасывает
   */
  hidden?: boolean;
}

/** Фото блока в записи: подпись пустая — на сайте заголовок блока */
export interface HomeCarePhotoInput {
  mediaId: number;
  alt: string | null;
}

/** Весь черновик экрана — одна запись: тексты, показ, фото, состав и порядок */
export interface HomeCareInput {
  enabled: boolean;
  eyebrow: string | null;
  heading: string | null;
  intro: string | null;
  photo: HomeCarePhotoInput | null;
  items: HomeCareItemInput[];
}

/** Строка без краёв; пустая — null (так хранит база) */
export function normalizeText(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  return value === "" ? null : value;
}

/**
 * Какой текст пункт покажет гость: свой → публичный текст выбранного представления услуги, если он не
 * длиннее fallbackMax → ничего. Внутреннее описание услуги не используется никогда.
 * `source` — откуда текст, `tooLong` — публичный текст есть, но слишком длинный для главной.
 */
export interface HomeCareText {
  text: string | null;
  source: "own" | "service" | null;
  tooLong: boolean;
}

export function resolveHomeCareText(own: string | null | undefined, publicTeaser: string | null | undefined): HomeCareText {
  const mine = normalizeText(own);
  if (mine) return { text: mine, source: "own", tooLong: false };
  const fallback = normalizeText(publicTeaser);
  if (!fallback) return { text: null, source: null, tooLong: false };
  if (fallback.length > HOME_CARE_LIMITS.fallbackMax) return { text: null, source: null, tooLong: true };
  return { text: fallback, source: "service", tooLong: false };
}

/**
 * Почему блока нет на сайте; пусто — гость его видит. Условия: показ включён, заголовок, фото и
 * не меньше availableMin доступных гостю услуг. Неполный блок сохранить можно — причина видна владельцу.
 */
export function homeCareHiddenReasons(state: { enabled: boolean; heading: string | null; hasPhoto: boolean; availableCount: number }): string[] {
  const reasons: string[] = [];
  if (!state.enabled) reasons.push("показ блока выключен");
  if (!state.heading?.trim()) reasons.push("нет заголовка");
  if (!state.hasPhoto) reasons.push("нет фото");
  if (state.availableCount < HOME_CARE_LIMITS.availableMin) {
    const min = HOME_CARE_LIMITS.availableMin;
    reasons.push(state.availableCount === 0 ? `нет доступных услуг. Добавьте минимум ${min}` : `доступна только ${state.availableCount} услуга. Для показа нужны минимум ${min}`);
  }
  return reasons;
}

/**
 * Предупреждение рядом со счётчиками экрана: что будет с блоком на сайте. Причины — те же, что у читателя
 * сайта (homeCareHiddenReasons), поэтому «показан» обещается, только когда их нет. Есть несохранённые
 * изменения — это результат ПОСЛЕ сохранения, текущее состояние опубликованного блока названо отдельно.
 * null — предупреждать не о чем.
 */
export function homeCareWarning(draftReasons: string[], dirty: boolean, publishedShown: boolean): string | null {
  if (draftReasons.length === 0) return null;
  const why = draftReasons.join("; ");
  if (!dirty) return `Блок не будет показан: ${why}.`;
  return `После сохранения блок не будет показан: ${why}. Это результат несохранённых изменений; сейчас на сайте ${publishedShown ? "блок показан" : "блока нет"}.`;
}

/** Услуга на экране администратора: и в списке выбранных, и в окне выбора */
export interface HomeCareCandidate {
  id: string;
  /** Заголовок на сайте по действующему представлению; у недоступной — заголовок услуги в админке */
  title: string;
  /** Название услуги (оно может отличаться от заголовка) */
  name: string;
  /** Услуга видна гостю сейчас: ответ публичных читателей */
  available: boolean;
  /** Почему не видна; null — видна */
  reason: string | null;
  /** Публичный текст услуги, который подставится вместо своего, если он короткий */
  publicTeaser: string | null;
  /** Публичный текст есть, но длиннее fallbackMax — без подстановки */
  fallbackTooLong: boolean;
}

/** Выбранный пункт в черновике: свой текст пустой — своего текста нет */
export interface HomeCareDraftItem {
  serviceId: string;
  teaser: string;
  /** Временно скрыто с главной: размещение, текст и порядок сохранены, место в лимите занято */
  hidden: boolean;
}

export interface HomeCareAdminState {
  /** Версия строки: форма присылает её обратно, запись сверяет */
  version: string;
  enabled: boolean;
  eyebrow: string;
  heading: string;
  intro: string;
  photo: { mediaId: number; path: string; alt: string } | null;
  /** Сохранённые размещения по порядку, включая недоступные гостю услуги */
  items: HomeCareDraftItem[];
  /** Все услуги — для заголовков, причин и окна выбора */
  candidates: HomeCareCandidate[];
  /** Сколько выбранных услуг гость видит сейчас: доступны по правилам сайта и не скрыты с главной */
  availableCount: number;
  /** Пусто — блок на сайте показан */
  hiddenReasons: string[];
}

/** Тело PUT /api/admin/services/home-care */
export interface HomeCareRequest extends HomeCareInput {
  expectedVersion: string;
}
