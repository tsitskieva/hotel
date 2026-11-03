"use client";

import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { GuestIcon } from "@/components/guests/GuestIcons";
import { COPY_MESSAGES } from "@/lib/contactsLabels";
import { copyToClipboard } from "@/lib/copyToClipboard";

/**
 * Кнопка копирования для страницы контактов. Копирует переданный текст и по результату показывает уведомление
 * (components/ui/Toast.tsx): «скопировано» — только когда копирование завершилось, иначе «Не удалось скопировать».
 * Фокус остаётся на кнопке. Это отдельная кнопка рядом со ссылкой, а не вложенная в неё.
 *
 * - `icon` — квадратная кнопка со значком справа от телефона и почты; название действия — в `label` (для скринридера);
 * - `value` — такая же кнопка у значения реквизитов: 44 px на телефоне, с lg меньше, значений в блоке много;
 * - `text` — кнопка с подписью («Скопировать реквизиты»).
 */
export function CopyButton({
  text,
  successMessage,
  label,
  kind = "icon",
}: {
  text: string;
  successMessage: string;
  label: string;
  kind?: "icon" | "value" | "text";
}) {
  const toast = useToast();

  async function copy() {
    const ok = await copyToClipboard(text);
    if (ok) toast.show(successMessage, "success");
    else toast.show(COPY_MESSAGES.failed, "error");
  }

  if (kind === "text") {
    return (
      <Button variant="outline" size="sm" onClick={copy} data-copy>
        <GuestIcon name="copy" className="h-4 w-4" />
        {label}
      </Button>
    );
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={label}
      data-copy
      className={`inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-foreground/15 bg-card text-accent-deep transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${kind === "value" ? "lg:h-9 lg:w-9" : "lg:h-12 lg:w-12"}`}
    >
      <GuestIcon name="copy" className={kind === "value" ? "h-5 w-5 lg:h-4 lg:w-4" : "h-5 w-5"} />
    </button>
  );
}
