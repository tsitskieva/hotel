"use client";

import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { PinIcon, distanceIcons } from "@/components/landing/LocationIcons";
import { LocationMap } from "@/components/landing/LocationMap";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import { fadeUpVariants, fadeInRowVariants, mapRevealVariants } from "@/components/landing/motionVariants";
import { hotelMapUrl } from "@/lib/hotelContactLinks";

interface LocationProps {
  /** Ключ API Тайлов Яндекса из .env (lib/mapTiles.ts), передаёт серверная страница */
  tilesApiKey: string;
  /** Якорь секции: на главной `location`, на «Об отеле» — цель кнопки «Где мы находимся» */
  id?: string;
  /** Внешние и внутренние отступы секции: по умолчанию — как на главной, страницы задают свой ритм */
  className?: string;
  /** `id` рамки карты — цель ссылки «Показать на карте ↓» на странице контактов */
  mapId?: string;
  /** Тайлы не загрузились совсем: карта убирается, а страница, которой это важно, узнаёт об этом */
  onMapUnavailable?: () => void;
}

/**
 * Блок «Расположение» — один на главной, «Об отеле» и «Контакты»: тексты и ориентиры — `siteConfig.location`,
 * адрес и точка — контакты отеля, ссылка на маршрут — `hotelMapUrl`, ключ тайлов приходит от страницы.
 * Страницы различаются только местом и отступами секции. Нет точки или ключа тайлов — карты нет, текст
 * занимает ширину; нет ссылки на карту — нет и кнопки маршрута.
 * Блок «Идеи для вашего отдыха» — отдельная секция (components/landing/Leisure.tsx).
 */
export function Location({
  tilesApiKey,
  id = "location",
  className = "px-6 md:px-12 pt-20 pb-10 md:pb-12",
  mapId,
  onMapUnavailable,
}: LocationProps) {
  const { location } = siteConfig;
  // Адрес, точка и ссылка на карту — контакты отеля из базы; тексты блока и масштаб карты — конфиг
  const contacts = useHotelContacts();
  const { address, coordinates } = contacts;
  const mapUrl = hotelMapUrl(contacts);
  const prefersReducedMotion = useReducedMotion();
  const headingId = useId();
  const [mapFailed, setMapFailed] = useState(false);
  const apiKey = tilesApiKey.trim();
  const showMap = Boolean(coordinates && apiKey) && !mapFailed;

  function handleUnavailable() {
    setMapFailed(true);
    onMapUnavailable?.();
  }

  return (
    <section id={id} aria-labelledby={headingId} className={className}>
      <div>
        <div
          className={`max-w-[var(--container-width)] mx-auto grid grid-cols-1 gap-x-12 gap-y-10 ${
            showMap ? "lg:grid-cols-3 lg:items-stretch" : ""
          }`}
        >
          <motion.div
            className={showMap ? "min-w-0 lg:col-span-1 lg:self-center" : "min-w-0 max-w-xl"}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.3 }}
          >
            <motion.div variants={fadeUpVariants} custom={0}>
              <p className="uppercase tracking-wide text-sm text-accent mb-2">{location.eyebrow}</p>
              {/* tabIndex -1: кнопка «Где мы находимся» на «Об отеле» переводит фокус на заголовок секции */}
              <h2
                id={headingId}
                tabIndex={-1}
                className="text-3xl md:text-4xl font-semibold whitespace-pre-line mb-4 outline-none"
              >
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

            {/* Карточка «рядом»: заголовок и все строки — одна светлая плашка без тени. Адрес и
                описание остаются над ней, кнопка маршрута — под ней. */}
            <div className="mb-8 rounded-2xl border border-foreground/10 bg-white/50 px-4 py-4 md:px-5 md:py-5">
              <h3 className="mb-1 font-heading text-xl font-semibold">Всё нужное рядом</h3>
              <ul className="divide-y divide-foreground/10">
                {location.distances.map((distance, index) => {
                  const DistanceIcon = distanceIcons[distance.icon];
                  return (
                    <motion.li
                      key={distance.label}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5"
                      initial="hidden"
                      whileInView="show"
                      viewport={{ once: true, amount: 0.3 }}
                      variants={fadeInRowVariants}
                      custom={0.24 + index * 0.05}
                    >
                      {/* Подпись слева переносится по словам, но не уже самого длинного слова (min-w-min); если рядом с временем
                          не хватает места (длинное слово на 320px), время уходит на строку ниже —
                          слова не наезжают друг на друга. */}
                      <span className="flex min-w-min flex-1 basis-[8.5rem] items-center gap-2.5">
                        <DistanceIcon className="w-[18px] h-[18px] shrink-0 opacity-70" aria-hidden />
                        {distance.label}
                      </span>
                      <span className="ml-auto shrink-0 text-sm">
                        <span className="text-accent font-medium">{distance.time}</span>{" "}
                        <span className="opacity-60">{distance.mode}</span>
                      </span>
                    </motion.li>
                  );
                })}
              </ul>
            </div>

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

          {showMap && coordinates && (
            <motion.div
              id={mapId}
              /* aspect-ratio и min-height спорят друг с другом: пока обе заданы, элемент считает
                 ширину как min-height * 4/3 (≈427px) и вылезает за свою колонку — на экранах уже
                 ~454px страница ехала вбок. min-w-0 снимает автоминимум колонки, max-w-full не даёт
                 элементу стать шире неё. Пропорция 4:3 остаётся ведущей, min-height — только пол
                 высоты на самых узких экранах. */
              className="lg:col-span-2 scroll-mt-4 relative min-w-0 max-w-full rounded-[28px] overflow-hidden bg-accent-soft/30 aspect-[4/3] lg:aspect-auto lg:h-full min-h-[280px] lg:min-h-[420px]"
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.2 }}
              variants={mapRevealVariants}
              custom={prefersReducedMotion}
            >
              {/* Размер задаёт обёртка: пока карта грузится, область остаётся на месте, с фоном вместо карты.
                  Полный отказ тайлов убирает карту целиком (handleUnavailable). */}
              <LocationMap
                apiKey={apiKey}
                center={coordinates}
                zoom={location.mapZoom}
                markerLabel={siteConfig.business.shortName}
                onTileStatus={(status) => status === "unavailable" && handleUnavailable()}
                ariaLabel={`Карта: ${siteConfig.business.name}, ${address.street}`}
              />
            </motion.div>
          )}
        </div>
      </div>
    </section>
  );
}
