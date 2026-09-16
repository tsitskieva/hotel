/**
 * Отметка постоянного гостя. Контурная, а не заливкой: заливки в админке занимают статусы броней,
 * и отметку нельзя спутать со статусом.
 */
export function RepeatGuestBadge({ count }: { count: number }) {
  return (
    <span
      className="inline-block whitespace-nowrap rounded-full border border-accent/50 px-2.5 py-0.5 text-xs font-medium text-accent"
      title={`Обращений: ${count}`}
    >
      Повторный гость · {count}
    </span>
  );
}
