import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { hotelToday } from "@/lib/dates";
import { resolveLinkHref } from "@/lib/links";
import { LEGAL_DETAILS_PATH, legalFooterLine } from "@/lib/legal";
import { REVIEWS_ANCHOR, hasReviews } from "@/lib/reviews";
import { NewsletterForm } from "@/components/landing/NewsletterForm";
import { socialIcons } from "@/components/landing/SocialIcons";

const columnHeadingClass = "uppercase tracking-wide text-xs text-background/55 mb-4";

/**
 * Ховер в подвале — осветление и подчёркивание, а не акцентный цвет: `--accent` на тёмном
 * фоне даёт 3,71:1 и делает ссылку под курсором **хуже** читаемой, чем в покое (9,65:1).
 * Правило одно на все ссылки подвала, иначе в одной полосе они ведут себя по-разному.
 */
const hoverClass = "hover:text-background hover:underline underline-offset-4 transition-colors";
const focusClass =
  "rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const linkClass = `text-background/80 ${hoverClass} ${focusClass}`;
/** Нижняя полоса: текст мельче и приглушённее, ховер тот же. */
const mutedLinkClass = `${hoverClass} ${focusClass}`;

export function Footer() {
  const { footer, business, contact, location, legal } = siteConfig;
  // Год отеля: у гостя за линией смены даты Новый год наступает в другой момент
  const year = hotelToday().slice(0, 4);
  const telHref = `tel:${contact.phone.replace(/[^+\d]/g, "")}`;
  // Ссылка без собственного href и без доступной заглушки не выводится вовсе:
  // мёртвый пункт в подвале хуже отсутствующего.
  const legalLinks = footer.legalLinks
    .map((link) => ({ ...link, resolved: resolveLinkHref(link.href, link.stub) }))
    .filter((link) => link.resolved !== null);
  // По той же причине: отзывов нет — секции нет, и якорь на неё ведёт в пустоту.
  const navLinks = footer.navLinks.filter((link) => link.href !== REVIEWS_ANCHOR || hasReviews());

  return (
    <footer id="contacts" className="bg-surface-dark text-background px-6 md:px-12 pt-14 md:pt-16 pb-8">
      <div className="max-w-[var(--container-width)] mx-auto">
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-10 ${
            footer.newsletterEnabled
              ? "lg:grid-cols-[1.5fr_1fr_1.2fr_1fr_1.5fr]"
              : "lg:grid-cols-[1.6fr_1fr_1.3fr_1fr]"
          }`}
        >
          <div>
            <Link href="/" className="inline-flex flex-col leading-none">
              <span className="text-xl md:text-2xl font-bold uppercase tracking-tight">
                {business.shortName}
              </span>
              <span className="text-[11px] font-normal tracking-wide text-background/60 mt-1">
                {business.type}
              </span>
            </Link>
            <p className="mt-5 text-sm text-background/70 max-w-[240px]">{footer.description}</p>
          </div>

          <nav aria-label="Навигация в подвале">
            <p className={columnHeadingClass}>{footer.navHeading}</p>
            <ul className="space-y-2.5 text-sm">
              {navLinks.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className={linkClass}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div>
            <p className={columnHeadingClass}>{footer.contactsHeading}</p>
            <ul className="space-y-2.5 text-sm">
              <li>
                <a href={telHref} className={linkClass}>
                  {contact.phone}
                </a>
              </li>
              <li>
                <a href={`mailto:${contact.email}`} className={linkClass}>
                  {contact.email}
                </a>
              </li>
              <li>
                <a
                  href={location.mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Адрес — ${business.name} на Яндекс Картах (откроется в новой вкладке)`}
                  className={`${linkClass} block`}
                >
                  {location.address.street}
                  <br />
                  {location.address.district}
                </a>
              </li>
            </ul>
          </div>

          <div>
            <p className={columnHeadingClass}>{footer.socialsHeading}</p>
            <ul className="flex items-center gap-3">
              {footer.socials.map((social) => {
                const Icon = socialIcons[social.label];
                return (
                  <li key={social.label}>
                    <a
                      href={social.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${social.label} — ${business.name} (откроется в новой вкладке)`}
                      className="w-10 h-10 rounded-full border border-background/20 text-background/80
                        flex items-center justify-center transition-colors
                        hover:border-background/60 hover:text-background
                        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {Icon ? (
                        <Icon className="w-[18px] h-[18px]" />
                      ) : (
                        <span className="text-xs">{social.label.slice(0, 2)}</span>
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>

          {footer.newsletterEnabled && (
            <div>
              <p className={columnHeadingClass}>{footer.newsletter.heading}</p>
              <p className="text-sm text-background/70 max-w-[260px]">
                {footer.newsletter.description}
              </p>
              <NewsletterForm />
            </div>
          )}
        </div>

        <div className="h-px bg-background/15 mt-12 md:mt-14" aria-hidden />

        <div className="mt-6 flex flex-col gap-4 text-xs text-background/55 md:flex-row md:items-center md:justify-between">
          {/* Реквизиты стоят под копирайтом, а не в списке документов справа: это сведения
              об исполнителе, которые принято держать на виду на каждой странице, а ссылка
              рядом ведёт на их полный состав. Нет раздела legal в конфиге — нет и строки. */}
          <div className="space-y-2">
            <p>
              © {year} {business.name}. Все права защищены.
            </p>
            {legal && (
              /* На узком экране ссылка встаёт отдельной строкой без разделителя: иначе строка
                 реквизитов переносится, и точка повисает в начале строки перед ссылкой. */
              <p className="flex flex-col gap-1 md:flex-row md:flex-wrap md:items-center md:gap-x-2">
                <span>{legalFooterLine(legal)}</span>
                <span aria-hidden className="hidden md:inline">·</span>
                <Link href={LEGAL_DETAILS_PATH} className={mutedLinkClass}>
                  Реквизиты
                </Link>
              </p>
            )}
          </div>
          {legalLinks.length > 0 && (
            <ul className="flex flex-col gap-2 md:flex-row md:items-center md:gap-6">
              {legalLinks.map((link) => (
                <li key={link.label}>
                  <Link href={link.resolved!} className={mutedLinkClass}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </footer>
  );
}
