import { telHref, hotelMessengerLinks } from "@/lib/hotelContactLinks";
import { legalRequisiteGroups, legalRequisiteRows, type RequisiteGroup } from "@/lib/legal";
import type { HotelContacts, ImageAsset, LegalDetails } from "@/types";

/**
 * Страница «Гостям» (/guests): типы контента, который NorthScript задаёт кодом для конкретного отеля
 * (config/guests-page.config.ts), и чистый разбор «конфиг + данные → то, что показать». Владелец через
 * админку управляет только реквизитами и PDF-документами; всё остальное — здесь, в коде.
 *
 * Без базы и без React: разбор вызывает страница, он же проверяется (npm run check:guests).
 *
 * Правила показа — одни и те же во всех секциях:
 * - пункт без текста не выводится; секция без пунктов не выводится и её якорь тоже;
 * - публичных пометок «пример» и демонстрационных плашек нет: что есть в конфиге с текстом — то показывается.
 *   Какие тексты ещё нужно подтвердить с отелем, ведёт отчёт задачи, а не разметка страницы;
 * - реквизиты и документы — данные владельца: нет данных — нет секции и якоря;
 * - заезд, выезд и доп. место берутся из siteConfig.stayPolicy через функции-тексты, независимых копий нет;
 * - контакты в ответах — из глобальных контактов отеля; ссылка на страницу контактов — только если эта
 *   страница существует и доступна.
 */

/** Закрытый набор значков (components/guests/GuestIcons.tsx): конфиг называет значок, не рисует его */
export type GuestIconKey =
  | "clock"
  | "card"
  | "users"
  | "paw"
  | "calendar"
  | "file"
  | "ban"
  | "refresh"
  | "alert"
  | "key"
  | "id"
  | "moon"
  | "smoke"
  | "volume"
  | "bag"
  | "car"
  | "message";

/** Факты проживания из siteConfig.stayPolicy — единственный источник, общий с бронированием */
export interface GuestFacts {
  checkIn: string;
  checkOut: string;
  extraBed: string;
}

/** Абзац: готовая строка или функция от фактов проживания */
export type GuestText = string | ((facts: GuestFacts) => string);

export interface GuestFactCard {
  id: string;
  icon: GuestIconKey;
  title: string;
  /** Значение — строки как есть; ни одной непустой — карточки нет */
  lines: GuestText[];
}

export interface GuestQuestion {
  id: string;
  icon: GuestIconKey;
  title: string;
  /** Абзацы ответа; ни одного непустого — пункта нет (в том числе при `contacts`) */
  answer: GuestText[];
  /** Под ответом — телефон и мессенджеры из глобальных контактов отеля */
  contacts?: boolean;
  /** Ссылка под ответом; показывается, только если страница контактов существует и доступна */
  contactsLink?: { label: string; href: string };
}

export interface GuestRulePoint {
  id: string;
  text: GuestText;
}

interface SectionBase {
  id: string;
  /** Заголовок секции (у «Ключевой информации» — только для чтения с экрана) */
  title: string;
  description?: string;
  /** Подпись в строке быстрых якорей; нет — секция в ней не значится */
  anchor?: string;
}

export type GuestsSectionConfig =
  | (SectionBase & { kind: "facts"; items: GuestFactCard[] })
  | (SectionBase & { kind: "accordion"; items: GuestQuestion[] })
  | (SectionBase & { kind: "rules"; points: GuestRulePoint[]; image?: ImageAsset; fullRulesLabel: string })
  | (SectionBase & { kind: "requisites"; copyLabel: string; copiedText: string; failedText: string })
  | (SectionBase & { kind: "documents"; downloadLabel: string });

export interface GuestsPageConfig {
  meta: { title: string; description: string };
  breadcrumbLabel: string;
  /** Надзаголовок первого экрана; нет текста — нет плашки */
  eyebrow?: string;
  heading: string;
  intro: string;
  heroImage?: ImageAsset;
  /** Порядок секций — порядок массива; состав фиксирован видами выше */
  sections: GuestsSectionConfig[];
}

// ── Результат разбора ────────────────────────────────────────────────────────────────────

export interface ResolvedFact {
  id: string;
  icon: GuestIconKey;
  title: string;
  lines: string[];
}

export interface ResolvedContacts {
  phone: { label: string; href: string };
  channels: { label: string; href: string }[];
}

export interface ResolvedQuestion {
  id: string;
  icon: GuestIconKey;
  title: string;
  paragraphs: string[];
  contacts: ResolvedContacts | null;
  link: { label: string; href: string } | null;
}

export interface PublicDocumentItem {
  id: string;
  title: string;
  bytes: number;
  href: string;
}

