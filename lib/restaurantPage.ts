import type { ResolvedDepartmentChannels } from "@/lib/departmentChannels";
import { documentDownloadHref, formatDocumentSize } from "@/lib/documentFile";
import { menuUrl, type RestaurantMenuSlot } from "@/lib/restaurantMenu";
import type { ImageAsset } from "@/types";

/**
 * Что показывает страница «Ресторан» (/restaurant) — единственное место, где решается, какой блок виден. Чистый модуль: без
 * базы, без React; его читают страница, карточка `/about` и проверка `npm run check:restaurant`. Порядок блоков задан
 * страницей (app/(site)/restaurant/page.tsx), здесь — наполнение: блок, которому нечего показать, не возвращается, и
 * страница не оставляет для него ни заголовка, ни отступа.
 *
 * Источники не дублируются: часы — только текстовые часы владельца (lib/restaurantHours.ts, показываются как есть), PDF — загруженные позиции
 * меню, каналы связи — принятый resolver контактов (getResolvedDepartmentChannels). Тексты, фото и структуру задаёт студия
 * (config/restaurant.config.ts). Часов подразделения из контактов здесь нет и быть не может: в `ResolvedDepartmentChannels`
 * их нет, расписание ведёт сам раздел.
 */

// ── Конфиг студии ─────────────────────────────────────────────────────────────────────────────

export type RestaurantCtaAction = { type: "call" } | { type: "messenger"; key: "telegram" | "whatsapp" };

export interface RestaurantBreakfastConfig {
  eyebrow: string;
  heading: string;
  text: string;
  image?: ImageAsset;
  /** Формат подачи — факт студии одной строкой («Шведский стол») */
  format: string;
  /**
   * Условия: `paid_service` — дополнительная услуга (так сейчас устроены данные услуг), `included` — входит в проживание,
   * `none` — условий не называем. Студия не обещает «включён» без `included`: проверка `check:restaurant` читает тексты блока.
   * У платной услуги факт зависит от того, можно ли её выбрать в форме заявки: `serviceId` — id услуги завтрака (то, что
   * владелец включает в «Услуги → Форма заявки»); выбрать можно — `bookable`, иначе — `orderable` («можно заказать дополнительно»).
   * Форму заявки это не меняет: факт только читает её состояние.
   */
  terms: {
    kind: "paid_service" | "included" | "none";
    serviceId?: string;
    bookable?: string;
    orderable?: string;
    /** Для `included` — как студия называет условие */
    text?: string;
    servicesLinkLabel?: string;
  };
}

export interface RestaurantPageConfig {
  meta: { title: string; description: string };
  breadcrumbLabel: string;
  /** Карточка раздела для `/about` (и будущей главной): те же слова, что утверждены владельцем */
  card: { title: string; teaser: string; image?: ImageAsset; linkLabel: string };
  hero: {
    eyebrow: string;
    heading: string;
    intro: string;
    image?: ImageAsset;
    menuButtonLabel: string;
    bookButtonLabel: string;
  };
  /**
   * Блок «Ресторан» на главной: тексты, фото и подпись факта расположения задаёт студия, часы — текст владельца (как на
   * странице ресторана), PDF-меню — те же загруженные позиции. Показ блока зависит только от доступности раздела.
   */
  home: { eyebrow: string; heading: string; text: string; image?: ImageAsset; location?: string; linkLabel: string; menuLinkLabel: string };
  about: { eyebrow: string; heading: string; paragraphs: string[]; image?: ImageAsset };
  /** null — завтрака в ресторане нет (блок и часы завтрака отключены студией) */
  breakfast: RestaurantBreakfastConfig | null;
  /** Какие из трёх позиций меню существуют у отеля и как называются; позиции вне списка не показываются и не отдаются */
  menu: { heading: string; intro: string; items: { slot: RestaurantMenuSlot; label: string }[]; openLabel: string; downloadLabel: string };
  /** Отдельный список кадров галереи: фото Hero, «О ресторане» и завтрака в неё сами не попадают */
  gallery: { heading: string; allLabel: string; images: ImageAsset[] };
  contact: {
    /** Стабильный id контакта подразделения (`number | null`), студийная настройка, не выбор владельца */
    departmentId: number | null;
    action: RestaurantCtaAction;
  };
}

