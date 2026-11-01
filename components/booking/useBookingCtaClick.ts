"use client";

import { useCallback, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { currentStayQuery } from "@/components/booking/stayParams";

/**
 * Кнопка «Забронировать» в шапке и меню: ведёт на `/booking` и несёт даты и гостей из адреса текущей страницы. Адрес
 * читается в момент клика (как у HeaderLogoLink): шапка вне провайдера формы, а адрес дописывает BookingUrlWriter.
 * Адреса нет — обычный переход, страница сама возьмёт черновик из хранилища. Клик с модификатором — новая вкладка.
 */
export function useBookingCtaClick() {
  const router = useRouter();

  return useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const carried = currentStayQuery();
      if (!carried) return;
      event.preventDefault();
      router.push(`/booking?${carried}`);
    },
    [router]
  );
}
