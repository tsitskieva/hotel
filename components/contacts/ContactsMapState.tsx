"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

/**
 * Состояние карты страницы контактов, общее для её частей: карточка адреса вверху (ссылка «Показать на карте ↓») и блок
 * расположения ниже (сама карта) — разные места страницы, а «карта не загрузилась» узнаёт только блок расположения.
 * Пока карта не отказала, ссылка ведёт к ней; отказала — ссылка не должна вести в пустое место и уступает место внешнему
 * маршруту. Карты нет с самого начала (нет точки или ключа) — сервер ссылку к карте вовсе не выводит.
 */
const Context = createContext<{ failed: boolean; markFailed: () => void } | null>(null);

export function ContactsMapStateProvider({ children }: { children: ReactNode }) {
  const [failed, setFailed] = useState(false);
  const markFailed = useCallback(() => setFailed(true), []);
  return <Context.Provider value={{ failed, markFailed }}>{children}</Context.Provider>;
}

export function useContactsMapState() {
  const value = useContext(Context);
  if (!value) throw new Error("ContactsMapStateProvider не найден");
  return value;
}
