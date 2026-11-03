import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { hotelToday } from "@/lib/dates";
import { hotelMapUrl, hotelMessengerLinks, telHref } from "@/lib/hotelContactLinks";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getHotelSocialLinks } from "@/lib/hotelSocialLinks";
import { getLegalDetails } from "@/lib/legalDetails";
import { legalFooterLine } from "@/lib/legal";
import { buildRequisitesView } from "@/lib/requisitesView";
import { GUESTS_DOCUMENTS_HREF, GUESTS_REQUISITES_HREF } from "@/lib/documentPaths";
import { getPublicDocuments } from "@/lib/siteDocuments";
import { isSectionPageAvailable } from "@/lib/sitePages";
import { footerGroups } from "@/lib/siteNavigation";
import { getAvailableSections } from "@/lib/siteSections";
import { PinIcon } from "@/components/landing/LocationIcons";
import { FooterMailIcon, FooterPhoneIcon } from "@/components/landing/FooterIcons";
import { Button } from "@/components/ui/Button";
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
const smallLinkClass = `text-background/60 ${hoverClass} ${focusClass}`;
const headingClass = "mb-4 text-xs uppercase tracking-[0.14em] text-background/55";
const navHeadingClass = `${headingClass} whitespace-nowrap`;

/** Подпись публичной страницы в соцсети: Telegram-канал отеля отличается от личного Telegram для связи именем */
function socialLabel(platform: string, label: string): string {
  return platform === "telegram" ? "Telegram-канал" : label;
}

/**
 * Подвал. Широкий экран (от 1280 px) — одна строка из пяти блоков: логотип и «Мы в соцсетях» (публичные страницы отеля),
 * контакты (телефон, почта, адрес со ссылкой на карту), две группы навигации с заголовками, блок связи («Позвонить в
 * отель» и личные мессенджеры «Написать нам»); ниже — служебная строка. Уже 1280 px сетка 2×2, на телефоне — один столбец
 * в порядке: логотип и соцсети → контакты → навигация → связь → юридическая часть. Контакты — из базы (getHotelContacts),
 * соцсети — общий список (getHotelSocialLinks), разделы — getAvailableSections(): чего у отеля нет или что недоступно, не
 * выводится и места не занимает.
 */
