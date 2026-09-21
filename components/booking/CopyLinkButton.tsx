"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Копирование ссылки на страницу заявки — и на экране после отправки, и в карточке заявки
 * в админке. Один компонент на оба места: подтверждение, откат и поведение с клавиатуры
 * должны быть одинаковыми, а расходятся такие мелочи мгновенно.
 *
 * Принимает путь, а не готовый адрес: адрес собирается в момент нажатия, уже в браузере.
 * Собирать его при отрисовке нельзя — на сервере origin неизвестен, и в админке, которая
 * рендерится и на сервере тоже, разметка разошлась бы при гидратации.
 */

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    // Доступен только в защищённом контексте. На встрече демо иногда открывают по
    // http://192.168.…, поэтому дальше идёт откат, а не сообщение об ошибке.
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Пользователь мог запретить доступ к буферу — пробуем старый способ
  }

  try {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(field);
    return copied;
  } catch {
    return false;
  }
}

export function CopyLinkButton({
  path,
  label,
  className,
  disabled,
}: {
  /** Относительный путь страницы заявки: «/request/<токен>» */
  path: string;
  label: string;
  className?: string;
  disabled?: boolean;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const [url, setUrl] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  async function handleCopy() {
    const absolute = new URL(path, window.location.origin).toString();
    const copied = await copyToClipboard(absolute);

    setUrl(absolute);
    setState(copied ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    // Подтверждение держится несколько секунд и уходит: залипшее «Скопировано» через
    // минуту перестаёт что-либо значить
    if (copied) timer.current = setTimeout(() => setState("idle"), 4000);
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={handleCopy} disabled={disabled} className={className}>
        {state === "copied" ? "Скопировано" : label}
      </button>

      {/* Подтверждение для экранного диктора: цвет и подпись кнопки он не озвучивает */}
      <span role="status" aria-live="polite" className="sr-only">
        {state === "copied" ? "Ссылка скопирована" : ""}
      </span>

      {state === "failed" && (
        <p className="text-sm">
          Браузер не дал скопировать. Скопируйте адрес вручную:{" "}
          <span className="break-all font-medium">{url}</span>
        </p>
      )}
    </div>
  );
}
