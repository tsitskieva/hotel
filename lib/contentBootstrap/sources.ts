import { siteConfig } from "@/config/site.config";
import { contentDecisions } from "@/config/content-bootstrap";
import type { ContentSources } from "@/lib/contentBootstrap/derive";

/** Источники переноса из конфига этого отеля: номера, услуги, три блока витрины и решения владельца */
export const configSources: ContentSources = {
  rooms: siteConfig.rooms,
  services: siteConfig.services.map(({ id, name }) => ({ id, name })),
  featured: siteConfig.servicesPage?.featured?.items ?? [],
  catalog: siteConfig.servicesPage?.catalog?.categories ?? [],
  care: siteConfig.care.items,
  decisions: contentDecisions,
};
