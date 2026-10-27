import { createHash } from "node:crypto";
import { restaurantConfig } from "@/config/restaurant.config";
import { siteConfig } from "@/config/site.config";
import { db } from "@/lib/db";
import {
  deleteMenuFile,
  putMenuFile,
  readMenuFile,
  readMenuHead,
  readMenuSlot,
  readMenuSlots,
  type MenuFile,
  type MenuWrite,
} from "@/lib/db/restaurantMenu";
import { getServiceById } from "@/lib/db/services";
import { readHours, replaceHours, type HoursInput, type HoursSnapshot, type HoursWrite } from "@/lib/db/restaurantHours";
import { getResolvedDepartmentChannels } from "@/lib/hotelDepartmentContacts";
import { isMenuSlot, type MenuSlotState, type RestaurantMenuSlot } from "@/lib/restaurantMenu";
import { buildHomeRestaurant, buildRestaurantSummary, buildRestaurantView, resolveCtaButton, type HomeRestaurant, type RestaurantSummary, type RestaurantView } from "@/lib/restaurantPage";
import { isSectionPageAvailable } from "@/lib/sitePages";
import { isSectionAvailable } from "@/lib/siteSections";

/**
 * Страница «Ресторан» для сайта и админки: чтение часов и меню, запись и сборка страницы. Серверные компоненты и ручки
 * зовут эти функции; правила записи — lib/db/restaurantHours.ts и lib/db/restaurantMenu.ts, правила показа —
 * lib/restaurantPage.ts, правила текста часов — lib/restaurantHours.ts. Часы — обычный текст владельца, на сайте показываются как есть.
 * Источник страницы и карточки `/about` один.
 *
 * Страница, `/about` и выдача PDF собираются на каждый запрос (force-dynamic), поэтому сбрасывать кеш страниц после записи не
 * нужно: ни одна предсобранная страница (`/legal/details`, 404, `/info/*`) данных ресторана не показывает.
 */

const SLOTS_IN_USE: readonly RestaurantMenuSlot[] = restaurantConfig.menu.items.map((item) => item.slot);

/** Позиция меню предусмотрена студией: непредусмотренная не показывается, не отдаётся и владельцем не правится */
export const isMenuSlotInUse = (slot: string): slot is RestaurantMenuSlot => isMenuSlot(slot) && SLOTS_IN_USE.includes(slot);

/** Завтрак в ресторане включён студией: только тогда есть блок и часы завтрака */
export const isBreakfastEnabled = (): boolean => restaurantConfig.breakfast !== null;

/** Раздел «Ресторан» доступен гостю (включён студией): иначе страницы и файлов меню нет */
export const isRestaurantAvailable = (): boolean => isSectionAvailable("restaurant");

let warnedMissing = false;

/** Каналы связи ресторана: подразделение → основной контакт отеля. Неверная привязка (`missing`) пишется в журнал один раз */
function getChannels() {
  const channels = getResolvedDepartmentChannels(restaurantConfig.contact.departmentId);
  if (channels.lookup === "missing" && !warnedMissing) {
    warnedMissing = true;
    console.warn(
      `[restaurant] контакт подразделения id=${restaurantConfig.contact.departmentId} из config/restaurant.config.ts не найден — используется основной контакт отеля`
    );
  }
  return channels;
}

/**
 * Услугу завтрака сейчас можно выбрать в форме заявки: форма предлагает активные услуги (`is_active` — «Предлагать гостям в форме
 * заявки» в «Услуги → Форма заявки», владелец включает и выключает её сам). Состояние только читается; форма заявки не меняется.
 * Студия не назначила услугу или её нет — нельзя (факт скажет «можно заказать дополнительно»).
 */
function isBreakfastBookable(): boolean {
  const id = restaurantConfig.breakfast?.terms.serviceId;
  return id ? getServiceById(id)?.isActive === true : false;
}

function servicesHref(): string | null {
  if (!isSectionPageAvailable("services")) return null;
  return siteConfig.sections.find((section) => section.key === "services")?.path ?? null;
}

