import { getExpandedPromos } from "@/lib/expandedServices";
import { listServicesForAdmin, type ServiceAdmin } from "@/lib/db/services";
import { EXPANDED_PROBLEM_TEXT, expandedProblems, resolveTitle } from "@/lib/serviceExpanded";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import { SERVICE_PUBLIC_LIMITS, type ServiceRepresentation } from "@/lib/serviceFields";
import { cardTeaserTooLong, keyFactsTooMany } from "@/lib/servicePublicRules";
import { getKeyServiceCards, getOrdinaryServiceCatalog } from "@/lib/showcase";
import type { BookingScope, ServiceUnit } from "@/types";

/**
 * Услуги для экранов «Все услуги», «Страница „Услуги“» и «Форма заявки» (частичная перестройка
 * UX Services, 14 октября). Ничего не пишет и не хранит: только читает уже существующие данные.
 *
 * «На сайте» — не `public_visible`, а то, что публичные читатели действительно отдают гостю
 * (getKeyServiceCards, getOrdinaryServiceCatalog, getExpandedPromos): они же применяют готовность,
 * правило «ключевых 0 или 2–4», показ категории и перепроверку расширенных. Поэтому «настроено»
 * (представление выбрано, услуга отмечена к показу) и «опубликовано» (гость её видит) здесь разные
 * понятия, и счётчики экранов не смешивают их.
 */

export interface ServiceOverview {
  id: string;
  name: string;
  /** Заголовок на сайте: display_name или название */
  title: string;
  price: number;
  unit: ServiceUnit;
  /** Предлагается в форме заявки — фактическое участие в заявке (is_active) */
  isActive: boolean;
  /** Действующий признак «на номер / на всю заявку» */
  bookingScope: BookingScope;
  /** Отмечена к показу на сайте (public_visible) — ещё не значит, что гость её видит */
  visible: boolean;
  representation: ServiceRepresentation | null;
  category: ServiceCategoryKey | null;
  /** Гость её видит: ответ публичного читателя, а не флаг */
  onSite: boolean;
  /** Чего не хватает для показа выбранным представлением (по правилам записи); пусто — всё есть */
  problems: string[];
  /** Отмечена к показу обычной, но её категория скрыта владельцем — на сайте её нет по этой причине */
  categoryHidden: boolean;
  /** Одна фраза, почему отмеченная к показу услуга гостю не видна; null — видна или не отмечена */
  notShownReason: string | null;
  /** Адрес страницы расширенной; null — ещё не назначен */
  slug: string | null;
  /** Заголовок промо на сайте: свой → заголовок на сайте → название */
  promoTitle: string;
  /** Что мешает сделать её ключевой (текст карточки, фото); пусто — можно */
  keyBlockers: string[];
  /** Цена 0 у не предлагаемой в заявке услуги — «бесплатно или платно» ещё не выбрано (serviceCostMode) */
  costUndecided: boolean;
}

/** Что нужно выбранному представлению, чтобы его можно было показать; тексты — как в подсказках редактора */
function problemsOf(service: ServiceAdmin): string[] {
  const { representation, category } = service.public;
  if (representation === "key") return keyBlockers(service);
  if (representation === "ordinary") return category === null ? ["нет категории"] : [];
  if (representation === "expanded") {
    const { expanded } = service;
    return expandedProblems({
      texts: expanded.texts,
      heroCount: expanded.pageMedia.hero.length,
      galleryCount: expanded.pageMedia.gallery.length,
      features: expanded.features.map((feature) => ({ title: feature.title, description: feature.description, hasImage: feature.mediaId !== null })),
      infoFactsCount: expanded.infoFacts.length,
    }).map((problem) => EXPANDED_PROBLEM_TEXT[problem]);
  }
  return [];
}

function keyBlockers(service: ServiceAdmin): string[] {
  const list: string[] = [];
  const teaser = service.showcase.detailDescription;
  if (!teaser?.trim()) list.push("нет текста карточки");
  else if (cardTeaserTooLong(teaser)) list.push(`текст карточки длиннее ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов`);
  if (service.images.length === 0) list.push("нет фото");
  if (keyFactsTooMany(service.facts.length)) list.push(`фактов больше ${SERVICE_PUBLIC_LIMITS.keyCardFacts}`);
  return list;
}

export function listServiceOverview(): ServiceOverview[] {
  const services = listServicesForAdmin();
  // Ответ публичных читателей — единственный источник «видна гостю»
  const keyOnSite = new Set(getKeyServiceCards().map((card) => card.id));
  const catalog = getOrdinaryServiceCatalog();
  const ordinaryOnSite = new Set(catalog.flatMap((category) => category.items.map((item) => item.id)));
  const promoSlugs = new Set(getExpandedPromos().map((promo) => promo.slug));

  return services.map((service): ServiceOverview => {
    const { visible, representation, category } = service.public;
    const title = service.showcase.displayName?.trim() ? service.showcase.displayName : service.name;
    const onSite =
      visible &&
      (representation === "key"
        ? keyOnSite.has(service.id)
        : representation === "ordinary"
          ? ordinaryOnSite.has(service.id)
          : representation === "expanded"
            ? service.expanded.slug !== null && promoSlugs.has(service.expanded.slug)
            : false);
    const problems = problemsOf(service);
    // Категория скрыта — читатель обычных услуг её пропускает; другие причины отсутствия видны из problems
    const categoryHidden = visible && representation === "ordinary" && category !== null && !onSite && problems.length === 0;
    let notShownReason: string | null = null;
    if (visible && !onSite) {
      if (problems.length > 0) notShownReason = `не хватает: ${problems.join(", ")}`;
      else if (categoryHidden) notShownReason = "категория скрыта";
      else if (representation === "key") notShownReason = `блок «Ключевые услуги» не показан: в нём меньше ${SERVICE_PUBLIC_LIMITS.keyMin} услуг`;
      else notShownReason = "сайт её сейчас не показывает";
    }
    return {
      id: service.id,
      name: service.name,
      title,
      price: service.price,
      unit: service.unit,
      isActive: service.isActive,
      bookingScope: service.bookingScope,
      visible,
      representation,
      category,
      onSite,
      problems,
      categoryHidden,
      notShownReason,
      slug: service.expanded.slug,
      promoTitle: resolveTitle(service.expanded.texts.promoTitle, service.showcase.displayName, service.name),
      keyBlockers: keyBlockers(service),
      costUndecided: !service.isActive && service.price === 0,
    };
  });
}
