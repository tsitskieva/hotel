"use client";

import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useBooking } from "@/components/booking/BookingProvider";
import { roomCardSpecIcons } from "@/components/room-card/RoomCardIcons";
import { RoomBreadcrumb } from "@/components/rooms/RoomBreadcrumb";
import type { ResolvedRoom } from "@/types";

/**
 * Вводный блок страницы номера — компактная светлая плашка над галереей (без фото и затемнения, высота по содержимому; ширина —
 * `.site-frame`, как у галереи под ней). Слева надзаголовок, название категории (единственный H1) и подпись; справа сверху крошки
 * «Главная / Номера / Название» со слэшем (с датами в ссылках, RoomBreadcrumb); внизу слева бейджи характеристик, справа цена и
 * кнопка «Проверить даты». Всё из прежних источников: название, подпись, `cardSpecs` (характеристики первого уровня, выбор и порядок
 * владельца; ни одной — бейджей нет), цена категории; решение общее для всех категорий, условий под отдельные slug нет.
 *
 * Порядок разметки и чтения (и на телефоне): крошки, надзаголовок, название, подпись, характеристики, цена и кнопка. С lg сетка из
 * двух колонок размещает те же элементы без CSS-перестановок порядка чтения: крошки справа сверху, текст слева, нижняя строка —
 * бейджи слева и цена с кнопкой справа. Бейджи неинтерактивны, каждый по ширине содержимого, длинное значение переносится;
 * подпись типа характеристики («Площадь») скринридеру читается перед значением, на экране виден значок и значение.
 */
export function RoomIntro({ room }: { room: ResolvedRoom }) {
  const { requestDateFocus } = useBooking();

  return (
    <section
      aria-labelledby="room-heading"
      className="rounded-[var(--photo-radius)] border border-foreground/10 bg-card/70 px-[var(--frame-inner)] py-6 md:py-8
        flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:grid-rows-[auto_1fr_auto] lg:gap-x-10 lg:gap-y-4"
    >
      <div className="lg:col-start-2 lg:row-start-1 lg:max-w-[26rem] lg:justify-self-end">
        <RoomBreadcrumb roomName={room.name} />
      </div>

      <div className="lg:col-start-1 lg:row-start-1 lg:row-span-2">
        <p className="mb-3 inline-flex rounded-full bg-accent-soft px-3 py-1 text-xs uppercase tracking-[0.16em] text-accent-deep md:mb-4">Номер</p>
        <h1 id="room-heading" className="text-[clamp(1.75rem,1.2rem+2.2vw,3rem)] font-semibold leading-[1.1] text-pretty break-words md:text-balance">
          {room.name}
        </h1>
        {room.tagline && <p className="mt-3 max-w-xl text-pretty text-base leading-relaxed opacity-70 md:mt-4 md:text-lg">{room.tagline}</p>}
      </div>

      {room.cardSpecs.length > 0 && (
        <ul className="flex flex-wrap gap-2 md:gap-3 lg:col-start-1 lg:row-start-3 lg:self-end">
          {room.cardSpecs.map((spec) => {
            const Icon = roomCardSpecIcons[spec.key];
            return (
              <li key={spec.key} className="flex w-fit max-w-full items-center gap-2.5 rounded-xl border border-foreground/10 bg-card px-3.5 py-2.5">
                <Icon aria-hidden className="h-[18px] w-[18px] shrink-0 text-accent" />
                <span className="min-w-0 break-words text-[0.9375rem] font-medium leading-snug">
                  <span className="sr-only">{spec.label}: </span>
                  {spec.value}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* Цена набрана крупно и не переносится по словам, кнопка тоже не ужимается — flex-wrap уводит кнопку под цену вместо того,
          чтобы выталкивать её за край; на телефоне кнопка занимает строку целиком */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 lg:col-start-2 lg:row-start-3 lg:self-end lg:justify-self-end">
        <p className="text-2xl font-semibold whitespace-nowrap">
          от {room.pricePerNight.toLocaleString("ru-RU")} ₽
          <span className="text-base font-normal opacity-60"> /ночь</span>
        </p>
        <Button onClick={() => requestDateFocus("section")} className="w-full shrink-0 sm:w-auto">
          {siteConfig.booking.cta.checkDates}
        </Button>
      </div>
    </section>
  );
}
