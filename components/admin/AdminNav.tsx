"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { useAdminLive } from "@/components/admin/live/AdminLiveProvider";

type IconName = "dashboard" | "requests" | "chessboard" | "rooms" | "services" | "guests" | "list" | "page" | "form";

interface SubItem {
  label: string;
  href: string;
  icon: IconName;
  /** Подраздел активен на этих адресах (кроме собственного) */
  match: (pathname: string) => boolean;
}

interface NavItem {
  label: string;
  href: string;
  icon: IconName;
  /** Подменю: название-ссылка ведёт на первый пункт, отдельная стрелка раскрывает и сворачивает */
  children?: SubItem[];
}

const SERVICES_BASE = "/admin/services";

const NAV_ITEMS: NavItem[] = [
  { label: "Дашборд", href: "/admin", icon: "dashboard" },
  { label: "Заявки и бронирования", href: "/admin/bookings", icon: "requests" },
  { label: "Шахматка", href: "/admin/chessboard", icon: "chessboard" },
  // Удобства номеров — вкладка этого раздела (/admin/rooms/amenities), не отдельный пункт
  { label: "Номера", href: "/admin/rooms", icon: "rooms" },
  {
    label: "Услуги",
    href: SERVICES_BASE,
    icon: "services",
    children: [
      // Страница услуги (/admin/services/<id>) — тоже «Все услуги»: редактор открывают оттуда
      {
        label: "Все услуги",
        href: SERVICES_BASE,
        icon: "list",
        match: (pathname) => pathname.startsWith(SERVICES_BASE) && !pathname.startsWith(`${SERVICES_BASE}/site-page`) && !pathname.startsWith(`${SERVICES_BASE}/booking-form`),
      },
      { label: "Страница «Услуги»", href: `${SERVICES_BASE}/site-page`, icon: "page", match: (pathname) => pathname.startsWith(`${SERVICES_BASE}/site-page`) },
      { label: "Форма заявки", href: `${SERVICES_BASE}/booking-form`, icon: "form", match: (pathname) => pathname.startsWith(`${SERVICES_BASE}/booking-form`) },
    ],
  },
  { label: "Гости", href: "/admin/guests", icon: "guests" },
];

const ICON_PATHS: Record<IconName, string[]> = {
  dashboard: ["M3.5 3.5h5v5h-5z", "M11.5 3.5h5v5h-5z", "M3.5 11.5h5v5h-5z", "M11.5 11.5h5v5h-5z"],
  requests: ["M6 3.5h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z", "M8 7.5h4", "M8 10.5h4", "M8 13.5h2"],
  chessboard: ["M3.5 4.5a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z", "M3.5 8.2h13", "M3.5 11.8h13", "M8.5 3.5v13"],
  rooms: ["M3.5 15.5V5.5", "M3.5 12.5h13v3", "M16.5 12.5v-2a2 2 0 0 0-2-2h-5v4", "M6.4 9.2a1.1 1.1 0 1 0 0-.01"],
  services: ["M3.5 15h13", "M5 15a5 5 0 0 1 10 0", "M10 6.5V10", "M8.5 6.5h3"],
  guests: ["M10 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M4 16.5c0-3 2.7-5 6-5s6 2 6 5"],
  list: ["M7.5 5.5h9", "M7.5 10h9", "M7.5 14.5h9", "M4 5.5h.01", "M4 10h.01", "M4 14.5h.01"],
  page: ["M4 4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z", "M4 8h12", "M7 11h6", "M7 13.5h4"],
  form: ["M6 3.5h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z", "M7.5 8.2l1.3 1.3 2.4-2.6", "M7.5 13h5"],
};

/** Небольшие линейные иконки в том же стиле (stroke), что и «Открыть сайт» ниже; текст остаётся основным */
function NavIcon({ name }: { name: IconName }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} className="w-4 h-4 shrink-0 opacity-70">
      {ICON_PATHS[name].map((d) => (
        <path key={d} strokeLinecap="round" strokeLinejoin="round" d={d} />
      ))}
    </svg>
  );
}

