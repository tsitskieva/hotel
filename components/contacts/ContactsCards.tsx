import { PinIcon } from "@/components/landing/LocationIcons";
import { socialIcons, socialPlatformIcons } from "@/components/landing/SocialIcons";
import { AddressActions } from "@/components/contacts/AddressMapLink";
import { CopyButton } from "@/components/contacts/CopyButton";
import { QrButton } from "@/components/contacts/MessengerQr";
import { MailIcon, PhoneIcon } from "@/components/layout/ContactIcons";
import { CONTACT_LABELS, COPY_MESSAGES } from "@/lib/contactsLabels";
import type { ContactsConnectView, ContactsPlaceView } from "@/lib/contactsPage";

/**
 * Две основные карточки /contacts: «Адрес и соцсети» и «Связаться с отелем».
 *
 * Порядок на desktop (от lg) — адрес слева, связь справа; на телефоне и планшете — сначала связь, потом адрес. Порядок
 * чтения и Tab должен совпадать с тем, что видно, а перестановка через CSS (`order`) этого не даёт, поэтому раскладок две,
 * каждая со своим порядком в разметке, и показывается одна: вторая — `display: none` и из дерева доступности, и из Tab
 * выпадает. Содержимое одно и то же (общие функции ниже); различаются порядок карточек и кнопки QR, которых в мобильной
 * раскладке нет совсем. Одну раскладку с другим порядком без перестановки фокуса сделать нельзя, поэтому дубль оставлен.
 *
 * Высота карточек — по содержимому (на desktop одна высота у обеих через сетку, промежутки между элементами не растягиваются).
 * Только одна карточка — она занимает всю ширину, пустой колонки нет.
 */

type Variant = "desktop" | "mobile";

const cardClass = "@container min-w-0 rounded-2xl border border-foreground/10 bg-card p-4 shadow-sm min-[380px]:p-5 lg:p-6";
const headingClass = "text-xl font-semibold leading-tight lg:text-3xl";

/** Рамка строки — сама ссылка с иконкой внутри: вся рамка нажимается, фокус виден. Кнопки действий стоят рядом, не внутри неё */
const boxClass =
  "flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-foreground/15 bg-card px-3 text-[0.95rem] font-medium outline-none transition hover:border-accent/40 hover:bg-accent-soft/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-12 lg:gap-2.5 lg:px-4 lg:text-base";
const iconClass = "h-5 w-5 shrink-0 text-accent-deep";
const valueClass = "min-w-0 py-2 [overflow-wrap:anywhere] tabular-nums";