/** Страница: часы и меню из базы, каналы связи из контактов, слова и фото из конфига студии */
export function getRestaurantPage(): RestaurantView {
  const hours = readHours(db);
  const menu = readMenuSlots(db).flatMap((state) => (state.bytes !== null && isMenuSlotInUse(state.slot) ? [{ slot: state.slot, bytes: state.bytes }] : []));
  return buildRestaurantView({
    config: restaurantConfig,
    restaurantHours: hours.restaurant,
    breakfastHours: hours.breakfast,
    menu,
    channels: getChannels(),
    servicesHref: servicesHref(),
    breakfastBookable: isBreakfastBookable(),
  });
}

/**
 * Карточка ресторана для других страниц (`/about`, позже главная) из того же источника, что страница. Раздел выключен
 * студией — null: карточки нет вовсе.
 */
export function getRestaurantSummary(): (RestaurantSummary & { href: string }) | null {
  const section = siteConfig.sections.find((entry) => entry.key === "restaurant");
  if (!section || !isRestaurantAvailable() || !section.path.trim()) return null;
  return { ...buildRestaurantSummary(restaurantConfig, readHours(db).restaurant), href: section.path };
}

/**
 * Блок «Ресторан» на главной. Включается разделом «Ресторан» (`siteConfig.sections`), своего переключателя нет; часы и меню — те же
 * данные, что у страницы ресторана. Раздел выключен — null: блока нет вовсе.
 */
export function getHomeRestaurant(): HomeRestaurant | null {
  const section = siteConfig.sections.find((entry) => entry.key === "restaurant");
  if (!section || !isRestaurantAvailable() || !section.path.trim()) return null;
  const menuCount = readMenuSlots(db).filter((state) => state.bytes !== null && isMenuSlotInUse(state.slot)).length;
  return buildHomeRestaurant(restaurantConfig, readHours(db).restaurant, menuCount, section.path);
}

// ── Админка ───────────────────────────────────────────────────────────────────────────────────

export interface RestaurantAdminState {
  hours: HoursSnapshot;
  breakfastEnabled: boolean;
  menu: (MenuSlotState & { label: string })[];
  /** Кнопка «Забронировать стол» на сайте скрыта: у отеля нет подходящего канала связи */
  ctaHidden: boolean;
}

export function getRestaurantAdminState(): RestaurantAdminState {
  const states = readMenuSlots(db);
  return {
    hours: readHours(db),
    breakfastEnabled: isBreakfastEnabled(),
    menu: restaurantConfig.menu.items.map((item) => ({ ...states.find((state) => state.slot === item.slot)!, label: item.label })),
    ctaHidden: resolveCtaButton(restaurantConfig.contact.action, getChannels(), restaurantConfig.hero.bookButtonLabel) === null,
  };
}

export const saveRestaurantHours = (input: HoursInput, version: string): HoursWrite => replaceHours(db, input, version);

const sha256Of = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

export const uploadMenuFile = (slot: RestaurantMenuSlot, revision: number, content: Buffer): MenuWrite =>
  putMenuFile(db, slot, revision, { content, sha256: sha256Of(content) });
export const removeMenuFile = (slot: RestaurantMenuSlot, revision: number): MenuWrite => deleteMenuFile(db, slot, revision);
export const getMenuSlotState = (slot: RestaurantMenuSlot): MenuSlotState => readMenuSlot(db, slot);

// ── Публичная выдача PDF ──────────────────────────────────────────────────────────────────────

/** Подпись позиции для имени файла при скачивании — из конфига студии */
export const menuSlotLabel = (slot: RestaurantMenuSlot): string => restaurantConfig.menu.items.find((item) => item.slot === slot)?.label ?? "Меню";

/** Шаг 1: есть ли файл у позиции и каков его хэш (без чтения файла). Доступность (раздел, позиция) проверяет ручка до этого */
export const readPublicMenuHead = (slot: RestaurantMenuSlot): { sha256: string; bytes: number } | null => readMenuHead(db, slot);
/** Шаг 2: файл позиции */
export const readPublicMenuFile = (slot: RestaurantMenuSlot): MenuFile | null => readMenuFile(db, slot);
