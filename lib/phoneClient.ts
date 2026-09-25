"use client";

import { useEffect, useRef, useState } from "react";
import type { GuestPhone } from "@/lib/phone";

type Parser = (input: string) => GuestPhone | null;

/**
 * Разбор телефона в браузере. Метаданные библиотеки весят заметно, а нужны только на шаге
 * контактов, поэтому модуль подгружается отдельным куском при появлении формы, а не вместе
 * с первым экраном сайта.
 *
 * Загрузка необязательная. Не пришла (плохая сеть, кусок не отдался) — возвращается null,
 * и форма просто не проверяет формат на месте: она не ждёт загрузку, не блокирует кнопку и
 * не показывает ошибку загрузки. Номер в этом случае проверит сервер, и гость увидит ту же
 * ошибку у того же поля (lib/apiErrors.ts). Иначе сбой загрузки библиотеки запирал бы форму,
 * то есть мешал бы оставить заявку сильнее, чем отсутствие проверки.
 */
export function usePhoneParser(): Parser | null {
  const [parser, setParser] = useState<Parser | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;

    import("@/lib/phone")
      .then((phone) => {
        if (!cancelled) setParser(() => phone.parseGuestPhone);
      })
      .catch((error) => {
        // Не ошибка гостя и не повод что-то ему показывать: проверит сервер.
        console.warn("[phone] проверка номера в браузере недоступна, проверит сервер:", error);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return parser;
}