// ── Представление ─────────────────────────────────────────────────────────────────────────────

export const RESTAURANT_MENU_ANCHOR = "restaurant-menu";

/** На странице видно не больше пяти кадров галереи (как на `/about`), остальные — только в просмотре */
export const RESTAURANT_GALLERY_PREVIEW = 5;
export const RESTAURANT_GALLERY_MAX = 30;
export type RestaurantFactIcon = "clock" | "cup" | "pin" | "service";

/** Факт: системная иконка и ОДНА строка текста, вторичных подписей нет */
export interface RestaurantFactView {
  icon: RestaurantFactIcon;
  text: string;
}

export interface RestaurantCtaButton {
  kind: "call" | "messenger";
  href: string;
  label: string;
  /** Внешняя ссылка: открывается в новой вкладке */
  external: boolean;
  /** Номер текстом — только у звонка: `tel:` на компьютере может не открыться */
  phone: string | null;
  /** Что произойдёт при нажатии, для скринридера: «позвонить по номеру …» / «написать в Telegram» */
  note: string;
}

export interface RestaurantMenuItemView {
  slot: RestaurantMenuSlot;
  label: string;
  href: string;
  downloadHref: string;
  bytes: number;
  sizeText: string;
}

export interface RestaurantGalleryView {
  preview: ImageAsset[];
  all: ImageAsset[];
  hasMore: boolean;
}

export interface RestaurantView {
  hero: {
    eyebrow: string;
    heading: string;
    intro: string;
    image: ImageAsset | null;
    /** Часы работы ресторана — текст владельца как есть; пусто — факта нет */
    hours: string | null;
    /** Есть ли меню — тогда есть и кнопка «Посмотреть меню» */
    menuButtonLabel: string | null;
    cta: RestaurantCtaButton | null;
  };
  about: { eyebrow: string; heading: string; paragraphs: string[]; image: ImageAsset | null } | null;
  breakfast: {
    eyebrow: string;
    heading: string;
    text: string;
    image: ImageAsset | null;
    facts: RestaurantFactView[];
    servicesLink: { label: string; href: string } | null;
  } | null;
  menu: { heading: string; intro: string; openLabel: string; downloadLabel: string; items: RestaurantMenuItemView[] } | null;
  gallery: RestaurantGalleryView | null;
  /**
   * Каналы общего блока связи (components/layout/ContactBlock.tsx): телефон подразделения, иначе основной телефон отеля;
   * мессенджеры — глобальные каналы отеля. Нет ни того, ни другого — null, блока нет. Бронирования столика блок не обещает.
   */
  contact: Pick<ResolvedDepartmentChannels, "phone" | "messengers"> | null;
}

export interface RestaurantViewInput {
  config: RestaurantPageConfig;
  /** Часы работы ресторана — обычный текст владельца («Ежедневно 07:30–23:00»); пусто — не указано */
  restaurantHours: string;
  /** Часы завтрака — то же */
  breakfastHours: string;
  /** Загруженные позиции меню (с файлом) */
  menu: { slot: RestaurantMenuSlot; bytes: number }[];
  channels: ResolvedDepartmentChannels;
  /** Страница «Услуги» существует и доступна — адрес для ссылки у завтрака; нет — ссылки нет */
  servicesHref: string | null;
  /** Услугу завтрака сейчас можно выбрать в форме заявки (`is_active` услуги `terms.serviceId`) */
  breakfastBookable: boolean;
}

const filled = (value: string | null | undefined): value is string => typeof value === "string" && value.trim() !== "";
export const hasImage = (image: ImageAsset | null | undefined): image is ImageAsset => Boolean(image && filled(image.src) && filled(image.alt));

/**
 * Кнопка действия связи. Действие задаёт студия: «позвонить» или конкретный мессенджер. Нет подходящего канала — null, и
 * кнопки нет: звонок не заменяется почтой, мессенджер — звонком (молчаливой подмены нет).
 */
