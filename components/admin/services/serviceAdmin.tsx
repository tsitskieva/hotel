/** Общее для списка услуг и редактора (задача 20, этап 9) */

/** Почему услугу нельзя удалить: она в истории заявок — правило lib/db/services.ts, deleteService */
export const HAS_HISTORY_TEXT =
  "Удалить услугу нельзя: она есть в заявках или бронированиях, включая отменённые и отклонённые. Чтобы история оставалась понятной, такую услугу нельзя удалить полностью.";

/** Почему услугу нельзя удалить: её показывают блоки, которые пока настраивает разработчик */
export const IN_DEVELOPER_BLOCKS_TEXT =
  "Удалить услугу нельзя: её упоминают блоки «Ещё для вашего комфорта» на странице «Услуги» или «Сервис и забота» на главной — их пока настраивает разработчик.";

/** Отказ ручки услуг словами владельца */
export function serviceErrorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "showcase_incomplete":
      return "Чтобы показывать карточку в «Ключевых услугах», заполните текст карточки — или выключите показ.";
    case "has_history":
      return `${HAS_HISTORY_TEXT} Если она больше не нужна, выключите «Предлагать гостям в форме заявки».`;
    case "in_developer_blocks":
      return `${IN_DEVELOPER_BLOCKS_TEXT} Чтобы гости не могли её добавить, выключите «Предлагать гостям в форме заявки».`;
    case "stale":
      return "Список изменился — обновите страницу и повторите.";
    case "not_found":
      return "Услуга не найдена — возможно, её удалили. Обновите страницу.";
    case "invalid_input":
      return "Проверьте заполнение полей.";
    default:
      return "Не удалось сохранить. Попробуйте ещё раз.";
  }
}

const BADGE = "inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium";

/** Где услуга сейчас: в форме заявки и на странице «Услуги» — два независимых состояния */
export function ServiceBadges({ isActive, featured }: { isActive: boolean; featured: boolean }) {
  return (
    <>
      <span className={`${BADGE} ${isActive ? "bg-green-100 text-green-800" : "bg-black/5 text-black/60"}`}>
        {isActive ? "Предлагается в заявке" : "Не предлагается"}
      </span>
      {featured && <span className={`${BADGE} bg-accent-soft text-accent-deep`}>Карточка на странице «Услуги»</span>}
    </>
  );
}
