"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { HeaderLogoLink } from "@/components/layout/HeaderLogoLink";
import { useHasBookingAnchor } from "@/components/booking/bookingAnchor";

/* "Номера" и "Услуги" — отдельные страницы, остальные пункты остаются якорями главной.
   path вместо id означает: это адрес, а не секция, и у него бывает активное состояние —
   на самой странице и на вложенных (/rooms/suite — часть раздела "Номера"). */
const NAV_ITEMS: { label: string; id?: string; path?: string }[] = [
  { label: "Номера", path: "/rooms" },
  { label: "Услуги", path: "/services" },
  { label: "Расположение", id: "location" },
  { label: "Контакты", id: "contacts" },
];

export function Header() {
  const pathname = usePathname();
  const isHome = pathname === "/";
  const isInSection = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const hasBookingAnchor = useHasBookingAnchor();
  const [scrolled, setScrolled] = useState(false);
  const isTransparent = isHome && !scrolled;

  useEffect(() => {
    function onScroll() {
      setScrolled(window.scrollY > 8);
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`sticky top-0 z-50 h-[var(--header-height)] transition-colors ${
        isTransparent ? "bg-transparent" : "bg-background/80 backdrop-blur shadow-md"
      } ${isTransparent ? "text-white" : "text-foreground"}`}
    >
      <div className="h-full px-6 md:px-12">
        <div className="relative max-w-[var(--container-width)] mx-auto h-full flex items-center justify-between">
          <HeaderLogoLink />

          <nav className="hidden xl:flex items-center gap-8 text-base absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            {NAV_ITEMS.map((item) => {
              const active = item.path ? isInSection(item.path) : false;
              return (
                <a
                  key={item.label}
                  href={item.path ?? (isHome ? `#${item.id}` : `/#${item.id}`)}
                  aria-current={active ? "page" : undefined}
                  className={`transition hover:text-accent ${
                    active
                      ? "text-accent opacity-100 underline underline-offset-8 decoration-2"
                      : "opacity-80 hover:opacity-100"
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex items-center gap-6 md:gap-8 lg:gap-12 text-sm">
            <a
              href={`tel:${siteConfig.contact.phone.replace(/[^+\d]/g, "")}`}
              className="hidden md:inline-block opacity-80 hover:opacity-100 transition"
            >
              {siteConfig.contact.phone}
            </a>

            <a
              /* Общее правило шаблона (см. bookingAnchor.ts): на странице с реальным виджетом
                 бронирования — относительный якорь к полосе дат, гостя никуда не уводим;
                 на странице без виджета — каталог /rooms, где даты действительно выбираются. */
              href={hasBookingAnchor ? "#booking" : "/rooms"}
              className="shrink-0 rounded-xl bg-accent text-white px-5 py-2.5 font-medium hover:brightness-110 transition"
            >
              {siteConfig.booking.cta.checkDates}
            </a>
          </div>
        </div>
      </div>
    </header>
  );
}