export function resolveCtaButton(
  action: RestaurantCtaAction,
  channels: Pick<ResolvedDepartmentChannels, "phone" | "messengers">,
  label: string
): RestaurantCtaButton | null {
  if (!filled(label)) return null;
  if (action.type === "call") {
    const phone = channels.phone;
    if (!phone) return null;
    return { kind: "call", href: phone.href, label, external: false, phone: phone.value, note: `позвонить по номеру ${phone.value}` };
  }
  const messenger = channels.messengers.find((item) => item.key === action.key);
  if (!messenger) return null;
  return { kind: "messenger", href: messenger.href, label, external: true, phone: null, note: `написать в ${messenger.label}` };
}

/**
 * Сколько колонок занимает меню при фактическом числе доступных PDF: три — три равные колонки, две — две равные на всю ширину, одна —
 * одна широкая карточка на всю ширину; ноль — меню нет (null). Пустых слотов не бывает: колонок никогда не больше карточек. На mobile
 * и на промежуточных ширинах раскладка может раньше перейти в одну колонку (решает вёрстка), число колонок — только для широких экранов.
 */
export function menuColumns(count: number): 1 | 2 | 3 | null {
  if (count <= 0) return null;
  return count >= 3 ? 3 : (count as 1 | 2);
}

/** Дубли по адресу отбрасываются, кадры без адреса или подписи — тоже; не больше `RESTAURANT_GALLERY_MAX` */
export function resolveRestaurantGallery(images: ImageAsset[]): RestaurantGalleryView | null {
  const seen = new Set<string>();
  const unique = images.filter((image) => {
    if (!hasImage(image) || seen.has(image.src)) return false;
    seen.add(image.src);
    return true;
  });
  if (unique.length === 0) return null;
  const all = unique.slice(0, RESTAURANT_GALLERY_MAX);
  const preview = all.slice(0, RESTAURANT_GALLERY_PREVIEW);
  return { preview, all, hasMore: all.length > preview.length };
}

/**
 * Факты завтрака — до трёх коротких строк с системными значками, без подписей: часы (текст владельца как есть; пусто — факта нет и
 * места под него нет), формат подачи и условие. Условие: платная услуга — «можно добавить к бронированию», если её сейчас можно
 * выбрать в форме заявки, иначе «можно заказать дополнительно»; «включён» студия называет сама и только для `included`.
 */
function breakfastFacts(config: RestaurantBreakfastConfig, hours: string, bookable: boolean): RestaurantFactView[] {
  const facts: RestaurantFactView[] = [];
  if (filled(hours)) facts.push({ icon: "clock", text: hours });
  if (filled(config.format)) facts.push({ icon: "cup", text: config.format });
  const { terms } = config;
  const condition = terms.kind === "paid_service" ? (bookable ? terms.bookable : terms.orderable) : terms.kind === "included" ? terms.text : undefined;
  if (filled(condition)) facts.push({ icon: "service", text: condition });
  return facts;
}

