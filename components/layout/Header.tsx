"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { siteConfig } from "@/config/site.config";
import type { HeaderNavItem } from "@/types";
import { HeaderLogoLink } from "@/components/layout/HeaderLogoLink";
import { HeaderMenu, MENU_ID } from "@/components/layout/HeaderMenu";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import { MENU_CLOSE_MS, MENU_EASE_CSS, MENU_OPEN_MS } from "@/components/layout/menuMotion";
import { useHasBookingAnchor } from "@/components/booking/bookingAnchor";
import { Button } from "@/components/ui/Button";
import { telHref } from "@/lib/hotelContactLinks";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/* Зазор между центрированными пунктами и логотипом / правой группой: заметно больше зазора
   между самими пунктами (gap-8), иначе меню читается как продолжение логотипа или телефона. */
const NAV_GAP = 40;
/* Минимальный просвет между логотипом и правой группой, когда пунктов в шапке уже нет. */
const MIN_GAP = 12;

/**
 * Что помещается в шапку. Уровень выбирается измерением, а не медиазапросом: подписи пунктов
 * и название отеля берутся из данных, и у другого отеля ширина пунктов другая — а «дыры»,
 * где нет ни пунктов, ни кнопки меню, быть не должно.
 *
 * 0 — пункты в шапке, кнопки меню нет;
 * 1 — кнопка меню вместо пунктов, «Проверить даты» остаётся в шапке;
 * 2 — совсем узко: в шапке только логотип и кнопка меню, «Проверить даты» уходит в меню.
 *
 * null — до первого измерения (сервер и первый кадр): раскладку решают обычные брейкпоинты,
 * близкие к типичным данным, чтобы до гидратации шапка не ломалась и не прыгала.
 */
type FitLevel = 0 | 1 | 2;

/* Длительность и кривая переходов, синхронных с панелью: значок, кнопка и цвет шапки.
   Открытие — как у панели, закрытие — быстрее. */
function menuTiming(open: boolean) {
  return {
    transitionDuration: `${open ? MENU_OPEN_MS : MENU_CLOSE_MS}ms`,
    transitionTimingFunction: MENU_EASE_CSS,
  };
}

/* Три полоски превращаются в крестик: крайние сдвигаются к середине (5 = расстояние между
   линиями) и поворачиваются на 45°, средняя гаснет. Только transform и opacity, с теми же
   длительностью и кривой, что у панели. transform-box: fill-box — чтобы поворот шёл вокруг
   центра самой линии, а не вьюпорта SVG. */
function MenuIcon({ open }: { open: boolean }) {
  const line = "origin-center [transform-box:fill-box] transition-[transform,opacity] motion-reduce:transition-none";
  const timing = menuTiming(open);
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      className="w-5 h-5"
      aria-hidden
    >
      <path
        d="M4 7h16"
        className={line}
        style={{ ...timing, transform: open ? "translateY(5px) rotate(45deg)" : undefined }}
      />
      <path d="M4 12h16" className={line} style={{ ...timing, opacity: open ? 0 : 1 }} />
      <path
        d="M4 17h16"
        className={line}
        style={{ ...timing, transform: open ? "translateY(-5px) rotate(-45deg)" : undefined }}
      />
    </svg>
  );
}

