"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { currentStayQuery } from "@/components/booking/stayParams";

/* Логотип обычно ведёт на "/". Если в адресе текущей страницы уже есть даты/гости (например,
   их туда пишет RoomUrlSync на странице номера), несём их с собой на главную — так же, как это
   делает breadcrumb "Главная" на странице номера. useSearchParams() здесь намеренно не
   используется: без Suspense он перевёл бы в динамический рендеринг всё дерево, где применён
   (см. комментарий про BookingUrlSync в BookingProvider.tsx), а Header стоит в layout.tsx на
   каждой странице сайта — так статика сломалась бы не только для страницы номера. Вместо этого
   читаем window.location.search напрямую в момент клика: значение всегда актуальное, независимо
   от того, реагирует ли React на history.replaceState.

   Логотип всегда значит «к началу главной». На самой главной переход на "/" ничего не делает —
   поэтому там он просто прокручивает страницу в самый верх (плавно, а при «уменьшении движения» —
   сразу) и убирает из адреса якорь (#booking и т. п.), чтобы обновление страницы не увело обратно
   вниз. Даты и гости в адресе остаются. */
export function HeaderLogoLink() {
  const router = useRouter();
  const pathname = usePathname();

  function handleClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (pathname === "/") {
      e.preventDefault();
      if (window.location.hash) history.replaceState(history.state, "", window.location.pathname + window.location.search);
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
      return;
    }
    const carried = currentStayQuery();
    if (!carried) return;
    e.preventDefault();
    router.push(`/?${carried}`);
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