export function Footer() {
  const { footer, business } = siteConfig;
  // Реквизиты — из базы (владелец правит их в админке); нет — строки в подвале нет
  const legal = getLegalDetails();
  const contacts = getHotelContacts();
  const mapUrl = hotelMapUrl(contacts);
  // Год отеля: у гостя за линией смены даты Новый год наступает в другой момент
  const year = hotelToday().slice(0, 4);
  const groups = footerGroups(getAvailableSections(), footer.navGroupHeadings);
  // Личные мессенджеры для связи (контакты отеля) — «Написать нам»
  const messengers: SocialButton[] = hotelMessengerLinks(contacts).map((link) => ({
    id: `messenger-${link.key}`,
    label: link.label,
    href: link.href,
    ariaLabel: `${link.label} — ${business.name}`,
    Icon: socialIcons[link.label],
  }));
  // Страницы отеля в соцсетях (общий список) — «Мы в соцсетях»
  const socials: SocialButton[] = getHotelSocialLinks().map((link) => ({
    id: `social-${link.platform}`,
    label: socialLabel(link.platform, link.label),
    href: link.href,
    ariaLabel: `${link.label} — страница отеля «${business.name}» в соцсетях`,
    Icon: socialPlatformIcons[link.platform],
  }));
  // Название политики — из её редакции; не опубликована — ссылки нет. Остальные документы — на «Гостям» по ссылке «Документы и реквизиты»
  const documents = getPublicDocuments();
  const privacy = documents.find((doc) => doc.role === "privacy");
  // Ведёт к документам, а без них — к реквизитам; на странице нет ни того, ни другого — ссылки нет
  const documentsHref = !isSectionPageAvailable("guests") ? null : documents.length > 0 ? GUESTS_DOCUMENTS_HREF : buildRequisitesView(legal) ? GUESTS_REQUISITES_HREF : null;
  const legalLine = legal ? legalFooterLine(legal) : "";
  const { studio } = footer;
  const district = contacts.address.district.trim();
  const callHref = contacts.phone ? telHref(contacts.phone) : null;
  const addressContent = (
    <>
      {contacts.address.street}
      {district && <span className="block text-background/60">{district}</span>}
    </>
  );

  return (
    <footer
      id="contacts"
      // Под закреплённой нижней панелью (подборка каталога) конец футера не прячется: запас на её высоту
      className="bg-surface-dark text-background px-6 md:px-12 pt-14 md:pt-16 pb-[calc(2rem+var(--bottom-bar-height,0px))]"
    >
      <div className="max-w-[var(--container-width)] mx-auto">
        <div className="grid grid-cols-1 gap-y-10 md:grid-cols-2 md:gap-x-12 md:gap-y-12 xl:grid-cols-[repeat(5,auto)] xl:items-start xl:justify-between xl:gap-x-8">
          {/* Логотип и публичные страницы отеля */}
          <div className="min-w-0">
            <Link
              href="/"
              className={`w-fit block text-xl md:text-2xl font-bold uppercase tracking-tight leading-none ${focusClass}`}
            >
              {business.shortName}
            </Link>
            {socials.length > 0 && (
              <div className="mt-6">
                <p className={headingClass}>{footer.socialsHeading}</p>
                <SocialLinks tone="onDark" links={socials} labels />
              </div>
            )}
          </div>

          {/* Контакты: значок у каждой строки, адрес ведёт на карту (прежняя отдельная иконка карты) */}
          <ul className="min-w-0 space-y-3 text-base xl:pt-0.5">
            <li>
              <a href={telHref(contacts.phone)} className={`${linkClass} inline-flex items-center gap-3`}>
                <FooterPhoneIcon className="h-5 w-5 shrink-0 text-background/60" />
                {contacts.phone}
              </a>
            </li>
            <li>
              <a href={`mailto:${contacts.email}`} className={`${linkClass} inline-flex items-center gap-3 break-all`}>
                <FooterMailIcon className="h-5 w-5 shrink-0 text-background/60" />
                {contacts.email}
              </a>
            </li>
            <li className="flex items-start gap-3 text-background/80">
              <PinIcon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-background/60" />
              {mapUrl ? (
                <a
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${linkClass} min-w-0 break-words`}
                >
                  {addressContent}
                  <span className="sr-only"> — на карте (откроется в новой вкладке)</span>
                </a>
              ) : (
                <span className="min-w-0 break-words">{addressContent}</span>
              )}
            </li>
          </ul>

          {/* Две группы навигации: до 1280 px — одна ячейка сетки с двумя колонками, с 1280 — каждая группа своя колонка */}
          {groups.length > 0 && (
            <div className="grid min-w-0 grid-cols-1 gap-y-8 min-[360px]:grid-cols-[auto_auto] min-[360px]:justify-start min-[360px]:gap-x-10 xl:contents">
              {groups.map((group, index) => (
                <nav key={group.heading || index} aria-labelledby={`footer-nav-${index}`} className="min-w-0">
                  <p id={`footer-nav-${index}`} className={navHeadingClass}>
                    {group.heading}
                  </p>
                  <ul className="space-y-2.5 text-base">
                    {group.sections.map((section) => (
                      <li key={section.key}>
                        <Link href={section.path} className={`${linkClass} inline-block`}>
                          {section.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </nav>
              ))}
            </div>
          )}

          {/* Связь: звонок на основной номер (номер под кнопкой не повторяется) и личные мессенджеры */}
          {(callHref || messengers.length > 0) && (
            <div className="min-w-0 md:max-w-[19rem]">
              {callHref && (
                <>
                  <p className="mb-4 font-heading text-2xl leading-tight">{footer.helpHeading}</p>
                  {/* От 1024 px на кнопке сам номер, на телефоне и планшете — подпись */}
                  <Button href={callHref} className="w-full gap-3" aria-label={`${footer.callLabel}: ${contacts.phone}`}>
                    <FooterPhoneIcon className="h-5 w-5 shrink-0" />
                    <span className="lg:hidden">{footer.callLabel}</span>
                    <span className="hidden whitespace-nowrap lg:inline">{contacts.phone}</span>
                  </Button>
                </>
              )}
              {messengers.length > 0 && (
                <div className={callHref ? "mt-6" : ""}>
                  <p className={headingClass}>{footer.messagesHeading}</p>
                  <SocialLinks tone="onDark" links={messengers} labels direction="row" />
                </div>
              )}
            </div>
          )}
        </div>

        <div className="h-px bg-background/15 mt-12 md:mt-14" aria-hidden />

        {/*
          Служебная строка: все элементы одного размера (text-sm), юридические — приглушённее. На телефоне — столбец. С md группы не рвутся: копирайт с
          реквизитами и правая часть (ссылки и строка студии) — два блока. Правая часть растёт (`grow`, не `flex-1`: ей нужна своя ширина, чтобы перенос
          решался целиком): всё помещается — одна строка, иначе вторая строка «ссылки ... студия», студия у правого края.
        */}
        <div className="mt-6 flex flex-col gap-3 text-sm md:flex-row md:flex-wrap md:items-baseline md:gap-x-8 md:gap-y-2">
          {/* С md один текст: длинные реквизиты переносятся по словам внутри него, неразрывные пробелы не дают точке повиснуть на краю строки */}
          <div className="flex min-w-0 flex-col gap-3 md:block">
            <p className="text-background/70 md:inline">
              © {year} {business.name}
            </p>
            {/* Сведения об исполнителе — на каждой странице; полный состав — в разделе реквизитов */}
            {legalLine && (
              <>
                <span aria-hidden className="hidden text-background/40 md:inline">
                  {"\u00A0·\u00A0"}
                </span>
                <p className="text-background/60 [overflow-wrap:anywhere] md:inline">{legalLine}</p>
              </>
            )}
          </div>
          <div className="flex flex-col gap-3 md:grow md:flex-row md:flex-wrap md:items-baseline md:justify-between md:gap-x-6 md:gap-y-2">
            {(privacy || documentsHref) && (
              <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:gap-x-2 md:gap-y-1">
                {privacy && (
                  <Link href={privacy.href} className={`${smallLinkClass} w-fit`}>
                    {privacy.title}
                  </Link>
                )}
                {privacy && documentsHref && (
                  <span aria-hidden className="hidden text-background/40 md:inline">
                    ·
                  </span>
                )}
                {documentsHref && (
                  <Link href={documentsHref} className={`${smallLinkClass} w-fit`}>
                    {footer.documentsLabel}
                  </Link>
                )}
              </div>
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
