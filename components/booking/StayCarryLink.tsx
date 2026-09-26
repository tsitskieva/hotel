"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { currentStayQuery } from "@/components/booking/stayParams";

/**
 * Ссылка, которая несёт даты и гостей из адреса текущей страницы — тем же способом, что
 * логотип в шапке (HeaderLogoLink): адрес читается в момент клика. Нужна там, где ссылку
 * рисует блок вне состояния формы, — например «Другие номера» на странице номера: без неё
 * гость, выбравший даты, на соседнем номере начинал бы поиск заново.
 *
 * Клик с модификатором (новая вкладка) остаётся обычным переходом по href.
 */
export function StayCarryLink({ href, onClick, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const router = useRouter();

  function handleClick(e: React.MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const carried = currentStayQuery();
    if (!carried) return;
    e.preventDefault();
    router.push(`${href}?${carried}`);
  }

  return <Link href={href} onClick={handleClick} {...props} />;
}