const itemBase = "flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition whitespace-nowrap";

export function AdminNav() {
  const pathname = usePathname();
  const router = useRouter();
  const activeItem = useRef<HTMLLIElement>(null);
  const { data } = useAdminLive();
  const newRequests = data?.newRequests ?? 0;

  // Подменю «Услуг»: вне раздела свёрнуто, на его адресах раскрывается само. Дальше владелец может
  // свернуть и развернуть вручную; новый заход в раздел снова раскрывает
  const inServices = pathname.startsWith(SERVICES_BASE);
  const [servicesOpen, setServicesOpen] = useState(inServices);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (inServices) setServicesOpen(true);
  }
  const submenuId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);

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
    <nav aria-label="Разделы админки" className="md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-black/10 bg-card md:flex md:flex-col md:h-screen md:overflow-y-auto md:sticky md:top-0">
      <div className="px-6 py-6 md:py-8">
        <p className="font-heading text-lg font-semibold text-accent">{siteConfig.business.name} · Админ</p>
      </div>
      <ul className="px-3 pb-4 md:pb-8 flex md:flex-col items-start md:items-stretch gap-1 overflow-x-auto md:overflow-visible">
        {NAV_ITEMS.map((item) => {
          // Раздел подсвечен и на вложенных страницах: карточка заявки — это тоже «Заявки и бронирования»
          const active = item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
          // Заявки, ждущие ответа (задача 7) — только у пункта «Заявки и бронирования»
          const badge = item.href === "/admin/bookings" && newRequests > 0 ? newRequests : null;
          const activeClass = active ? "bg-accent-soft text-accent font-medium" : "hover:bg-accent-soft/60";

          if (item.children) {
            return (
              <li
                key={item.href}
                ref={active ? activeItem : undefined}
                className="shrink-0 md:shrink"
                onKeyDown={(event) => {
                  // Esc в подменю сворачивает его и возвращает фокус на стрелку
                  if (event.key === "Escape" && servicesOpen) {
                    setServicesOpen(false);
                    toggleRef.current?.focus();
                  }
                }}
              >
                <div className={`flex items-center rounded-xl ${activeClass}`}>
                  <Link href={item.href} aria-current={active ? "true" : undefined} className={`${itemBase} flex-1 min-w-0`}>
                    <NavIcon name={item.icon} />
                    {item.label}
                  </Link>
                  <button
                    ref={toggleRef}
                    type="button"
                    onClick={() => setServicesOpen((open) => !open)}
                    aria-expanded={servicesOpen}
                    aria-controls={submenuId}
                    aria-label={`${servicesOpen ? "Свернуть" : "Развернуть"} подменю «${item.label}»`}
                    className="mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-black/5"
                  >
                    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className={`w-4 h-4 transition ${servicesOpen ? "rotate-180" : ""}`}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5.5 8l4.5 4.5L14.5 8" />
                    </svg>
                  </button>
                </div>
                <ul id={submenuId} hidden={!servicesOpen} className="mt-1 ml-4 flex flex-col gap-0.5 border-l border-black/10 pl-2">
                  {item.children.map((child) => {
                    const childActive = inServices && child.match(pathname);
                    return (
                      <li key={child.href}>
                        <Link
                          href={child.href}
                          aria-current={childActive ? "page" : undefined}
                          className={`${itemBase} py-1.5 ${childActive ? "bg-accent-soft text-accent font-medium" : "hover:bg-accent-soft/60"}`}
                        >
                          <NavIcon name={child.icon} />
                          {child.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          }

          return (
            <li key={item.href} ref={active ? activeItem : undefined} className="shrink-0 md:shrink">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`${itemBase} justify-between ${activeClass}`}
              >
                <span className="flex items-center gap-2">
                  <NavIcon name={item.icon} />
                  {item.label}
                </span>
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
