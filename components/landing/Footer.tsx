import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { hotelToday } from "@/lib/dates";
import { hotelMapUrl, hotelMessengerLinks, telHref } from "@/lib/hotelContactLinks";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getHotelSocialLinks } from "@/lib/hotelSocialLinks";
import { getLegalDetails } from "@/lib/legalDetails";
import { LEGAL_DETAILS_PATH, legalFooterLine } from "@/lib/legal";
import { resolveLinkHref } from "@/lib/links";
import { footerColumns } from "@/lib/siteNavigation";
import { getAvailableSections } from "@/lib/siteSections";
import { PinIcon } from "@/components/landing/LocationIcons";
import { socialIcons, socialPlatformIcons } from "@/components/landing/SocialIcons";
import { SocialLinks, type SocialButton } from "@/components/landing/SocialLinks";

/**
 * Ховер в подвале — осветление и подчёркивание, а не акцентный цвет: `--accent` на тёмном
 * фоне даёт 3,71:1 и делает ссылку под курсором **хуже** читаемой, чем в покое (9,65:1).
 * Правило одно на все ссылки подвала, иначе в одной полосе они ведут себя по-разному.
 */
const hoverClass = "hover:text-background hover:underline underline-offset-4 transition-colors";
const focusClass =
  "rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const linkClass = `text-background/80 ${hoverClass} ${focusClass}`;
const smallLinkClass = `text-background/55 ${hoverClass} ${focusClass}`;

/**
 * Подвал: слева контакты отеля (телефон, почта, адрес и круглые кнопки мессенджеров, соцсетей и
 * карты — одним блоком), справа навигация по доступным разделам в две колонки, внизу служебная
 * строка. Контакты — из базы (getHotelContacts), разделы — getAvailableSections(): чего у отеля нет
 * или что недоступно, не выводится и места не занимает.
 */
