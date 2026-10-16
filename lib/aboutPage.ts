import type {
  AboutFact,
  AboutPageExtra,
  AboutPageOwnExtra,
  AboutPageFactRef,
  AboutPageSection,
  HotelContacts,
  ImageAsset,
  LocationDistance,
  ReviewsShowcase,
  SiteSectionKey,
} from "@/types";
import {
  REVIEWS_SECTION_ID,
  REVIEW_HIGHLIGHTS_MAX,
  resolveReviewsCta,
  resolveReviewsHighlights,
  resolveReviewsRating,
  type ReviewsView,
} from "@/lib/reviews";

/**
 * Что показывает страница /about — единственное место, где решается, какая секция видна.
 * Порядок секций задан страницей (app/(site)/about/page.tsx), здесь только их наполнение: секции,
 * которой нечего показать, нет — ни заголовка, ни отступа. Модуль без базы и без React: его читает
 * страница и проверка `npm run check:about`.
 *
 * Данные не дублируются: факты — из `about.facts` главной и `location.distances`, ориентиры — оттуда же
 * (первые 3), рейтинг и темы — из `reviewsShowcase`, адрес, точка и ссылка на карту — из контактов отеля.
 *
 * Ссылки карточек «Ресторан» и «Чем заняться» строятся из системного определения раздела: адрес — `path` из
 * `siteConfig.sections`, показ — пока раздел доступен (`getAvailableSections()`, передаётся страницей списком
 * `{ key, path }`). Есть ли страница раздела в коде, не проверяется — «Наличие страницы в коде доступность не
 * определяет» (lib/siteSections.ts); до появления страниц переход даёт 404 (так решил владелец). Второго реестра
 * маршрутов и редактируемых адресов здесь нет.
 */

export const GALLERY_MIN = 4;
export const GALLERY_MAX = 30;
/** Сколько кадров галереи видно на странице; остальные — только в просмотре */
export const GALLERY_PREVIEW = 5;
export const FACTS_MAX = 4;
export const DISTANCES_MAX = 3;
export const HIGHLIGHTS_MAX = REVIEW_HIGHLIGHTS_MAX;
/** Якорь секции расположения: на неё ведёт ссылка из блока «О Панораме» */
export const LOCATION_ANCHOR = "about-location";

export type AboutFactIcon = "calendar" | "bed" | "bell" | "pin";

export interface AboutFactView {
  icon: AboutFactIcon;
  value: string;
  caption: string;
}

export interface AboutGalleryView {
  /** Видимые на странице кадры: 4 или 5, первый — главный */
  preview: ImageAsset[];
  /** Полный набор для просмотра; первые `preview.length` кадров совпадают с `preview` */
  all: ImageAsset[];
  /** Есть ли что открывать, кроме видимого: без этого кнопки «Смотреть все фото» нет */
  hasMore: boolean;
}

export interface AboutIntroView {
  heading: string;
  paragraphs: string[];
  image: ImageAsset;
  /** Подпись ссылки-якоря; нет секции расположения — нет и ссылки */
  locationLinkLabel: string | null;
}

export interface AboutRoomsView {
  heading: string;
  text: string;
  link: { label: string; href: string };
  image: ImageAsset;
}

export interface AboutLocationView {
  text: string;
  /** Адрес из контактов отеля; нет улицы — строки адреса нет */
  address: { street: string; district: string } | null;
  distances: LocationDistance[];
  /** Нет точки отеля или ключа тайлов — карты нет, текстовая часть занимает всю ширину */
  map: { center: { lat: number; lng: number }; apiKey: string; zoom: number } | null;
  /** «Построить маршрут» — внешняя ссылка на карточку или точку; нет ссылки — нет кнопки */
  routeUrl: string | null;
  /** Ссылка на страницу «Контакты»: адрес из `sections`, только пока страница есть и раздел доступен */
  contactsLink: { label: string; href: string } | null;
}

/** Карточка «Больше, чем проживание» с уже разрешённой ссылкой (адрес из `siteConfig.sections`) */
export interface AboutExtraView {
  title: string;
  teaser: string;
  image?: ImageAsset;
  link?: { label: string; href: string };
}

/**
 * Карточка ресторана для `/about`: то, что отдаёт `getRestaurantSummary()` (lib/restaurant.ts). Слова, фото и подпись кнопки
 * живут у ресторана (config/restaurant.config.ts), здесь копий нет; раздел выключен студией — null, карточки нет вовсе.
 */
export interface AboutRestaurantCard {
  title: string;
  teaser: string;
  image: ImageAsset | null;
  linkLabel: string;
  /** Адрес раздела из `siteConfig.sections` */
  href: string;
}

/** Раздел в том виде, как его отдаёт `getAvailableSections()`: ключ и адрес */
export interface AboutSectionPath {
  key: SiteSectionKey;
  path: string;
}

