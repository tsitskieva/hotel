"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import type { LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

/**
 * Окно подробностей места — одно на страницу (каталог, карточки главной, карта на широком экране).
 * Открывает его карточка или плашка карты через useLeisurePopup().open; одновременно открыто не больше
 * одного окна. Сам диалог (LeisurePopupDialog) подгружается при первом открытии: главная ради него
 * не тяжелеет. После закрытия фокус возвращается на тот элемент, который окно открыл.
 */

const LeisurePopupDialog = dynamic(() => import("@/components/leisure/LeisurePopupDialog"), { ssr: false });

interface PopupContext {
  open: (place: LeisurePlaceView, opener: HTMLElement) => void;
}

const Context = createContext<PopupContext | null>(null);

export function useLeisurePopup(): PopupContext {
  const value = useContext(Context);
  if (!value) throw new Error("useLeisurePopup вне LeisurePopupProvider");
  return value;
}

export function LeisurePopupProvider({ labels, children }: { labels: LeisurePageTexts["popup"]; children: ReactNode }) {
  const [place, setPlace] = useState<LeisurePlaceView | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Пока окно открыто, фон inert — второе открыть нельзя; проверка на всякий случай
  const open = useCallback((next: LeisurePlaceView, element: HTMLElement) => {
    if (opener.current) return;
    opener.current = element;
    setPlace(next);
  }, []);

  const close = useCallback(() => {
    const element = opener.current;
    opener.current = null;
    setPlace(null);
    // Фокус — на элемент, который открыл окно, когда диалог уже ушёл из top layer
    if (element) requestAnimationFrame(() => element.focus({ preventScroll: true }));
  }, []);

  return (
    <Context.Provider value={{ open }}>
      {children}
      {place && <LeisurePopupDialog key={place.id} place={place} labels={labels} onClose={close} />}
    </Context.Provider>
  );
}