export function Footer() {
  const { footer, business } = siteConfig;
  // Реквизиты — из базы (владелец правит их в админке); нет — строки в подвале нет
  const legal = getLegalDetails();
  const contacts = getHotelContacts();
  const mapUrl = hotelMapUrl(contacts);
  // Год отеля: у гостя за линией смены даты Новый год наступает в другой момент
  const year = hotelToday().slice(0, 4);
  const columns = footerColumns(getAvailableSections());
  // Кнопки: мессенджеры для связи (контакты отеля), страницы отеля в соцсетях (общий список) и карта — в этом порядке
  const actions: SocialButton[] = [
    ...hotelMessengerLinks(contacts).map((link) => ({
      id: `messenger-${link.key}`,
      label: link.label,
      href: link.href,
      ariaLabel: `${link.label} — ${business.name}`,
      Icon: socialIcons[link.label],
    })),
    ...getHotelSocialLinks().map((link) => ({
      id: `social-${link.platform}`,
      label: link.label,
      href: link.href,
      ariaLabel: `${link.label} — страница отеля «${business.name}» в соцсетях`,
      Icon: socialPlatformIcons[link.platform],
    })),
    ...(mapUrl ? [{ id: "map", label: "Яндекс Карты", href: mapUrl, ariaLabel: `Яндекс Карты — ${business.name}`, Icon: PinIcon }] : []),
  ];
  const privacyHref = resolveLinkHref(footer.privacyLink.href, footer.privacyLink.stub);
  const { studio } = footer;
  const district = contacts.address.district.trim();

  return (
    <footer
      id="contacts"
      // Под закреплённой нижней панелью (подборка каталога) конец футера не прячется: запас на её высоту
      className="bg-surface-dark text-background px-6 md:px-12 pt-14 md:pt-16 pb-[calc(2rem+var(--bottom-bar-height,0px))]"
    >
      <div className="max-w-[var(--container-width)] mx-auto">
        <div className="grid grid-cols-1 gap-y-12 md:grid-cols-2 md:gap-x-12">
          {/* Телефон: лого, телефон, почта, адрес, кнопки. Широкий экран: лого и кнопки — колонкой
              слева, контакты рядом, — чтобы левая зона не сжималась в узкую полоску у края */}
          <div className="min-w-0 grid grid-cols-1 gap-y-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-14">
            <Link
              href="/"
              className={`w-fit text-xl md:text-2xl font-bold uppercase tracking-tight leading-none lg:col-start-1 lg:row-start-1 ${focusClass}`}
            >
              {business.shortName}
            </Link>

            <ul className="space-y-2.5 text-sm lg:col-start-2 lg:row-start-1 lg:row-span-2">
              <li>
                <a href={telHref(contacts.phone)} className={`${linkClass} text-base`}>
                  {contacts.phone}
                </a>
              </li>
              <li>
                <a href={`mailto:${contacts.email}`} className={`${linkClass} break-all`}>
                  {contacts.email}
                </a>
              </li>
              <li className="text-background/80 break-words">
                {contacts.address.street}
                {district && <span className="block text-background/60">{district}</span>}
              </li>
            </ul>

            {actions.length > 0 && (
              // Ширина — не больше четырёх кнопок в ряд: при многих соцсетях колонка не раздвигается, а переносится
              <div className="lg:col-start-1 lg:row-start-2 lg:max-w-[12.5rem]">
                <SocialLinks tone="onDark" links={actions} />
              </div>
            )}
          </div>

          {columns.length > 0 && (
            <nav aria-labelledby="footer-nav-heading" className="min-w-0 md:max-w-md lg:pl-12">
              <p id="footer-nav-heading" className="uppercase tracking-wide text-xs text-background/55 mb-4">
                {footer.navHeading}
              </p>
              <div className="grid grid-cols-2 gap-x-8">
                {columns.map((column) => (
                  <ul key={column[0].key} className="space-y-2.5 text-sm">
                    {column.map((section) => (
                      <li key={section.key}>
                        <Link href={section.path} className={linkClass}>
                          {section.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ))}
              </div>
            </nav>
          )}
        </div>

        <div className="h-px bg-background/15 mt-12 md:mt-14" aria-hidden />

        <div className="mt-6 flex flex-col gap-2 text-xs text-background/55 md:flex-row md:flex-wrap md:items-baseline md:justify-between md:gap-x-8">
          <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:gap-x-6">
            <p>
              © {year} {business.name}. Все права защищены.
            </p>
            {/* Сведения об исполнителе — на каждой странице; полный состав — по ссылке на реквизиты */}
            {legal && (
              <Link href={LEGAL_DETAILS_PATH} className={`${smallLinkClass} w-fit`}>
                {legalFooterLine(legal)}
                <span className="sr-only"> — реквизиты</span>
              </Link>
            )}
          </div>
          <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:gap-x-6">
            {privacyHref && (
              <Link href={privacyHref} className={`${smallLinkClass} w-fit`}>
                {footer.privacyLink.label}
              </Link>
            )}
            {studio.enabled && (
              /* Ссылка на студию с сайтов клиентов — «сделано студией», а не рекомендация клиента:
                 nofollow, чтобы одинаковая ссылка с десятков сайтов не читалась поисковиками как
                 накрутка. Referer не скрываем (нет noreferrer): по нему студия видит, с какого сайта
                 пришёл посетитель. Новая вкладка — гость не теряет сайт отеля. Эмодзи — только для
                 глаз: скринридер читает «Сделано с любовью в NorthScript». */
              <a
                href={studio.href}
                target="_blank"
                rel="nofollow noopener"
                // Чуть крупнее и светлее соседних служебных ссылок: читается с первого взгляда,
                // но остаётся подписью, а не призывом
                className={`text-sm text-background/70 ${hoverClass} ${focusClass} w-fit whitespace-nowrap`}
              >
                <span aria-hidden>{studio.lead} </span>
                <span className="sr-only">{studio.leadSpoken} </span>
                <span className="font-medium text-background/90">{studio.name}</span>
                <span aria-hidden> →</span>
                <span className="sr-only"> (откроется в новой вкладке)</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