export function Header() {
  const pathname = usePathname();
  const isHome = pathname === "/";
  const isInSection = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const hasBookingAnchor = useHasBookingAnchor();
  const { phone } = useHotelContacts();
  const [scrolled, setScrolled] = useState(false);

  const { navItems } = siteConfig.header;
  const ctaHref = hasBookingAnchor ? "#booking" : "/rooms";
  const hrefFor = (item: HeaderNavItem) => item.path ?? (isHome ? `#${item.id}` : `/#${item.id}`);
  const isActive = (item: HeaderNavItem) => (item.path ? isInSection(item.path) : false);

  const [open, setOpen] = useState(false);
  /* Смена адреса (в том числе «Назад» браузера) закрывает меню. Состояние сбрасывается прямо
     в рендере — приём React для «подстроить состояние под пропс», без лишнего кадра с открытой панелью. */
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setOpen(false);
  }
  /* Панель ещё на экране, пока играет анимация закрытия: шапка остаётся сплошной до её конца,
     иначе белый текст шапки на миг оказался бы на светлой панели. */
  const [panelMounted, setPanelMounted] = useState(false);
  const menuShown = open || panelMounted;
  const isTransparent = isHome && !scrolled && !menuShown;

  const headerRef = useRef<HTMLElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const [fit, setFit] = useState<FitLevel | null>(null);
  const [measureTick, setMeasureTick] = useState(0);

  useEffect(() => {
    function onScroll() {
      setScrolled(window.scrollY > 8);
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  function openMenu() {
    setPanelMounted(true);
    setOpen(true);
  }

  const closeMenu = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) burgerRef.current?.focus();
  }, []);

  /* Измерение. Уровень сбрасывается в 0 и поднимается, пока раскладка не влезет; всё это
     происходит в layout-эффектах до отрисовки, так что промежуточные уровни гость не видит. */
  function fits(level: FitLevel) {
    const row = rowRef.current;
    const logo = logoRef.current;
    const right = rightRef.current;
    if (!row || !logo || !right || level === 2) return true;

    const r = row.getBoundingClientRect();
    const l = logo.getBoundingClientRect();
    const g = right.getBoundingClientRect();
    if (g.right > r.right + 0.5) return false;

    if (level === 1) return g.left - l.right >= MIN_GAP;

    const nav = navRef.current?.getBoundingClientRect();
    if (!nav) return true;
    return nav.left - l.right >= NAV_GAP && g.left - nav.right >= NAV_GAP;
  }

  useLayoutEffect(() => {
    if (fit === null) {
      // Первое измерение: рисуем раскладку «всё в шапке» и меряем её до кадра — для layout-эффекта штатный случай.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFit(0);
      return;
    }
    if (fit < 2 && !fits(fit)) {
      setFit((fit + 1) as FitLevel);
      return;
    }
    /* Пункты снова помещаются в шапку (окно расширили): меню в шапке больше нет, закрываем. */
    if (fit === 0) setOpen(false);
  }, [fit, measureTick]);

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;

    let lastWidth = row.clientWidth;
    function remeasure() {
      flushSync(() => {
        setFit(0);
        setMeasureTick((t) => t + 1);
      });
    }

    const observer = new ResizeObserver(() => {
      if (row.clientWidth === lastWidth) return;
      lastWidth = row.clientWidth;
      remeasure();
    });
    observer.observe(row);

    /* Веб-шрифты подгружаются позже первого кадра и меняют ширину подписей. */
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) remeasure();
    });

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  /* Пока меню открыто, страница под ним не прокручивается. Как в панели заявки (BookingDrawer),
     плюс компенсация ширины полосы прокрутки: без неё шапка «прыгает» на десктопных браузерах
     с классическим скроллбаром. Программная прокрутка к якорю при overflow: hidden работает. */
  useEffect(() => {
    if (!open) return;
    const { body } = document;
    const previousOverflow = body.style.overflow;
    const previousPadding = body.style.paddingRight;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = "hidden";
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
    return () => {
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, [open]);

  /* Фокус уходит в меню при открытии; Esc закрывает и возвращает фокус на кнопку.
     Tab ходит по кругу по видимому интерфейсу — шапка и панель, — не выпадая в страницу под меню. */
  useEffect(() => {
    if (!open) return;

    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        closeMenu(true);
        return;
      }
      if (e.key !== "Tab") return;

      const nodes = [headerRef.current, panelRef.current]
        .flatMap((scope) => (scope ? [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)] : []))
        .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
      if (nodes.length === 0) return;

      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (!active || !nodes.includes(active as HTMLElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, closeMenu]);

  /* Любой переход по ссылке из шапки или панели закрывает меню — и якорь на этой же странице,
     где адрес не меняется, и логотип на главной. */
  function closeOnLink(e: React.MouseEvent<HTMLElement>) {
    if ((e.target as Element).closest("a[href]")) setOpen(false);
  }

  /* Раскладка до первого измерения (fit === null) и после него. */
  const navClass = fit === null ? "hidden xl:flex" : fit === 0 ? "flex" : "hidden";
  const burgerClass = fit === null ? "flex xl:hidden" : fit === 0 ? "hidden" : "flex";
  /* Пока меню открыто, в нём та же кнопка «Проверить даты» — в шапке её прячем: плавно гасим
     (visibility переключается в конце гашения) и делаем inert, чтобы она не ловила Tab и нажатия.
     invisible, а не hidden: место остаётся, логотип и кнопка меню не сдвигаются, а измерение шапки
     видит прежнюю ширину (иначе при ресайзе с открытым меню оно решило бы, что пункты влезают,
     и закрыло меню). */
  const ctaClass = `${fit === null ? "flex max-[359px]:hidden" : fit === 2 ? "hidden" : "flex"} transition-[opacity,visibility] motion-reduce:transition-none ${open ? "invisible opacity-0" : ""}`;

  return (
    <>
      <header
        ref={headerRef}
        onClick={closeOnLink}
        /* Цвет шапки при открытии меню меняется за то же время и по той же кривой, что и панель: иначе
           белый логотип на миг оказывается на уже светлой панели. Вне меню — обычные 150 мс. */
        style={menuShown ? menuTiming(open) : undefined}
        className={`sticky top-0 z-50 h-[var(--header-height)] transition-colors motion-reduce:transition-none ${
          isTransparent ? "bg-transparent" : "bg-background/80 backdrop-blur shadow-md"
        } ${isTransparent ? "text-white" : "text-foreground"}`}
      >
        <div className="h-full px-6 md:px-12">
          <div
            ref={rowRef}
            className="relative max-w-[var(--container-width)] mx-auto h-full flex items-center justify-between gap-3"
          >
            <div ref={logoRef} className={fit === 2 ? "min-w-0" : "shrink-0"}>
              <HeaderLogoLink />
            </div>

            <nav
              ref={navRef}
              aria-label="Основная навигация"
              className={`${navClass} items-center gap-8 text-base absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2`}
            >
              {navItems.map((item) => {
                const active = isActive(item);
                return (
                  <a
                    key={item.label}
                    href={hrefFor(item)}
                    aria-current={active ? "page" : undefined}
                    className={`whitespace-nowrap transition hover:text-accent ${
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

            <div ref={rightRef} className="flex shrink-0 items-center gap-3 md:gap-8 lg:gap-12 text-sm">
              <a href={telHref(phone)} className="hidden md:inline-block opacity-80 hover:opacity-100 transition">
                {phone}
              </a>

              <div className={ctaClass} style={menuTiming(open)} inert={open}>
                <Button
                  /* Общее правило шаблона (см. bookingAnchor.ts): на странице с реальным виджетом
                     бронирования — относительный якорь к полосе дат, гостя никуда не уводим;
                     на странице без виджета — каталог /rooms, где даты действительно выбираются. */
                  href={ctaHref}
                  size="sm"
                  className="shrink-0"
                >
                  {siteConfig.booking.cta.checkDates}
                </Button>
              </div>

              <div className={burgerClass}>
                <Button
                  ref={burgerRef}
                  size="sm"
                  variant="outline"
                  aria-label="Меню"
                  aria-expanded={open}
                  aria-controls={MENU_ID}
                  onClick={() => (open ? closeMenu(true) : openMenu())}
                  /* Иконка наследует цвет шапки (белый на фото, тёмный после прокрутки), а не акцент:
                     иначе на прозрачной фазе она терялась бы на снимке. */
                  className="w-10 shrink-0 px-0 text-current border-current/40 hover:bg-current/10"
                >
                  <MenuIcon open={open} />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <HeaderMenu
        ref={panelRef}
        open={open}
        items={navItems}
        hrefFor={hrefFor}
        isActive={isActive}
        ctaHref={ctaHref}
        ctaLabel={siteConfig.booking.cta.checkDates}
        onClick={closeOnLink}
        onExitComplete={() => setPanelMounted(false)}
      />
    </>
  );
}
