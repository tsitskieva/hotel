"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { NearbyPlaceCard } from "@/components/landing/NearbyPlaceCard";
import { useLeisurePopup } from "@/components/leisure/LeisurePopup";
import { PinIcon, distanceIcons } from "@/components/landing/LocationIcons";
import { LocationMap } from "@/components/landing/LocationMap";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import { fadeUpVariants, fadeInRowVariants, mapRevealVariants } from "@/components/landing/motionVariants";
import { hotelMapUrl } from "@/lib/hotelContactLinks";
import type { LeisurePlaceView } from "@/types/leisure";

/** Колонок сетки на lg по числу мест: 1 — одна широкая карточка, 2 — две, 3 — три; пустых слотов нет */
const GRID_COLUMNS: Record<number, string> = {
  0: "",
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
};

/**
 * tilesApiKey — ключ API Тайлов Яндекса из .env (lib/mapTiles.ts), передаёт серверная страница.
 * places — «Городские места рядом»: выбор владельца из каталога «Чем заняться» (lib/homeLeisure.ts), 0–3 места
 * по порядку владельца; пусто — тёмной полосы с карточками нет. `allPlacesHref` — ссылка «Смотреть все места»:
 * страница каталога, если она доступна гостю; иначе ссылки нет. Окно подробностей — общее (LeisurePopupProvider).
 */
