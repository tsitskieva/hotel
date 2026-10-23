"use client";

import { Location } from "@/components/landing/Location";
import { CONTACTS_MAP_ID } from "@/components/contacts/AddressMapLink";
import { useContactsMapState } from "@/components/contacts/ContactsMapState";

/**
 * Общий блок «Расположение» (components/landing/Location.tsx) на странице контактов. Связывает его с общим состоянием
 * карты страницы: карточка адреса вверху ведёт к рамке карты (`CONTACTS_MAP_ID`) и, если тайлы не загрузились,
 * уступает место внешнему маршруту.
 */
export function ContactsLocationSection({ tilesApiKey }: { tilesApiKey: string }) {
  const { markFailed } = useContactsMapState();
  return (
    <Location
      tilesApiKey={tilesApiKey}
      id="contacts-location"
      className="mt-10 md:mt-14"
      mapId={CONTACTS_MAP_ID}
      onMapUnavailable={markFailed}
    />
  );
}
