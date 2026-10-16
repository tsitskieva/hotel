"use client";

import { CoverImage } from "@/components/layout/CoverImage";
import { ArrowRightIcon } from "@/components/services/ServiceIcons";
import { useLeisurePopup } from "@/components/leisure/LeisurePopup";
import { Button } from "@/components/ui/Button";
import type { LeisureGuideBlock as GuideTexts, LeisurePlaceView } from "@/types/leisure";

/**
 * Редакционный блок «Экскурсии с гидом» после карты: label, заголовок, короткий текст, фото и кнопка «Узнать подробнее →».
 * Кнопка открывает то же окно подробностей, что и объекты каталога; описание, факты и кнопка связи — одна запись предложения
 * (`details`), на неё не заводится ни отдельной системы гидов, ни расписаний, ни заявок. Блок не входит ни в каталог, ни в
 * карту, ни в выбор главной.
 */
export function LeisureGuideBlock({ guide, details }: { guide: Pick<GuideTexts, "eyebrow" | "heading" | "text" | "ctaLabel" | "image">; details: LeisurePlaceView }) {
  const popup = useLeisurePopup();
  return (
    <section aria-labelledby="leisure-guide-heading" className="mx-auto mt-14 max-w-[var(--container-width)] md:mt-20">
      <div className="grid overflow-hidden rounded-2xl border border-foreground/10 bg-card md:grid-cols-2">
        <div className="order-2 flex flex-col justify-center p-6 md:order-1 md:p-10">
          <p className="mb-2 text-sm uppercase tracking-wide text-accent-deep">{guide.eyebrow}</p>
          <h2 id="leisure-guide-heading" className="text-2xl font-semibold text-balance md:text-3xl">
            {guide.heading}
          </h2>
          <p className="mt-3 max-w-md leading-relaxed text-foreground/75">{guide.text}</p>
          <div className="mt-6">
            <Button onClick={(event) => popup.open(details, event.currentTarget)} className="gap-3">
              {guide.ctaLabel}
              <ArrowRightIcon className="h-[18px] w-[18px]" />
            </Button>
          </div>
        </div>
        <div className="relative order-1 aspect-[16/10] md:order-2 md:aspect-auto md:min-h-[20rem]">
          <CoverImage image={guide.image} sizes="(min-width: 768px) 50vw, 100vw" />
        </div>
      </div>
    </section>
  );
}
