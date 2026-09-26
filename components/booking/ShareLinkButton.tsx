"use client";

import { useSyncExternalStore } from "react";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/Button";

/** Факт не меняется после загрузки страницы — подписка ничего не делает */
function subscribe() {
  return () => {};
}

function canShareNow() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

function canShareOnServer() {
  return false;
}

/**
 * «Отправить себе» на экране успеха — только там, где у устройства есть системное меню
 * «Поделиться» (в основном телефоны). `useSyncExternalStore` даёт `false` на сервере и на
 * самом первом клиентском рендере (снимок для гидратации), а настоящее значение — сразу
 * после неё: так кнопка не появляется до того, как факт можно узнать безопасно, но и не
 * требует ждать отдельного эффекта.
 */
export function ShareLinkButton({
  path,
  title,
  text,
  label,
  variant,
  size = "md",
  className,
}: {
  /** Относительный путь страницы заявки: «/request/<токен>» */
  path: string;
  title: string;
  text: string;
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}) {
  const canShare = useSyncExternalStore(subscribe, canShareNow, canShareOnServer);

  if (!canShare) return null;

  async function handleShare() {
    const url = new URL(path, window.location.origin).toString();
    try {
      await navigator.share({ title, text, url });
    } catch {
      // Гость сам закрыл системное меню «Поделиться» (AbortError) или поделиться не удалось —
      // в обоих случаях это не ошибка формы, показывать нечего.
    }
  }

  return (
    <Button type="button" onClick={handleShare} variant={variant} size={size} className={className}>
      {label}
    </Button>
  );
}
