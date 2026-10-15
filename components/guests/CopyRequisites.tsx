"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { GuestIcon } from "@/components/guests/GuestIcons";

/** Сколько держится «Реквизиты скопированы» на самой кнопке, мс */
const COPIED_MS = 2500;

/**
 * Кнопка «Скопировать реквизиты». Копирует переданный текст — все показанные заполненные строки обеих групп (его
 * собирает lib/guestsPage.ts). Современный clipboard API работает на https и localhost; на другом адресе или при
 * запрете браузера пробуем запасной путь (скрытое поле + execCommand).
 *
 * Успех — только на самой кнопке: подпись меняется на «Реквизиты скопированы» и примерно через 2,5 с возвращается.
 * Обе подписи лежат в одной ячейке сетки (неактивная невидима, но занимает место), поэтому ширина кнопки и
 * соседнее содержимое не скачут. Повторное нажатие перезапускает таймер. Отдельной видимой строки с результатом нет:
 * его озвучивает скрытая область aria-live. Ошибку, наоборот, показываем видимым сообщением (успех не изображаем),
 * кнопка остаётся доступной для повтора.
 */
export function CopyRequisites({ text, label, copiedText, failedText }: { text: string; label: string; copiedText: string; failedText: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = legacyCopy(text);
    }
    if (timer.current) clearTimeout(timer.current);
    if (ok) {
      setState("copied");
      timer.current = setTimeout(() => setState("idle"), COPIED_MS);
    } else {
      setState("failed");
    }
  }

  const copied = state === "copied";
  return (
    <div className="flex flex-col items-start gap-2 md:items-end">
      <Button variant="outline" size="sm" onClick={copy}>
        <span className="grid">
          <span aria-hidden={copied || undefined} className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${copied ? "invisible" : ""}`}>
            <GuestIcon name="copy" className="h-4 w-4" />
            {label}
          </span>
          <span aria-hidden={!copied || undefined} className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${copied ? "" : "invisible"}`}>
            <GuestIcon name="check" className="h-4 w-4" />
            {copiedText}
          </span>
        </span>
      </Button>
      {/* Результат — для экранного диктора; видимого текста под кнопкой нет */}
      <p aria-live="polite" className="sr-only">
        {copied ? copiedText : ""}
      </p>
      {state === "failed" && (
        <p role="alert" className="max-w-[16rem] text-sm text-red-700 md:text-right">
          {failedText}
        </p>
      )}
    </div>
  );
}

/** Запасной путь копирования без clipboard API; false — не вышло */
function legacyCopy(text: string): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(field);
  }
}
