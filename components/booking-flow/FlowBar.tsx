import type { ReactNode } from "react";

/**
 * Нижняя панель шага: итог выбора и главное действие. Прилипает к нижнему краю окна, пока
 * список прокручивается, и встаёт на своё место у конца страницы.
 */
export function FlowBar({ children }: { children: ReactNode }) {
  return (
    <div
      className="sticky bottom-3 z-20 mt-8 flex flex-col gap-4 rounded-2xl border border-black/10 bg-card/95 p-4 shadow-lg
        backdrop-blur md:flex-row md:items-center md:justify-between md:gap-6 md:p-5"
    >
      {children}
    </div>
  );
}
