import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { hotelToday } from "@/lib/dates";
import { hotelMapUrl, hotelSocialLinks, telHref } from "@/lib/hotelContactLinks";
import { getHotelContacts } from "@/lib/hotelContacts";
import { footerDocumentLinks, legalFooterLine } from "@/lib/legal";
import { REVIEWS_ANCHOR, hasReviews } from "@/lib/reviews";
import { NewsletterForm } from "@/components/landing/NewsletterForm";
import { SocialLinks } from "@/components/landing/SocialLinks";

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

/**
 * Колонки широкой сетки. Их число зависит от двух необязательных колонок — «Документов» и
 * подписки, — поэтому четыре сочетания записаны целиком: Tailwind собирает классы по
 * буквальным строкам, склеенные на лету он не увидит.
 */
function gridColumnsClass(hasDocuments: boolean, hasNewsletter: boolean): string {
  if (hasDocuments) {
    return hasNewsletter
      ? "lg:grid-cols-[1.3fr_0.9fr_1.3fr_1.1fr_0.9fr_1.3fr]"
      : "lg:grid-cols-[1.4fr_0.9fr_1.5fr_1.2fr_0.9fr]";
  }
  return hasNewsletter
    ? "lg:grid-cols-[1.5fr_1fr_1.2fr_1fr_1.5fr]"
    : "lg:grid-cols-[1.6fr_1fr_1.3fr_1fr]";
}

export function Footer() {
  const { footer, business, legal, demoStubs } = siteConfig;
  const contacts = getHotelContacts();
  const mapUrl = hotelMapUrl(contacts);
  // Год отеля: у гостя за линией смены даты Новый год наступает в другой момент
  const year = hotelToday().slice(0, 4);
  // Ссылка без собственного href и без доступной заглушки не выводится вовсе:
  // мёртвый пункт в подвале хуже отсутствующего. Ни одной ссылки — нет и группы.
  const documentLinks = footerDocumentLinks();
  const { studio } = footer;
  // Последнее слово начала фразы («от», «в») уходит в один неразрывный кусок со знаком и названием.
  const lead = demoStubs.enabled ? studio.demoLead : studio.clientLead;
  const leadCut = lead.lastIndexOf(" ") + 1;
  const leadHead = lead.slice(0, leadCut);
  const leadTail = lead.slice(leadCut);
  // По той же причине: отзывов нет — секции нет, и якорь на неё ведёт в пустоту.
  const navLinks = footer.navLinks.filter((link) => link.href !== REVIEWS_ANCHOR || hasReviews());

  return (
    <footer
      id="contacts"
      // Под закреплённой нижней панелью (подборка каталога) конец футера не прячется: запас на её высоту
      className="bg-surface-dark text-background px-6 md:px-12 pt-14 md:pt-16 pb-[calc(2rem+var(--bottom-bar-height,0px))]"
    >
      <div className="max-w-[var(--container-width)] mx-auto">
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-10 ${gridColumnsClass(
            documentLinks.length > 0,
            footer.newsletterEnabled,
          )}`}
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

          {documentLinks.length > 0 && (
            <nav aria-label={footer.documents.heading}>
              <p className={columnHeadingClass}>{footer.documents.heading}</p>
              <ul className="space-y-2.5 text-sm">
                {documentLinks.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className={linkClass}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <div>
            <p className={columnHeadingClass}>{footer.contactsHeading}</p>
            <ul className="space-y-2.5 text-sm">
              <li>
                <a href={telHref(contacts.phone)} className={linkClass}>
                  {contacts.phone}
                </a>
              </li>
              <li>
                <a href={`mailto:${contacts.email}`} className={linkClass}>
                  {contacts.email}
                </a>
              </li>
              <li>
                {/* Ссылки на карту нет, только если у отеля нет ни точки, ни карточки на Яндекс Картах */}
                {mapUrl ? (
                  <a
                    href={mapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Адрес — ${business.name} на Яндекс Картах (откроется в новой вкладке)`}
                    className={`${linkClass} block`}
                  >
                    {contacts.address.street}
                    <br />
                    {contacts.address.district}
                  </a>
                ) : (
                  <p className="text-background/80">
                    {contacts.address.street}
                    <br />
                    {contacts.address.district}
                  </p>
                )}
              </li>
            </ul>
          </div>

          <div>
            <p className={columnHeadingClass}>{footer.socialsHeading}</p>
            <SocialLinks tone="onDark" links={hotelSocialLinks(contacts)} />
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

        <div className="mt-6 space-y-2 text-xs text-background/55">
          <p>
            © {year} {business.name}. Все права защищены.
          </p>
          {/* Сведения об исполнителе принято держать на виду на каждой странице; ссылка на их
              полный состав стоит в группе «Документы». Нет раздела legal в конфиге — нет и строки. */}
          {legal && <p>{legalFooterLine(legal)}</p>}
        </div>

        {studio.enabled && (
          <>
            <div className="h-px bg-background/15 mt-6" aria-hidden />
            <p className="mt-5 text-sm">
              {/* Ссылка на студию с сайтов клиентов — «сделано студией», а не рекомендация
                  клиента: nofollow, чтобы одинаковая ссылка с десятков сайтов не читалась
                  поисковиками как накрутка. Referer не скрываем (нет noreferrer): по нему
                  студия видит, с какого сайта пришёл посетитель. Новая вкладка — гость не
                  теряет сайт отеля; предупреждение о ней только для скринридера, а не в
                  aria-label, который заместил бы видимое название.

                  Вся фраза — одна ссылка, а не «текст + ссылка на название»: тогда призыв
                  «хотите такой же?» можно унести на вторую строку целиком, не плодя
                  соседних ссылок на один адрес. Строка переносится только между двумя
                  кусками: начало фразы (внутри него слова переносятся, но «знак + название»
                  не разрываются и держатся за последнее слово начала) и призыв со стрелкой.
                  Тире перед призывом рисует CSS (.studio-line) и прячет, если призыв ушёл
                  на новую строку. */}
              <a
                href={studio.href}
                target="_blank"
                rel="nofollow noopener"
                className={`group inline-block max-w-full text-background/70 ${hoverClass} ${focusClass}`}
              >
                <span className="studio-line">
                  <span className="studio-line__row">
                    <span className="studio-line__part">
                      {leadHead}
                      <span className="whitespace-nowrap">
                        {leadTail} <span className="studio-mark" aria-hidden />{" "}
                        <span className="text-background/90 group-hover:text-background">
                          {studio.name}
                        </span>
                      </span>
                      <span className="sr-only"> (откроется в новой вкладке)</span>
                    </span>
                    {demoStubs.enabled && (
                      <span className="studio-line__part studio-line__cta whitespace-nowrap text-background/90 group-hover:text-background">
                        {studio.demoCta}
                        <span aria-hidden> →</span>
                      </span>
                    )}
                  </span>
                </span>
              </a>
            </p>
          </>
        )}
      </div>
    </footer>
  );
}