export interface AboutSocialProofView {
  /** Рейтинг в том виде, как его видит гость (`resolveReviewsRating`) — общий с главной */
  rating: ReviewsView["rating"];
  highlights: string[];
  /** Якорь секции отзывов на главной (`/#reviews`); на главной секции нет — кнопки «Читать отзывы» нет */
  reviewsHref: string | null;
  /** Страница отеля на площадке — только если она есть в данных; иначе источник остаётся текстом */
  sourceLink: { label: string; url: string; source: string } | null;
}

export interface AboutViewInput {
  page: AboutPageSection;
  /** `siteConfig.about.facts` */
  aboutFacts: AboutFact[] | undefined;
  /** `siteConfig.location.distances` */
  distances: LocationDistance[];
  /** `siteConfig.reviewsShowcase` (нужные поля) */
  reviews: Pick<ReviewsShowcase, "aggregateRating" | "highlights" | "allReviews">;
  contacts: Pick<HotelContacts, "address" | "coordinates">;
  /** `getAvailableSections()`: адреса и доступность разделов — системное определение для ссылок карточек */
  sections: AboutSectionPath[];
  /** `hasReviews()`: секция отзывов на главной выводится только при наличии отзывов */
  hasReviewsSection: boolean;
  /** `hotelMapUrl(contacts)` */
  mapUrl: string | null;
  /** `isSectionPageAvailable("contacts")`: страница контактов существует и раздел доступен; нет — ссылки нет */
  contactsPageAvailable?: boolean;
  /** `getRestaurantSummary()`: карточка ресторана из источника ресторана; раздел выключен — null (карточки нет) */
  restaurant?: AboutRestaurantCard | null;
  tilesApiKey: string;
  /** `siteConfig.location.mapZoom` */
  mapZoom: number;
}

export interface AboutView {
  intro: AboutIntroView | null;
  facts: AboutFactView[];
  rooms: AboutRoomsView | null;
  gallery: AboutGalleryView | null;
  extras: AboutExtraView[];
  location: AboutLocationView | null;
  socialProof: AboutSocialProofView | null;
}

const filled = (value: string | undefined): value is string => Boolean(value?.trim());
const hasImage = (image: ImageAsset | undefined): image is ImageAsset =>
  Boolean(image && filled(image.src) && filled(image.alt));

const MINUTE_FORMS = { one: "минута", few: "минуты", many: "минут", other: "минут" } as const;

/**
 * «7 мин» → «7 минут» (с правильным склонением: 1 минута, 2 минуты, 5 минут, 21 минута). Время ориентира в данных
 * записано кратко («7 мин»), а подпись факта — словами. Значение не в формате «N мин» возвращается как есть.
 */
export function spellMinutes(time: string): string {
  const match = /^(\d+)\s*мин\.?$/i.exec(time.trim());
  if (!match) return time;
  const count = Number(match[1]);
  const form = new Intl.PluralRules("ru").select(count) as keyof typeof MINUTE_FORMS;
  return `${count} ${MINUTE_FORMS[form]}`;
}

/** «О Панораме»: нужны заголовок, хотя бы один абзац и кадр с alt */
export function resolveIntro(page: AboutPageSection["intro"], hasLocation: boolean): AboutIntroView | null {
  const paragraphs = page.paragraphs.filter(filled);
  if (!filled(page.heading) || paragraphs.length === 0 || !hasImage(page.image)) return null;
  return {
    heading: page.heading,
    paragraphs,
    image: page.image,
    locationLinkLabel: hasLocation && filled(page.locationLinkLabel) ? page.locationLinkLabel : null,
  };
}

/**
 * Факты берутся из общих источников по ссылке (`about.facts`, `location.distances`), а там, где источника нет, — из
 * самого конфига страницы (`fixed`, утверждено владельцем). Источник не нашёлся — факт пропускается, пустых ячеек
 * не бывает. Не больше четырёх.
 */
export function resolveFacts(
  refs: AboutPageFactRef[],
  aboutFacts: AboutFact[] | undefined,
  distances: LocationDistance[]
): AboutFactView[] {
  const facts: AboutFactView[] = [];
  for (const ref of refs) {
    if (ref.from === "about") {
      const fact = aboutFacts?.find((item) => item.label === ref.label);
      if (fact && filled(fact.value) && filled(fact.label)) {
        facts.push({ icon: ref.icon, value: fact.value, caption: fact.label });
      }
    } else if (ref.from === "distance") {
      const distance = distances.find((item) => item.label === ref.label);
      if (distance && filled(distance.time)) {
        const fallback = filled(distance.mode) ? `${distance.label}, ${distance.mode}` : distance.label;
        // Время берётся из ориентира и в значении, и в подписи: отдельной копии расстояния в конфиге страницы нет
        const caption = (filled(ref.caption) ? ref.caption : fallback).replaceAll("{time}", spellMinutes(distance.time));
        facts.push({ icon: ref.icon, value: filled(ref.value) ? ref.value : distance.time, caption });
      }
    } else if (filled(ref.value) && filled(ref.caption)) {
      facts.push({ icon: ref.icon, value: ref.value, caption: ref.caption });
    }
  }
  return facts.slice(0, FACTS_MAX);
}

