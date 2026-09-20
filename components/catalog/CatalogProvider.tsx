"use client";

import { createContext, useContext, useMemo } from "react";
import type { ResolvedRoom, ServiceRecord } from "@/types";

export interface Catalog {
  rooms: ResolvedRoom[];
  services: ServiceRecord[];
}

const CatalogContext = createContext<Catalog | null>(null);

/**
 * Номера и услуги с ценами приходят с сервера один раз на страницу и раздаются клиентским
 * компонентам. Раньше они читали config/site.config.ts напрямую — после того как цены стали
 * редактироваться в админке, так гость видел бы старые цены из файла, а сервер считал по новым.
 *
 * На публичных страницах провайдер отдаёт то, что сейчас в продаже; в админке — всё, включая
 * снятое с продажи, иначе в старых бронях пропали бы названия.
 */
export function CatalogProvider({
  rooms,
  services,
  children,
}: Catalog & { children: React.ReactNode }) {
  const value = useMemo(() => ({ rooms, services }), [rooms, services]);
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}

export function useCatalog(): Catalog {
  const catalog = useContext(CatalogContext);
  if (!catalog) {
    throw new Error("useCatalog вызван вне CatalogProvider — страница должна передать номера и услуги с сервера");
  }
  return catalog;
}
