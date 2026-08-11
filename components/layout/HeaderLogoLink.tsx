"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { siteConfig } from "@/config/site.config";

const CARRIED_PARAMS = ["checkIn", "checkOut", "adults", "children"];

/* Логотип обычно ведёт на "/". Если в адресе текущей страницы уже есть даты/гости (например,
   их туда пишет RoomUrlSync на странице номера), несём их с собой на главную — так же, как это
   делает breadcrumb "Главная" на странице номера. useSearchParams() здесь намеренно не
   используется: без Suspense он перевёл бы в динамический рендеринг всё дерево, где применён
   (см. комментарий про BookingUrlSync в BookingProvider.tsx), а Header стоит в layout.tsx на
   каждой странице сайта — так статика сломалась бы не только для страницы номера. Вместо этого
   читаем window.location.search напрямую в момент клика: значение всегда актуальное, независимо
   от того, реагирует ли React на history.replaceState. */
export function HeaderLogoLink() {
  const router = useRouter();

  function handleClick(e: React.MouseEvent<HTMLAnchorElement>) {
    const current = new URLSearchParams(window.location.search);
    const carried = new URLSearchParams();
    for (const key of CARRIED_PARAMS) {
      const value = current.get(key);
      if (value) carried.set(key, value);
    }
    if (carried.size === 0) return;
    e.preventDefault();
    router.push(`/?${carried.toString()}`);
  }

  return (
    <Link href="/" onClick={handleClick} className="flex flex-col leading-none min-w-0 shrink-0">
      <span className="text-xl md:text-2xl font-bold uppercase tracking-tight truncate">
        {siteConfig.business.shortName}
      </span>
      <span className="text-[11px] font-normal tracking-wide opacity-60 truncate">
        {siteConfig.business.type}
      </span>
    </Link>
  );
}