export function Location({ tilesApiKey, places, allPlacesHref }: { tilesApiKey: string; places: LeisurePlaceView[]; allPlacesHref: string | null }) {
  const { location } = siteConfig;
  // Адрес, точка и ссылка на карту — контакты отеля из базы; тексты блока и масштаб карты — конфиг
  const contacts = useHotelContacts();
  const { address, coordinates } = contacts;
  const mapUrl = hotelMapUrl(contacts);
  const prefersReducedMotion = useReducedMotion();
  const popup = useLeisurePopup();

  return (
    <section id="location">
      <div className="px-6 md:px-12 pt-20 pb-10 md:pb-12">
        <div className="max-w-[var(--container-width)] mx-auto grid grid-cols-1 lg:grid-cols-3 gap-x-12 gap-y-10 lg:items-stretch">
          <motion.div
            className="lg:col-span-1 lg:self-center"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.3 }}
          >
            <motion.div variants={fadeUpVariants} custom={0}>
              <p className="uppercase tracking-wide text-sm text-accent mb-2">{location.eyebrow}</p>
              <h2 className="text-3xl md:text-4xl font-semibold whitespace-pre-line mb-4">
                {location.heading}
              </h2>
            </motion.div>

            <motion.p className="opacity-70 max-w-sm mb-6" variants={fadeUpVariants} custom={0.08}>
              {location.body}
            </motion.p>

            <motion.div className="flex items-start gap-2.5 mb-6" variants={fadeUpVariants} custom={0.16}>
              <PinIcon className="w-[18px] h-[18px] mt-1 shrink-0 text-accent" aria-hidden />
              <div>
                <p className="font-medium">{address.street}</p>
                <p className="opacity-70 text-sm">{address.district}</p>
              </div>
            </motion.div>

            <ul className="divide-y divide-foreground/10 mb-8">
              {location.distances.map((distance, index) => {
                const DistanceIcon = distanceIcons[distance.icon];
                return (
                  <motion.li
                    key={distance.label}
                    className="flex items-center justify-between gap-4 py-2.5"
                    initial="hidden"
                    whileInView="show"
                    viewport={{ once: true, amount: 0.3 }}
                    variants={fadeInRowVariants}
                    custom={0.24 + index * 0.05}
                  >
                    {/* min-w-0: правая часть строки shrink-0, поэтому подпись слева должна
                        уметь переноситься — иначе на 320px пара не влезает в строку. */}
                    <span className="flex items-center gap-2.5 min-w-0">
                      <DistanceIcon className="w-[18px] h-[18px] shrink-0 opacity-70" aria-hidden />
                      {distance.label}
                    </span>
                    <span className="shrink-0 text-sm">
                      <span className="text-accent font-medium">{distance.time}</span>{" "}
                      <span className="opacity-60">{distance.mode}</span>
                    </span>
                  </motion.li>
                );
              })}
            </ul>

            {mapUrl && (
              <Button
                href={mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${location.routeButtonLabel} до отеля «${siteConfig.business.name}» (откроется в новой вкладке)`}
                /* gap-3: стрелка уезжает вправо на hover, и при 8px запас под ход выглядит тесно */
                className="group gap-3"
              >
                {location.routeButtonLabel}
                <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                  →
                </span>
              </Button>
            )}
          </motion.div>

          <motion.div
            /* aspect-ratio и min-height спорят друг с другом: пока обе заданы, элемент считает
               ширину как min-height * 4/3 (≈427px) и вылезает за свою колонку — на экранах уже
               ~454px страница ехала вбок. min-w-0 снимает автоминимум колонки, max-w-full не даёт
               элементу стать шире неё. Пропорция 4:3 остаётся ведущей, min-height — только пол
               высоты на самых узких экранах. */
            className="lg:col-span-2 relative min-w-0 max-w-full rounded-[28px] overflow-hidden bg-accent-soft/30 aspect-[4/3] lg:aspect-auto lg:h-full min-h-[280px] lg:min-h-[420px]"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.2 }}
            variants={mapRevealVariants}
            custom={prefersReducedMotion}
          >
            {/* Размер задаёт обёртка: пока карта грузится, если ключа или точки нет или тайлы
                недоступны, область остаётся на месте, с фоном вместо карты. */}
            {coordinates && (
              <LocationMap
                apiKey={tilesApiKey}
                center={coordinates}
                zoom={location.mapZoom}
                markerLabel={siteConfig.business.shortName}
                ariaLabel={`Карта: ${siteConfig.business.name}, ${address.street}`}
              />
            )}
          </motion.div>
        </div>
      </div>

      {places.length > 0 && (
        <div className="bg-surface-warm text-background px-6 md:px-12 pt-14 pb-16 md:pb-20">
          <div className="max-w-[var(--container-width)] mx-auto">
            <motion.div
              className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-10"
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.3 }}
            >
              <motion.div variants={fadeUpVariants} custom={0}>
                <p className="uppercase tracking-wide text-sm text-accent mb-2">{location.nearbyEyebrow}</p>
                <h2 className="text-3xl md:text-4xl font-semibold whitespace-pre-line">
                  {location.nearbyHeading}
                </h2>
              </motion.div>

              {allPlacesHref && (
                <Link
                  href={allPlacesHref}
                  aria-label={`${location.nearbyLinkLabel}: раздел «Чем заняться»`}
                  className="group shrink-0 inline-flex items-center gap-2 text-base font-medium hover:text-accent transition sm:mt-7"
                >
                  {location.nearbyLinkLabel}
                  <span
                    aria-hidden
                    className="text-accent text-lg leading-none transition-transform duration-300 group-hover:translate-x-1"
                  >
                    →
                  </span>
                </Link>
              )}
            </motion.div>

            <div
              className={`flex gap-4 overflow-x-auto snap-x snap-mandatory -mx-6 px-6 md:-mx-12 md:px-12
                lg:mx-0 lg:px-0 lg:grid lg:gap-8 lg:overflow-visible ${GRID_COLUMNS[Math.min(places.length, 3)]}`}
            >
              {places.map((place, index) => (
                <motion.div
                  key={place.id}
                  className={`snap-start ${places.length === 1 ? "w-full" : "shrink-0 w-[85vw] sm:w-[60vw] lg:w-auto lg:shrink"}`}
                  initial="hidden"
                  whileInView="show"
                  viewport={{ once: true, amount: 0.2 }}
                  variants={fadeUpVariants}
                  custom={index * 0.09}
                >
                  <NearbyPlaceCard place={place} onOpen={popup.open} />
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
