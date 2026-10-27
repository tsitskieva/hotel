import { leisureConfig } from "@/config/things-to-do.config";
import { siteConfig } from "@/config/site.config";
import { db } from "@/lib/db";
import { readPlaceRecords } from "@/lib/db/leisurePlaces";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getResolvedDepartmentChannels } from "@/lib/hotelDepartmentContacts";
import { getExpandedServicePage } from "@/lib/expandedServices";
import { guideContacts, ownGuideHref, type GuideContacts } from "@/lib/leisureGuide";
import { phoneHref } from "@/lib/leisureLinks";
import { buildLeisureViews, type LeisureViewContext } from "@/lib/leisureView";
import { isSectionPageAvailable } from "@/lib/sitePages";
import type { LeisureCardLink, LeisurePlaceRecord, LeisurePlaceView } from "@/types/leisure";

/**
 * Места досуга для сервера: каталог из базы и контекст отеля — точка и телефон из контактов, наличие страницы /contacts,
 * собственный канал гида (подразделение по студийному id), адреса связанных страниц. Чистая часть — lib/leisureView.ts.
 */

/** Адрес опубликованной расширенной услуги или null: её страница недоступна — ссылки нет */
function expandedServiceHref(serviceId: string): string | null {
  const row = db.prepare("SELECT slug FROM services WHERE id = ? AND public_visible = 1 AND representation = 'expanded' AND slug IS NOT NULL").get(serviceId) as
    | { slug: string }
    | undefined;
  return row && getExpandedServicePage(row.slug) ? `/services/${row.slug}` : null;
}

/** Адрес связанной страницы: раздел с готовой и доступной страницей либо опубликованная расширенная услуга; иначе null */
export function resolveLeisureCardLink(link: LeisureCardLink): string | null {
  if (link.kind === "service") return expandedServiceHref(link.id);
  const section = siteConfig.sections.find((item) => item.key === link.key);
  return section && isSectionPageAvailable(link.key) ? section.path : null;
}

export function getLeisureContext(): LeisureViewContext {
  const contacts = getHotelContacts();
  const contactsPage = isSectionPageAvailable("contacts") ? (siteConfig.sections.find((item) => item.key === "contacts")?.path ?? "/contacts") : null;
  return {
    hotelPoint: contacts.coordinates,
    hotelContactHref: contactsPage ?? phoneHref(contacts.phone),
    guideHref: ownGuideHref(getResolvedDepartmentChannels(leisureConfig.guideDepartmentId)),
    resolveLink: resolveLeisureCardLink,
  };
}

/** Все объекты каталога (и скрытые) — для админки */
export function getLeisureRecords(): LeisurePlaceRecord[] {
  return readPlaceRecords(db);
}

/** Опубликованные объекты для гостей, в порядке каталога */
export function getLeisureViews(): LeisurePlaceView[] {
  return buildLeisureViews(readPlaceRecords(db), getLeisureContext());
}

/** Прямые действия блока «Экскурсии с гидом»: телефон и мессенджеры подразделения-организатора или отеля (без выдуманных контактов) */
export function getGuideContacts(): GuideContacts {
  return guideContacts(getResolvedDepartmentChannels(leisureConfig.guideDepartmentId));
}
