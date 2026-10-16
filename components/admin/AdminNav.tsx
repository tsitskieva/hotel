"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { siteConfig } from "@/config/site.config";
import { useAdminLive } from "@/components/admin/live/AdminLiveProvider";

type IconName = "dashboard" | "requests" | "chessboard" | "rooms" | "services" | "guests" | "contacts" | "list" | "page" | "form" | "home" | "leisure" | "restaurant";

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

/** Адрес экрана «На главной» — сам и вложенные; услуга с id «home…» (/admin/services/homework) — это «Все услуги» */
const inHomeScreen = (pathname: string) => pathname === `${SERVICES_BASE}/home` || pathname.startsWith(`${SERVICES_BASE}/home/`);

const restaurantEnabled = siteConfig.sections.some((section) => section.key === "restaurant" && section.enabled);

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
        match: (pathname) =>
          pathname.startsWith(SERVICES_BASE) &&
          !pathname.startsWith(`${SERVICES_BASE}/site-page`) &&
          !pathname.startsWith(`${SERVICES_BASE}/booking-form`) &&
          !inHomeScreen(pathname),
      },
      { label: "Страница «Услуги»", href: `${SERVICES_BASE}/site-page`, icon: "page", match: (pathname) => pathname.startsWith(`${SERVICES_BASE}/site-page`) },
      // Блок «Сервис и забота» на главной сайта
      { label: "На главной", href: `${SERVICES_BASE}/home`, icon: "home", match: inHomeScreen },
      { label: "Форма заявки", href: `${SERVICES_BASE}/booking-form`, icon: "form", match: (pathname) => pathname.startsWith(`${SERVICES_BASE}/booking-form`) },
    ],
  },
  // Какие места показывать на главной в блоке «Городские места рядом» (сами места ведёт студия)
  { label: "Чем заняться", href: "/admin/leisure", icon: "leisure" },
  // PDF-меню и часы работы ресторана и завтрака; тексты и фото страницы ведёт студия. Пункта нет, если студия выключила раздел
  ...(restaurantEnabled ? [{ label: "Ресторан", href: "/admin/restaurant", icon: "restaurant" as const }] : []),
  { label: "Гости", href: "/admin/guests", icon: "guests" },
  // Телефон, почта, мессенджеры и адрес отеля — для всего сайта
  { label: "Контакты и расположение", href: "/admin/contacts", icon: "contacts" },
  // Реквизиты организации (подвал, /legal/details, страница «Гостям») и PDF-документы страницы «Гостям»
  { label: "Реквизиты и документы", href: "/admin/legal", icon: "page" },
];

