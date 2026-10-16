import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { LocationMap } from "@/components/landing/LocationMap";
import { PinIcon, distanceIcons } from "@/components/landing/LocationIcons";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP_WIDE } from "@/components/about/spacing";
import { LOCATION_ANCHOR, type AboutLocationView } from "@/lib/aboutPage";

interface Props {
  heading: string;
  view: AboutLocationView;
  hotelName: string;
  markerLabel: string;
  routeLabel: string;
}

/**
 * Расположение: короткий текст о ценности локации, адрес, 2–3 ориентира, карта и «Построить
 * маршрут». Всё — из существующих источников (контакты отеля, location.distances, карта и ключ
 * тайлов блока «Расположение» главной): ни копии адреса, ни второй интеграции карты.
 *
 * Нет точки или ключа тайлов — колонки карты нет вовсе, текст занимает ширину. Нет ссылки на
 * карту — нет и кнопки. Телефон, почта и описание проезда сюда не попадают: это страница «Контакты»,
 * на неё ведёт спокойная текстовая ссылка под кнопкой маршрута (только пока страница есть и раздел доступен).
 *
 * `id` секции — цель кнопки «Узнать больше» из блока «О Панораме». Из-под закреплённой шапки секцию уводит глобальный
 * `scroll-padding-top` у html (globals.css), `scroll-mt-4` добавляет воздух; заголовок принимает программный фокус
 * (tabIndex -1) после перехода.
 */
export function AboutLocation({ heading, view, hotelName, markerLabel, routeLabel }: Props) {
  const { text, address, distances, map, routeUrl, contactsLink } = view;
  return (
    <section
      id={LOCATION_ANCHOR}
      aria-labelledby="about-location-heading"
      className={`scroll-mt-4 px-6 md:px-12 ${SECTION_GAP_WIDE}`}
    >
      <div
        className={`max-w-[var(--container-width)] mx-auto grid grid-cols-1 gap-x-10 gap-y-6 ${
          map ? "lg:grid-cols-3 lg:items-stretch" : ""
        }`}
      >
        <Reveal className={`min-w-0 ${map ? "lg:self-center" : "max-w-xl"}`}>
          <h2 id="about-location-heading" tabIndex={-1} className="text-3xl md:text-4xl font-semibold mb-3 outline-none">
            {heading}
          </h2>
          {text && <p className="opacity-75 leading-relaxed max-w-md">{text}</p>}

          {address && (
            <div className="mt-5 flex items-start gap-2.5">
              <PinIcon className="mt-1 h-[18px] w-[18px] shrink-0 text-accent" aria-hidden />
              <div>
                <p className="font-medium">{address.street}</p>
                {address.district && <p className="text-sm opacity-70">{address.district}</p>}
              </div>
            </div>
          )}

          {distances.length > 0 && (
            <ul className="mt-4 divide-y divide-foreground/10">
              {distances.map((distance) => {
                const DistanceIcon = distanceIcons[distance.icon];
                return (
                  <li key={distance.label} className="flex items-center justify-between gap-4 py-2.5">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <DistanceIcon className="h-[18px] w-[18px] shrink-0 opacity-70" aria-hidden />
                      {distance.label}
                    </span>
                    <span className="shrink-0 text-sm">
                      <span className="font-medium text-accent-deep">{distance.time}</span>{" "}
                      <span className="opacity-70">{distance.mode}</span>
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

          {contactsLink && (
            <p className={routeUrl ? "mt-4" : "mt-6"}>
              <Link
                href={contactsLink.href}
                className="rounded-sm text-accent-deep underline underline-offset-4 transition hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {contactsLink.label}
              </Link>
            </p>
          )}
        </Reveal>

        {map && (
          /* Та же обёртка, что у карты главной: aspect-ratio и min-height спорят друг с другом,
             min-w-0 и max-w-full не дают карте выйти за колонку; размер задаёт обёртка. */
          <div className="relative min-w-0 max-w-full overflow-hidden rounded-[28px] bg-accent-soft/30 aspect-[4/3] min-h-[240px] lg:col-span-2 lg:aspect-auto lg:h-full lg:min-h-[300px]">
            <LocationMap
              apiKey={map.apiKey}
              center={map.center}
              zoom={map.zoom}
              markerLabel={markerLabel}
              ariaLabel={`Карта: ${hotelName}${address ? `, ${address.street}` : ""}`}
            />
          </div>
        )}
      </div>
    </section>
  );
}
