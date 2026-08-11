"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { HeaderLogoLink } from "@/components/layout/HeaderLogoLink";

const NAV_ITEMS = [
  { id: "rooms", label: "Номера" },
  { id: "services", label: "Услуги" },
  { id: "location", label: "Расположение" },
  { id: "contacts", label: "Контакты" },
];

export function Header() {
  const pathname = usePathname();
  const isHome = pathname === "/";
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
            {NAV_ITEMS.map((item) => (
              <a
                key={item.id}
                href={isHome ? `#${item.id}` : `/#${item.id}`}
                className="opacity-80 hover:opacity-100 hover:text-accent transition"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-6 md:gap-8 lg:gap-12 text-sm">
            <a
              href={`tel:${siteConfig.contact.phone.replace(/[^+\d]/g, "")}`}
              className="hidden md:inline-block opacity-80 hover:opacity-100 transition"
            >
              {siteConfig.contact.phone}
            </a>

            <a
              /* Якорь относительный: id="booking" есть и на главной, и на странице
                 номера — так кнопка не уводит гостя со страницы номера. */
              href="#booking"
              className="shrink-0 rounded-xl bg-accent text-white px-5 py-2.5 font-medium hover:brightness-110 transition"
            >
              Проверить даты
            </a>
          </div>
        </div>
      </div>
    </header>
  );
}
