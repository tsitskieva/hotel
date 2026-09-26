"use client";

/* Сообщения «всё занято», «нет номеров для N гостей» и блок для групп — общие с главной,
   в components/booking/SearchNotices.tsx и GroupStayNotice.tsx. */

/**
 * Проверить занятость не удалось. Тон тот же, что в виджете на главной: это не тупик —
 * заявку можно отправить, отель подтвердит даты при обработке.
 */
export function AvailabilityErrorNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <p
      className="rounded-xl bg-accent-soft/50 px-4 py-3 text-sm text-foreground/80"
      role="status"
    >
      Не удалось проверить занятость.{" "}
      <button type="button" onClick={onRetry} className="text-accent font-medium underline">
        Повторить
      </button>{" "}
      — или продолжайте: отель подтвердит даты при обработке заявки.
    </p>
  );
}