function ConnectCard({ connect, variant }: { connect: ContactsConnectView; variant: Variant }) {
  const { phone, email, messengers } = connect;
  const desktop = variant === "desktop";
  const headingId = `contacts-connect-heading-${variant}`;
  return (
    <section aria-labelledby={headingId} className={cardClass}>
      <h2 id={headingId} className={headingClass}>
        {CONTACT_LABELS.connectHeading}
      </h2>
      {(phone || email) && (
        <ul className="mt-4 grid grid-cols-1 gap-2.5 @[40rem]:grid-cols-2">
          {phone && (
            <li className="flex min-w-0 items-center gap-2">
              <a href={phone.href} className={boxClass}>
                <PhoneIcon className={iconClass} />
                <span className={valueClass}>
                  <span className="sr-only">{CONTACT_LABELS.call}: </span>
                  {phone.value}
                </span>
              </a>
              <CopyButton text={phone.value} successMessage={COPY_MESSAGES.phone} label="Скопировать телефон" />
            </li>
          )}
          {email && (
            <li className="flex min-w-0 items-center gap-2">
              <a href={email.href} className={boxClass}>
                <MailIcon className={iconClass} />
                <span className={valueClass}>
                  <span className="sr-only">{CONTACT_LABELS.write}: </span>
                  {email.value}
                </span>
              </a>
              <CopyButton text={email.value} successMessage={COPY_MESSAGES.email} label="Скопировать почту" />
            </li>
          )}
        </ul>
      )}
      {messengers.length > 0 && (
        // Telegram и WhatsApp рядом в двух равных колонках; когда карточке тесно (по её ширине, а не окна) — в один столбик, шрифт тот же.
        // С QR-кнопкой элементу нужно больше места, чем без неё
        <ul className={`${phone || email ? "mt-2.5" : "mt-4"} grid grid-cols-1 gap-2.5 ${desktop ? "@[30rem]:grid-cols-2" : "@[22rem]:grid-cols-2"}`}>
          {messengers.map((link) => {
            const Icon = socialIcons[link.label];
            return (
              <li key={link.key} className="flex min-w-0 items-center gap-2">
                {/* Ссылка мессенджера открывает его сразу; QR — отдельная кнопка рядом, только в раскладке desktop */}
                <a href={link.href} target="_blank" rel="noopener noreferrer" className={boxClass}>
                  {Icon && <Icon className={iconClass} />}
                  <span className={valueClass}>{link.label}</span>
                  <span aria-hidden className="ml-auto pl-1 text-accent-deep">
                    ↗
                  </span>
                  <span className="sr-only"> (откроется в новой вкладке)</span>
                </a>
                {desktop && <QrButton target={{ label: link.label, href: link.href }} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function PlaceCard({ place, variant, socialsHeading }: { place: ContactsPlaceView; variant: Variant; socialsHeading: string }) {
  const { address, socials } = place;
  const headingId = `contacts-place-heading-${variant}`;
  const socialsId = `contacts-socials-label-${variant}`;
  const heading = address && socials.length > 0 ? CONTACT_LABELS.placeHeading : address ? CONTACT_LABELS.addressOnlyHeading : socialsHeading;
  return (
    <section aria-labelledby={headingId} className={cardClass}>
      <h2 id={headingId} className={headingClass}>
        {heading}
      </h2>
      {address && (
        <div className="mt-4">
          <div className="flex items-start gap-2.5">
            <PinIcon className="mt-1 h-5 w-5 shrink-0 text-accent-deep" />
            <div className="min-w-0">
              <p className="text-base font-medium leading-snug [overflow-wrap:anywhere] lg:text-lg">{address.line}</p>
              {address.district && <p className="mt-0.5 text-sm text-foreground/70 [overflow-wrap:anywhere]">{address.district}</p>}
            </div>
          </div>
          <AddressActions hasMap={place.hasMap} routeUrl={place.routeUrl} className="mt-3" />
        </div>
      )}
      {socials.length > 0 && (
        <div className={address ? "mt-4 border-t border-foreground/10 pt-4" : "mt-4"}>
          {address && (
            <p id={socialsId} className="mb-2.5 text-xs font-medium uppercase tracking-wider text-foreground/60">
              {socialsHeading}
            </p>
          )}
          {/* Компактные ссылки по ширине содержимого, в ряд с переносом */}
          <ul aria-labelledby={address ? socialsId : undefined} className="flex flex-wrap gap-2">
            {socials.map((link) => {
              const Icon = socialPlatformIcons[link.platform];
              return (
                <li key={link.platform} className="min-w-0 max-w-full">
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl border border-foreground/15 bg-card px-3 text-[0.95rem] font-medium outline-none transition hover:border-accent/40 hover:bg-accent-soft/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <Icon className="h-5 w-5 shrink-0 text-accent-deep" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{link.label}</span>
                    <span aria-hidden className="text-accent-deep">
                      ↗
                    </span>
                    <span className="sr-only"> (откроется в новой вкладке)</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

export function ContactsCards({
  connect,
  place,
  socialsHeading,
}: {
  connect: ContactsConnectView | null;
  place: ContactsPlaceView | null;
  socialsHeading: string;
}) {
  if (!connect && !place) return null;
  const both = Boolean(connect && place);
  return (
    <>
      <div data-contacts-layout="desktop" className={`hidden gap-4 lg:grid ${both ? "lg:grid-cols-2" : ""}`}>
        {place && <PlaceCard place={place} variant="desktop" socialsHeading={socialsHeading} />}
        {connect && <ConnectCard connect={connect} variant="desktop" />}
      </div>
      <div data-contacts-layout="mobile" className="flex flex-col gap-3 lg:hidden">
        {connect && <ConnectCard connect={connect} variant="mobile" />}
        {place && <PlaceCard place={place} variant="mobile" socialsHeading={socialsHeading} />}
      </div>
    </>
  );
}