export function buildRestaurantView(input: RestaurantViewInput): RestaurantView {
  const { config, channels } = input;

  // Меню: только позиции, которые студия оставила и у которых есть файл; порядок — порядок позиций в конфиге
  const loaded = new Map(input.menu.map((item) => [item.slot, item.bytes]));
  const menuItems: RestaurantMenuItemView[] = config.menu.items.flatMap((item) => {
    const bytes = loaded.get(item.slot);
    if (bytes === undefined || !filled(item.label)) return [];
    const href = menuUrl(item.slot);
    return [{ slot: item.slot, label: item.label, href, downloadHref: documentDownloadHref(href), bytes, sizeText: formatDocumentSize(bytes) }];
  });

  // Кнопка Hero — действие, которое выбрала студия; финальный блок связи берёт каналы целиком (звонок и мессенджеры)
  const heroButton = resolveCtaButton(config.contact.action, channels, config.hero.bookButtonLabel);

  const paragraphs = config.about.paragraphs.filter(filled);

  return {
    hero: {
      eyebrow: config.hero.eyebrow,
      heading: config.hero.heading,
      intro: config.hero.intro,
      image: hasImage(config.hero.image) ? config.hero.image : null,
      hours: filled(input.restaurantHours) ? input.restaurantHours : null,
      menuButtonLabel: menuItems.length > 0 && filled(config.hero.menuButtonLabel) ? config.hero.menuButtonLabel : null,
      cta: heroButton,
    },
    about:
      paragraphs.length > 0
        ? { eyebrow: config.about.eyebrow, heading: config.about.heading, paragraphs, image: hasImage(config.about.image) ? config.about.image : null }
        : null,
    breakfast: config.breakfast
      ? {
          eyebrow: config.breakfast.eyebrow,
          heading: config.breakfast.heading,
          text: config.breakfast.text,
          image: hasImage(config.breakfast.image) ? config.breakfast.image : null,
          facts: breakfastFacts(config.breakfast, input.breakfastHours, input.breakfastBookable),
          servicesLink: input.servicesHref && filled(config.breakfast.terms.servicesLinkLabel) ? { label: config.breakfast.terms.servicesLinkLabel, href: input.servicesHref } : null,
        }
      : null,
    menu: menuItems.length > 0 ? { heading: config.menu.heading, intro: config.menu.intro, openLabel: config.menu.openLabel, downloadLabel: config.menu.downloadLabel, items: menuItems } : null,
    gallery: resolveRestaurantGallery(config.gallery.images),
    contact: channels.phone || channels.messengers.length > 0 ? { phone: channels.phone, messengers: channels.messengers } : null,
  };
}

// ── Карточка раздела для других страниц ───────────────────────────────────────────────────────

/**
 * Карточка ресторана для `/about` (и будущей главной) из того же источника, что страница: слова и фото — конфиг студии,
 * часы — тот же текст владельца. Копий телефона, часов и содержимого страницы здесь нет.
 */
export interface RestaurantSummary {
  title: string;
  teaser: string;
  image: ImageAsset | null;
  linkLabel: string;
  /** Часы работы — текст владельца как есть; не указано — null */
  hoursText: string | null;
}

export function buildRestaurantSummary(config: RestaurantPageConfig, restaurantHours: string): RestaurantSummary {
  return {
    title: config.card.title,
    teaser: config.card.teaser,
    image: hasImage(config.card.image) ? config.card.image : null,
    linkLabel: config.card.linkLabel,
    hoursText: filled(restaurantHours) ? restaurantHours : null,
  };
}

// ── Блок на главной ───────────────────────────────────────────────────────────────────────────

export interface HomeRestaurant {
  eyebrow: string;
  heading: string;
  text: string;
  image: ImageAsset | null;
  /** Не больше двух коротких фактов с системными значками: часы владельца как есть и расположение студии; пустой не возвращается */
  facts: RestaurantFactView[];
  href: string;
  linkLabel: string;
  /** Вторичная ссылка на секцию меню страницы ресторана; есть, только если загружен хотя бы один PDF */
  menuLink: { label: string; href: string } | null;
}

/** Блок главной из тех же данных, что страница: часы — поле владельца, меню — число показанных PDF. Раздел недоступен — null */
export function buildHomeRestaurant(config: RestaurantPageConfig, restaurantHours: string, menuCount: number, href: string): HomeRestaurant | null {
  const { home } = config;
  if (!filled(href) || !filled(home.heading) || !filled(home.text)) return null;
  const facts: RestaurantFactView[] = [];
  if (filled(restaurantHours)) facts.push({ icon: "clock", text: restaurantHours });
  if (filled(home.location)) facts.push({ icon: "pin", text: home.location });
  return {
    eyebrow: home.eyebrow,
    heading: home.heading,
    text: home.text,
    image: hasImage(home.image) ? home.image : null,
    facts,
    href,
    linkLabel: home.linkLabel,
    menuLink: menuCount > 0 && filled(home.menuLinkLabel) ? { label: home.menuLinkLabel, href: `${href}#${RESTAURANT_MENU_ANCHOR}` } : null,
  };
}
