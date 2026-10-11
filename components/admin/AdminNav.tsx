"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { siteConfig } from "@/config/site.config";
import { useAdminLive } from "@/components/admin/live/AdminLiveProvider";

interface NavItem {
  label: string;
  href: string;
  /** Раздел ещё не реализован — рендерится как неактивная подпись, без ссылки. */
  comingSoon?: boolean;
  /** Другие адреса, на которых пункт тоже подсвечен (вкладки раздела) */
  alsoActiveOn?: string[];
}

const NAV_ITEMS: NavItem[] = [
  { label: "Дашборд", href: "/admin" },
  { label: "Заявки и брони", href: "/admin/bookings" },
  { label: "Шахматка", href: "/admin/chessboard" },
  { label: "Номера и цены", href: "/admin/rooms" },
  // Услуги и удобства номеров — разные сущности, общая только навигация: две вкладки
  { label: "Услуги и удобства", href: "/admin/services", alsoActiveOn: ["/admin/amenities"] },
  { label: "Гости", href: "/admin/guests" },
  // Телефон, почта, мессенджеры и адрес отеля — для всего сайта
  { label: "Контакты и расположение", href: "/admin/contacts" },
];

export function AdminNav() {
  const pathname = usePathname();
  const router = useRouter();
  const activeItem = useRef<HTMLLIElement>(null);
  const { data } = useAdminLive();
  const newRequests = data?.newRequests ?? 0;

  // На телефоне меню прокручивается вбок: подтягиваем активный раздел в видимую часть,
  // иначе непонятно, в каком разделе находишься
  useEffect(() => {
    activeItem.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [pathname]);

  async function handleLogout() {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  }

  return (
    <nav className="md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-black/10 bg-card md:flex md:flex-col md:h-screen md:sticky md:top-0">
      <div className="px-6 py-6 md:py-8">
        <p className="font-heading text-lg font-semibold text-accent">{siteConfig.business.name} · Админ</p>
      </div>
      <ul className="px-3 pb-4 md:pb-8 flex md:flex-col gap-1 overflow-x-auto md:overflow-visible">
        {NAV_ITEMS.map((item) => {
          // Раздел подсвечен и на вложенных страницах: карточка заявки — это тоже «Заявки и брони»
          const active =
            item.href === "/admin"
              ? pathname === "/admin"
              : [item.href, ...(item.alsoActiveOn ?? [])].some((prefix) => pathname.startsWith(prefix));
          // Заявки, ждущие ответа (задача 7) — только у пункта «Заявки и брони»
          const badge = item.href === "/admin/bookings" && newRequests > 0 ? newRequests : null;
          if (item.comingSoon) {
            return (
              <li key={item.href} className="shrink-0">
                <span className="block rounded-xl px-3 py-2 text-sm opacity-40 cursor-default whitespace-nowrap">
                  {item.label}
                </span>
              </li>
            );
          }
          return (
            <li key={item.href} ref={active ? activeItem : undefined} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition whitespace-nowrap ${
                  active ? "bg-accent-soft text-accent font-medium" : "hover:bg-accent-soft/60"
                }`}
              >
                {item.label}
                {/* Число само меняется каждый опрос — не aria-live, звучал бы на каждый безрезультатный опрос */}
                {badge !== null && (
                  <span className="rounded-full bg-accent text-white text-xs font-medium min-w-5 h-5 px-1.5 flex items-center justify-center">
                    {badge}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="px-3 pt-3 pb-6 md:mt-auto flex flex-col gap-1 border-t border-black/10">
        <a
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Открыть сайт отеля «${siteConfig.business.name}» (откроется в новой вкладке)`}
          className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-accent hover:bg-accent-soft/60 transition"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            className="w-4 h-4 shrink-0"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M11.5 3.5H16.5V8.5" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 3.5L9 11" />
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M14.5 11.5V15.5C14.5 16.0523 14.0523 16.5 13.5 16.5H4.5C3.94772 16.5 3.5 16.0523 3.5 15.5V6.5C3.5 5.94772 3.94772 5.5 4.5 5.5H8.5"
            />
          </svg>
          <span className="truncate">Открыть сайт</span>
        </a>
        <button
          onClick={handleLogout}
          className="w-full text-left rounded-xl px-3 py-2 text-sm opacity-70 hover:opacity-100 hover:bg-accent-soft/60 transition"
        >
          Выйти
        </button>
      </div>
    </nav>
  );
}