export type ResolvedSection =
  | { kind: "facts"; id: string; domId: string; title: string; items: ResolvedFact[] }
  | { kind: "accordion"; id: string; domId: string; title: string; description?: string; items: ResolvedQuestion[] }
  | {
      kind: "rules";
      id: string;
      domId: string;
      title: string;
      description?: string;
      points: { id: string; text: string }[];
      image?: ImageAsset;
      fullRules: { label: string; href: string } | null;
    }
  | {
      kind: "requisites";
      id: string;
      domId: string;
      title: string;
      description?: string;
      /** Группы «Юридическая информация» и «Банковские реквизиты»; пустая группа не попадает сюда */
      groups: RequisiteGroup[];
      /** Текст для буфера: все показанные заполненные строки обеих групп, «Подпись: значение» */
      copyText: string;
      copyLabel: string;
      copiedText: string;
      failedText: string;
    }
  | { kind: "documents"; id: string; domId: string; title: string; description?: string; documents: PublicDocumentItem[]; downloadLabel: string };

export interface ResolvedGuestsPage {
  sections: ResolvedSection[];
  /** Быстрые якоря — только на показанные секции, в порядке секций */
  anchors: { id: string; label: string }[];
}

export interface GuestsPageData {
  facts: GuestFacts;
  legal: LegalDetails | null;
  documents: PublicDocumentItem[];
  /** Опубликованный документ с назначением «Правила проживания»; нет — ссылки «Полные правила» нет */
  rulesDocument: PublicDocumentItem | null;
  /** Глобальные контакты отеля (hotel_contacts) — для блока контактов в ответах */
  contacts: HotelContacts;
  /** Страница /contacts существует и доступна гостю; нет — ссылки на неё не выводятся (не вести в 404) */
  contactsPageAvailable: boolean;
}

export const guestsSectionDomId = (id: string) => `guests-${id}`;

const resolveText = (text: GuestText, facts: GuestFacts): string => (typeof text === "function" ? text(facts) : text).trim();
const resolveTexts = (texts: GuestText[], facts: GuestFacts): string[] => texts.map((text) => resolveText(text, facts)).filter(Boolean);

/** Телефон и мессенджеры отеля (Telegram, WhatsApp) из глобальных контактов; ничего подставлять от себя нельзя */
export function resolveContacts(contacts: HotelContacts): ResolvedContacts {
  return {
    phone: { label: contacts.phone, href: telHref(contacts.phone) },
    channels: hotelMessengerLinks(contacts).map((link) => ({ label: link.label, href: link.href })),
  };
}

export function resolveGuestsPage(config: GuestsPageConfig, data: GuestsPageData): ResolvedGuestsPage {
  const sections: ResolvedSection[] = [];

  for (const section of config.sections) {
    const domId = guestsSectionDomId(section.id);
    const head = { id: section.id, domId, title: section.title, description: section.description };

    if (section.kind === "facts") {
      const items = section.items
        .map((item) => ({ id: item.id, icon: item.icon, title: item.title, lines: resolveTexts(item.lines, data.facts) }))
        .filter((item) => item.lines.length > 0);
      if (items.length > 0) sections.push({ kind: "facts", id: head.id, domId, title: head.title, items });
    } else if (section.kind === "accordion") {
      const items = section.items
        .map((item) => ({
          id: item.id,
          icon: item.icon,
          title: item.title,
          paragraphs: resolveTexts(item.answer, data.facts),
          contacts: item.contacts ? resolveContacts(data.contacts) : null,
          link: item.contactsLink && data.contactsPageAvailable ? item.contactsLink : null,
        }))
        .filter((item) => item.paragraphs.length > 0);
      if (items.length > 0) sections.push({ kind: "accordion", ...head, items });
    } else if (section.kind === "rules") {
      const points = section.points
        .map((point) => ({ id: point.id, text: resolveText(point.text, data.facts) }))
        .filter((point) => point.text !== "");
      const fullRules = data.rulesDocument ? { label: section.fullRulesLabel, href: data.rulesDocument.href } : null;
      if (points.length > 0 || fullRules) sections.push({ kind: "rules", ...head, points, image: section.image, fullRules });
    } else if (section.kind === "requisites") {
      const groups = data.legal ? legalRequisiteGroups(data.legal) : [];
      if (groups.length > 0) {
        const rows = data.legal ? legalRequisiteRows(data.legal) : [];
        sections.push({
          kind: "requisites",
          ...head,
          groups,
          copyText: rows.map((row) => `${row.label}: ${row.value}`).join("\n"),
          copyLabel: section.copyLabel,
          copiedText: section.copiedText,
          failedText: section.failedText,
        });
      }
    } else if (data.documents.length > 0) {
      sections.push({ kind: "documents", ...head, documents: data.documents, downloadLabel: section.downloadLabel });
    }
  }

  const anchors = config.sections
    .filter((section) => section.anchor && sections.some((shown) => shown.id === section.id))
    .map((section) => ({ id: guestsSectionDomId(section.id), label: section.anchor as string }));

  return { sections, anchors };
}
