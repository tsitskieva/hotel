import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { ContactsLocationFrame } from "@/components/contacts/ContactsLocationFrame";
import { PinIcon, distanceIcons } from "@/components/landing/LocationIcons";
import type { ContactsLocationView } from "@/lib/contactsPage";

/**
 * Карта и расположение: короткий студийный текст, ориентиры (которых нет в «Как добраться»), адрес и
 * «Построить маршрут». Адрес и точка — контакты отеля, ссылка на маршрут — `hotelMapUrl`: тот же источник,
 * что у главной и «Об отеле». Нет точки или ключа тайлов — карты нет, остаются текст, адрес и маршрут; нет
 * ссылки на карту — нет и кнопки.
 */
export function ContactsLocation({ view, routeLabel }: { view: ContactsLocationView; routeLabel: string }) {
  const { eyebrow, heading, text, landmarks, address, routeUrl, map } = view;
  const hotelName = siteConfig.business.name;

  return (
    <section aria-labelledby="contacts-location-heading" className="mt-10 scroll-mt-4 md:mt-14">
      <ContactsLocationFrame
        map={
          map
            ? {
                ...map,
                markerLabel: siteConfig.business.shortName,
                ariaLabel: `Карта: ${hotelName}${address ? `, ${address.line}` : ""}`,
              }
            : null
        }
      >
        {eyebrow && <p className="mb-2 text-sm uppercase tracking-wide text-accent-deep">{eyebrow}</p>}
        <h2 id="contacts-location-heading" className="text-2xl font-semibold leading-tight md:text-3xl">
          {heading}
        </h2>
        {text && <p className="mt-3 max-w-md leading-relaxed text-foreground/75">{text}</p>}

        {address && (
          <div className="mt-5 flex items-start gap-2.5">
            <PinIcon className="mt-1 h-[18px] w-[18px] shrink-0 text-accent-deep" aria-hidden />
            <div className="min-w-0">
              <p className="font-medium [overflow-wrap:anywhere]">{address.line}</p>
              {address.district && <p className="text-sm text-foreground/70 [overflow-wrap:anywhere]">{address.district}</p>}
            </div>
          </div>
        )}

        {landmarks.length > 0 && (
          <ul className="mt-4 divide-y divide-foreground/10">
            {landmarks.map((landmark) => {
              const Icon = distanceIcons[landmark.icon];
              return (
                <li key={landmark.label} className="flex items-center justify-between gap-4 py-2.5">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-[18px] w-[18px] shrink-0 opacity-70" aria-hidden />
                    {landmark.label}
                  </span>
                  <span className="shrink-0 text-sm">
                    <span className="font-medium text-accent-deep">{landmark.time}</span>{" "}
                    <span className="text-foreground/70">{landmark.mode}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {routeUrl && (
          <Button
            href={routeUrl}
            target="_blank"
            rel="noopener noreferrer"
            variant="outline"
            aria-label={`${routeLabel} до отеля «${hotelName}» (откроется в новой вкладке)`}
            className="group mt-6 gap-3"
          >
            {routeLabel}
            <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
              →
            </span>
          </Button>
        )}
      </ContactsLocationFrame>
    </section>
  );
}
