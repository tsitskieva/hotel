"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QrIcon } from "@/components/contacts/ContactsIcons";

/**
 * QR-код мессенджера: одно модальное окно на страницу, его открывает кнопка рядом со ссылкой «Написать». Только на
 * широком экране (от lg): ниже кнопок QR в разметке нет вовсе (ни в порядке чтения, ни в Tab), а ссылка мессенджера
 * открывает его сразу. Открытое окно закрывается, когда экран сужается ниже lg (поворот, изменение окна).
 *
 * Окно — нативный `<dialog>` в модальном режиме, как окна услуг и «Чем заняться» (MessengerQrDialog); одновременно открыто не
 * больше одного. После закрытия фокус возвращается на кнопку, которая окно открыла. Код строит библиотека локально, и
 * её кусок кода скачивается только при первом открытии окна.
 */

/** Те же границы, что у раскладки карточек: ширина, с которой на странице есть кнопки QR */
export const QR_MEDIA = "(min-width: 1024px)";

const MessengerQrDialog = dynamic(() => import("@/components/contacts/MessengerQrDialog"), { ssr: false });

export interface QrTarget {
  /** Название мессенджера: «Telegram», «WhatsApp» */
  label: string;
  /** Ссылка, которую кодирует QR и которую открывает «Написать»: та же, что у основной ссылки мессенджера */
  href: string;
}

const Context = createContext<{ open: (target: QrTarget, opener: HTMLElement) => void } | null>(null);

export function QrDialogProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<QrTarget | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Пока одно окно открыто, фон inert — второе открыть нельзя; проверка на всякий случай. Ниже lg кнопок QR нет
  const open = useCallback((next: QrTarget, element: HTMLElement) => {
    if (opener.current || !window.matchMedia(QR_MEDIA).matches) return;
    opener.current = element;
    setTarget(next);
  }, []);

  const close = useCallback(() => {
    const element = opener.current;
    opener.current = null;
    setTarget(null);
    // Фокус — на кнопку, которая открыла окно, когда диалог уже ушёл из top layer
    if (element) requestAnimationFrame(() => element.focus({ preventScroll: true }));
  }, []);

  // Экран сузился до мобильного — окну на нём не место: закрываем
  useEffect(() => {
    if (!target) return;
    const query = window.matchMedia(QR_MEDIA);
    const onChange = () => {
      if (!query.matches) close();
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [target, close]);

  return (
    <Context.Provider value={{ open }}>
      {children}
      {target && <MessengerQrDialog target={target} onClose={close} />}
    </Context.Provider>
  );
}

/** Кнопка QR рядом со ссылкой мессенджера (только в раскладке от lg — её вставляет карточка связи) */
export function QrButton({ target }: { target: QrTarget }) {
  const context = useContext(Context);
  if (!context) throw new Error("QrButton вне QrDialogProvider");
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`Показать QR-код: ${target.label}`}
      data-qr-button
      onClick={(event) => context.open(target, event.currentTarget)}
      className="inline-flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-foreground/15 bg-card text-accent-deep transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <QrIcon className="h-5 w-5" />
    </button>
  );
}