export function resolveRooms(page: AboutPageSection["rooms"]): AboutRoomsView | null {
  if (!filled(page.heading) || !filled(page.text) || !filled(page.link.href) || !filled(page.link.label)) return null;
  if (!hasImage(page.image)) return null;
  return { heading: page.heading, text: page.text, link: page.link, image: page.image };
}

/**
 * Галерея: кадры без alt и повторы по адресу отбрасываются; меньше четырёх — секции нет, больше тридцати —
 * обрезка. На странице видны первые пять (или все, если их четыре); остальные — в просмотре.
 */
export function resolveGallery(images: ImageAsset[]): AboutGalleryView | null {
  const seen = new Set<string>();
  const unique = images.filter((image) => {
    if (!hasImage(image) || seen.has(image.src)) return false;
    seen.add(image.src);
    return true;
  });
  if (unique.length < GALLERY_MIN) return null;
  const all = unique.slice(0, GALLERY_MAX);
  const preview = all.slice(0, GALLERY_PREVIEW);
  return { preview, all, hasMore: all.length > preview.length };
}

/**
 * Карточки «Больше, чем проживание»: без названия или teaser карточки нет; фото необязательно. Ссылка — по ключу
 * раздела: адрес из системного определения (`sections`), и только пока раздел доступен; нет раздела или подписи — карточка
 * без кнопки.
 */
export function resolveExtras(items: AboutPageExtra[], sections: AboutSectionPath[], restaurant: AboutRestaurantCard | null = null): AboutExtraView[] {
  return items.flatMap((item): AboutExtraView[] => {
    // Карточка ресторана: слова, фото и адрес — у ресторана. Раздел выключен или слов нет — карточки нет совсем
    if ("source" in item) {
      if (!restaurant || !filled(restaurant.title) || !filled(restaurant.teaser)) return [];
      const card: AboutExtraView = { title: restaurant.title, teaser: restaurant.teaser };
      if (restaurant.image && hasImage(restaurant.image)) card.image = restaurant.image;
      if (filled(restaurant.href) && filled(restaurant.linkLabel)) card.link = { label: restaurant.linkLabel, href: restaurant.href };
      return [card];
    }
    return resolveOwnExtra(item, sections);
  });
}

function resolveOwnExtra(item: AboutPageOwnExtra, sections: AboutSectionPath[]): AboutExtraView[] {
  if (!filled(item.title) || !filled(item.teaser)) return [];
  const resolved: AboutExtraView = { title: item.title, teaser: item.teaser };
  if (hasImage(item.image)) resolved.image = item.image;
  const section = item.link ? sections.find((entry) => entry.key === item.link!.sectionKey) : undefined;
  if (item.link && section && filled(section.path) && filled(item.link.label)) {
    resolved.link = { label: item.link.label, href: section.path };
  }
  return [resolved];
}

export function resolveLocation(input: AboutViewInput): AboutLocationView | null {
  const { page, contacts, tilesApiKey, mapUrl, mapZoom } = input;
  const street = contacts.address.street.trim();
  const address = street ? { street, district: contacts.address.district.trim() } : null;
  const distances = input.distances.slice(0, DISTANCES_MAX);
  // Без ключа тайлов карта не рисуется вовсе — пустую плашку не оставляем
  const apiKey = tilesApiKey.trim();
  const map = contacts.coordinates && apiKey ? { center: contacts.coordinates, apiKey, zoom: mapZoom } : null;
  const text = page.location.text.trim();

  if (!text && !address && distances.length === 0 && !map) return null;
  const contactsSection = input.contactsPageAvailable ? input.sections.find((entry) => entry.key === "contacts") : undefined;
  const contactsLabel = page.location.contactsLinkLabel?.trim() ?? "";
  const contactsLink = contactsSection && filled(contactsSection.path) && contactsLabel ? { label: contactsLabel, href: contactsSection.path } : null;
  return { text, address, distances, map, routeUrl: mapUrl, contactsLink };
}

export function resolveSocialProof(
  reviews: AboutViewInput["reviews"],
  hasReviewsSection = false
): AboutSocialProofView | null {
  const rating = resolveReviewsRating(reviews.aggregateRating);
  const highlights = resolveReviewsHighlights(reviews.highlights).map((highlight) => highlight.label);
  if (!rating && highlights.length === 0) return null;
  const sourceLink = resolveReviewsCta(reviews.allReviews);
  return { rating, highlights, reviewsHref: hasReviewsSection ? `/#${REVIEWS_SECTION_ID}` : null, sourceLink };
}

export function buildAboutView(input: AboutViewInput): AboutView {
  const { page } = input;
  const location = resolveLocation(input);
  return {
    intro: resolveIntro(page.intro, location !== null),
    facts: resolveFacts(page.facts, input.aboutFacts, input.distances),
    rooms: resolveRooms(page.rooms),
    gallery: resolveGallery(page.gallery.images),
    extras: resolveExtras(page.extras.items, input.sections, input.restaurant ?? null),
    location,
    socialProof: resolveSocialProof(input.reviews, input.hasReviewsSection),
  };
}
