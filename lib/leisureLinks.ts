import { LEISURE_CTA_LABELS } from "@/lib/leisureFields";
import { telHref } from "@/lib/hotelContactLinks";
import type { LeisureActionView, LeisureFactRecord } from "@/types/leisure";

/**
 * Куда ведут кнопки окна подробностей. Без базы и серверных зависимостей: контекст приходит параметром — правила
 * проверяются на фикстурах (scripts/leisure-check.ts) и работают на сервере и в браузере.
 */

export interface LeisureLinkContext {
  hotelPoint: { lat: number; lng: number } | null;
  /** Куда ведёт «обращение в отель»: /contacts, если страница доступна, иначе tel: основного телефона, иначе null */
  hotelContactHref: string | null;
  /**
   * Собственный канал гида (подразделение найдено и у него есть свой телефон или почта) — тогда подпись «Связаться с гидом»;
   * null — канала нет, и подпись честно меняется на «Уточнить экскурсию» (lib/leisureGuide.ts)
   */
  guideHref: string | null;
}

/**
 * Маршрут в Яндекс Картах: `rtext` — точки «широта,долгота» через «~». Есть точка отеля — маршрут от неё; нет — только
 * конечная точка, а начало Яндекс спросит у гостя. `rtt`: auto — машина, pd — пешком, mt — транспорт.
 */
export function routeUrl(
  destination: { lat: number; lng: number },
  hotelPoint: { lat: number; lng: number } | null,
  mode: "walk" | "car" | "transit" | null
): string {
  const to = `${destination.lat},${destination.lng}`;
  const from = hotelPoint ? `${hotelPoint.lat},${hotelPoint.lng}` : "";
  const rtt = mode === "walk" ? "pd" : mode === "transit" ? "mt" : "auto";
  return `https://yandex.ru/maps/?rtext=${from}~${to}&rtt=${rtt}`;
}

/** Телефон основного контакта в `tel:` — для «обращения в отель», когда страницы контактов нет */
export const phoneHref = (phone: string | null | undefined): string | null => (phone && /\d/.test(phone) ? telHref(phone) : null);

/**
 * Кнопка окна подробностей или null: нет пригодной цели — нет кнопки, а не нерабочая кнопка (маршрут без координат,
 * «связаться» без канала). Основной телефон отеля личным контактом гида не называется.
 */
export function resolveCta(
  place: { kind: "external" | "hotel"; cta: "none" | "route" | "guide" | "hotel"; coordinates: { lat: number; lng: number } | null; facts: LeisureFactRecord[] },
  context: LeisureLinkContext
): LeisureActionView | null {
  switch (place.cta) {
    case "none":
      return null;
    case "route": {
      if (place.kind !== "external" || !place.coordinates) return null;
      const travel = place.facts.find((fact) => fact.type === "travel");
      return { kind: "route", label: LEISURE_CTA_LABELS.route, href: routeUrl(place.coordinates, context.hotelPoint, travel?.mode ?? null), external: true };
    }
    case "hotel":
      return context.hotelContactHref ? { kind: "hotel", label: LEISURE_CTA_LABELS.hotel, href: context.hotelContactHref, external: false } : null;
    case "guide": {
      if (context.guideHref) return { kind: "guide", label: LEISURE_CTA_LABELS.guide, href: context.guideHref, external: false };
      return context.hotelContactHref ? { kind: "guide", label: LEISURE_CTA_LABELS.guideFallback, href: context.hotelContactHref, external: false } : null;
    }
  }
}
