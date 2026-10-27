import { listHomeCarePlacements, readHomeCareRow } from "@/lib/db/homeCare";
import {
  homeCareHiddenReasons,
  resolveHomeCareText,
  type HomeCareAdminState,
  type HomeCareCandidate,
} from "@/lib/homeCareFields";
import { getPublicServiceIndex } from "@/lib/homeCareVisibility";
import { listServiceOverview, type ServiceOverview } from "@/lib/servicesAdminView";
import { listReason } from "@/lib/servicesListView";

/**
 * Данные экрана «Услуги → На главной». Доступность услуги — ответ публичных читателей
 * (lib/homeCareVisibility.ts), причина недоступности — те же формулировки, что на экранах «Все услуги» и
 * «Страница „Услуги“» (lib/servicesListView.ts, listReason).
 */

function unavailableReason(service: ServiceOverview): string {
  if (!service.visible) return "Услуга скрыта с сайта";
  return listReason(service) ?? "Сайт её сейчас не показывает";
}

export function getHomeCareAdminState(): HomeCareAdminState {
  const row = readHomeCareRow();
  const placements = listHomeCarePlacements();
  const index = getPublicServiceIndex();
  const services = listServiceOverview();
  const byId = new Map(services.map((service) => [service.id, service]));

  const candidates = services.map((service): HomeCareCandidate => {
    const entry = index.get(service.id);
    const fallback = resolveHomeCareText(null, entry?.teaser);
    return {
      id: service.id,
      title: entry?.title ?? service.title,
      name: service.name,
      available: entry !== undefined,
      reason: entry ? null : unavailableReason(service),
      publicTeaser: fallback.text,
      fallbackTooLong: fallback.tooLong,
    };
  });
  const availableIds = new Set(candidates.filter((candidate) => candidate.available).map((candidate) => candidate.id));
  const items = placements.filter((placement) => byId.has(placement.serviceId)).map((placement) => ({ serviceId: placement.serviceId, teaser: placement.teaser ?? "", hidden: placement.hidden }));

  // Так же, как читает сайт: скрытая с главной в минимум блока не входит
  const availableCount = items.filter((item) => availableIds.has(item.serviceId) && !item.hidden).length;
  const heading = row?.heading ?? "";
  return {
    version: row?.version ?? "",
    enabled: row?.enabled ?? false,
    eyebrow: row?.eyebrow ?? "",
    heading,
    intro: row?.intro ?? "",
    photo: row?.mediaId != null && row.mediaPath ? { mediaId: row.mediaId, path: row.mediaPath, alt: row.mediaAlt ?? "" } : null,
    items,
    candidates,
    availableCount,
    hiddenReasons: homeCareHiddenReasons({ enabled: row?.enabled ?? false, heading, hasPhoto: row?.mediaId != null, availableCount }),
  };
}