const ICON_PATHS: Record<IconName, string[]> = {
  dashboard: ["M3.5 3.5h5v5h-5z", "M11.5 3.5h5v5h-5z", "M3.5 11.5h5v5h-5z", "M11.5 11.5h5v5h-5z"],
  requests: ["M6 3.5h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z", "M8 7.5h4", "M8 10.5h4", "M8 13.5h2"],
  chessboard: ["M3.5 4.5a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z", "M3.5 8.2h13", "M3.5 11.8h13", "M8.5 3.5v13"],
  rooms: ["M3.5 15.5V5.5", "M3.5 12.5h13v3", "M16.5 12.5v-2a2 2 0 0 0-2-2h-5v4", "M6.4 9.2a1.1 1.1 0 1 0 0-.01"],
  services: ["M3.5 15h13", "M5 15a5 5 0 0 1 10 0", "M10 6.5V10", "M8.5 6.5h3"],
  guests: ["M10 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M4 16.5c0-3 2.7-5 6-5s6 2 6 5"],
  contacts: ["M10 16.5s-5-4.4-5-8.5a5 5 0 0 1 10 0c0 4.1-5 8.5-5 8.5z", "M10 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"],
  list: ["M7.5 5.5h9", "M7.5 10h9", "M7.5 14.5h9", "M4 5.5h.01", "M4 10h.01", "M4 14.5h.01"],
  page: ["M4 4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z", "M4 8h12", "M7 11h6", "M7 13.5h4"],
  form: ["M6 3.5h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z", "M7.5 8.2l1.3 1.3 2.4-2.6", "M7.5 13h5"],
  home: ["M3.5 9.5L10 4l6.5 5.5", "M5 8.5V16h10V8.5", "M8.5 16v-4h3v4"],
  leisure: ["M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M12.8 7.2l-1.6 4-4 1.6 1.6-4z"],
  restaurant: ["M5 3.5v5a2 2 0 0 0 2 2v6", "M9 3.5v5a2 2 0 0 1-2 2", "M7 3.5v5", "M14.5 16.5v-13c-1.7 1.2-2.5 3.2-2.5 6v2.5h2.5"],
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

/**
 * Раздел с подпунктами. Название — ссылка (прежний переход), рядом отдельная стрелка. Два режима, одна разметка:
 * - с `md` (боковая панель) — прежнее поведение: подпункты вложенным списком, вне раздела свёрнуты, на адресах раздела
 *   раскрываются сами, дальше владелец сворачивает и разворачивает вручную, новый заход в раздел раскрывает снова;
 * - до `md` (горизонтальная полоса) — подпункты в поток полосы не вставляются: стрелка открывает компактное меню поверх
 *   страницы (`fixed`, по месту кнопки, в пределах окна — полоса с `overflow-x-auto` его не обрезает). Само оно не
 *   раскрывается, адрес раздела его не открывает; закрывают выбор пункта, нажатие вне меню, прокрутка и поворот экрана,
 *   Escape (фокус возвращается на стрелку) и уход фокуса. Текущий подпункт отмечен внутри открытого меню.
 * Стрелок две (по одной на режим, лишняя скрыта классом и из дерева доступности): у каждой свои `aria-expanded` и
 * `aria-controls`, разметка на сервере верна для обоих режимов без определения ширины экрана.
 */
function NavGroup({
  item,
  subitems,
  pathname,
  active,
  activeClass,
  activeRef,
}: {
  item: NavItem;
  subitems: SubItem[];
  pathname: string;
  active: boolean;
  activeClass: string;
  activeRef: RefObject<HTMLLIElement | null>;
}) {
  const inSection = pathname.startsWith(item.href);
  // Боковая панель: вне раздела свёрнуто, на его адресах раскрывается само
  const [desktopOpen, setDesktopOpen] = useState(inSection);
  // Полоса: только по нажатию на стрелку
  const [menuOpen, setMenuOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (inSection) setDesktopOpen(true);
    setMenuOpen(false);
  }
  const desktopId = useId();
  const menuId = useId();
  const root = useRef<HTMLLIElement | null>(null);
  const desktopToggle = useRef<HTMLButtonElement>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLUListElement>(null);

  function closeMenu(refocus: boolean) {
    setMenuOpen(false);
    if (refocus) requestAnimationFrame(() => menuToggle.current?.focus());
  }

  function toggleMenu() {
    if (menuOpen) return closeMenu(false);
    const rect = menuToggle.current?.getBoundingClientRect();
    if (!rect) return;
    // Меню не шире окна и целиком в нём: правый край — у стрелки, но не левее и не правее полей в 8 px
    const width = Math.min(256, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    setPlace({ top: rect.bottom + 4, left, width });
    setMenuOpen(true);
  }

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    // Прокрутка полосы или страницы и поворот экрана сдвигают кнопку, а меню зафиксировано в окне — закрываем. Прокрутка
    // самого меню (длинный список на низком экране) его не закрывает
    const away = (event: Event) => {
      if (event.type === "scroll" && panel.current?.contains(event.target as Node)) return;
      setMenuOpen(false);
    };
    // Фокус пришёл в другое место (Tab за последний пункт) — меню закрывается. Слушаем приход фокуса, а не уход: на iOS и в
    // Safari нажатие на ссылку или кнопку фокус не получает, «уход» без нового места закрыл бы меню до самого нажатия
    const focusElsewhere = (event: FocusEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", focusElsewhere);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", focusElsewhere);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [menuOpen]);

  const arrow = (open: boolean) => (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className={`w-4 h-4 transition ${open ? "rotate-180" : ""}`}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5.5 8l4.5 4.5L14.5 8" />
    </svg>
  );
  const toggleClass = "mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-black/5";

  return (
    <li
      ref={(element) => {
        root.current = element;
        if (active) activeRef.current = element;
      }}
      className="shrink-0 md:shrink"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (menuOpen) {
          event.preventDefault();
          closeMenu(true);
        } else if (desktopOpen && desktopToggle.current && desktopToggle.current.offsetParent !== null) {
          // Боковая панель: Esc в подменю сворачивает его и возвращает фокус на стрелку
          setDesktopOpen(false);
          desktopToggle.current.focus();
        }
      }}
    >
      <div className={`flex items-center rounded-xl ${activeClass}`}>
        <Link href={item.href} aria-current={active ? "true" : undefined} className={`${itemBase} flex-1 min-w-0`}>
          <NavIcon name={item.icon} />
          {item.label}
        </Link>
        <button
          ref={desktopToggle}
          type="button"
          onClick={() => setDesktopOpen((open) => !open)}
          aria-expanded={desktopOpen}
          aria-controls={desktopId}
          aria-label={`${desktopOpen ? "Свернуть" : "Развернуть"} подменю «${item.label}»`}
          className={`${toggleClass} max-md:hidden`}
        >
          {arrow(desktopOpen)}
        </button>
        <button
          ref={menuToggle}
          type="button"
          onClick={toggleMenu}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          aria-label={`${menuOpen ? "Закрыть" : "Открыть"} меню раздела «${item.label}»`}
          className={`${toggleClass} md:hidden`}
        >
          {arrow(menuOpen)}
        </button>
      </div>
      {/* Боковая панель: вложенный список (до md скрыт всегда — в полосу подпункты не вставляются) */}
      <ul id={desktopId} hidden={!desktopOpen} className="mt-1 ml-4 flex flex-col gap-0.5 border-l border-black/10 pl-2 max-md:hidden">
        {subitems.map((child) => {
          const childActive = inSection && child.match(pathname);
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
      {/* Полоса: компактное меню поверх страницы; в разметке на сервере его нет — открывается только по нажатию */}
      {menuOpen && place && (
        <ul
          id={menuId}
          ref={panel}
          aria-label={`Разделы «${item.label}»`}
          style={{ top: place.top, left: place.left, width: place.width, maxHeight: `calc(100vh - ${place.top + 8}px)` }}
          className="fixed z-50 flex flex-col gap-0.5 overflow-y-auto rounded-xl border border-black/10 bg-card p-1 shadow-lg md:hidden"
        >
          {subitems.map((child) => {
            const childActive = inSection && child.match(pathname);
            return (
              <li key={child.href}>
                <Link
                  href={child.href}
                  aria-current={childActive ? "page" : undefined}
                  onClick={() => closeMenu(true)}
                  className={`${itemBase} py-2 ${childActive ? "bg-accent-soft text-accent font-medium" : "hover:bg-accent-soft/60"}`}
                >
                  <NavIcon name={child.icon} />
                  {child.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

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
            return <NavGroup key={item.href} item={item} subitems={item.children} pathname={pathname} active={active} activeClass={activeClass} activeRef={activeItem} />;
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
