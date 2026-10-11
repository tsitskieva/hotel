"use client";

import { createContext, useContext } from "react";
import type { HotelContacts } from "@/types";

const HotelContactsContext = createContext<HotelContacts | null>(null);

/**
 * Контакты и расположение отеля для клиентских компонентов: шапка, мобильное меню, «Расположение»,
 * вопросы, панель контактов, бронирование. Серверный layout читает их из базы (getHotelContacts)
 * один раз на страницу и кладёт сюда — так же, как номера и услуги приходят через CatalogProvider.
 * Из конфига клиентский код контакты не берёт.
 */
export function HotelContactsProvider({
  contacts,
  children,
}: {
  contacts: HotelContacts;
  children: React.ReactNode;
}) {
  return <HotelContactsContext.Provider value={contacts}>{children}</HotelContactsContext.Provider>;
}

export function useHotelContacts(): HotelContacts {
  const contacts = useContext(HotelContactsContext);
  if (!contacts) {
    throw new Error("useHotelContacts вызван вне HotelContactsProvider — layout должен передать контакты отеля с сервера");
  }
  return contacts;
}
