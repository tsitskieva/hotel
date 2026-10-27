"use client";

import { motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import Link from "next/link";
import { serviceFactIcons } from "@/components/services/ServiceIcons";
import type { KeyServiceCard } from "@/lib/showcase";

/**
 * Данные карточки: ключевая услуга из lib/showcase.ts или расширенная из lib/expandedServices.ts.
 * `href` есть только у расширенной — карточка тогда настоящая ссылка на страницу услуги; `label` — её
 * надзаголовок (необязательный)
 */
export type ServiceCardData = KeyServiceCard & { label?: string; href?: string };

interface Props {
  service: ServiceCardData;
  statusLabel?: string;
  /** Пропорции фото — задаёт сетка (featuredMediaClass), карточка их не выбирает */
  mediaClassName: string;
  /** Реальная ширина слота фото для srcset */
  sizes: string;
  delay?: number;
  /** Уровень заголовка карточки в иерархии страницы */
  headingLevel?: "h2" | "h3";
}

function Badge({ label, onPhoto }: { label: string; onPhoto: boolean }) {
  return (
    <span
      className={`inline-block rounded-full text-[11px] font-semibold uppercase tracking-wide px-3 py-1 ${
        onPhoto ? "bg-card/95 text-accent-deep shadow-sm" : "bg-card text-accent-deep"
      }`}
    >
      {label}
    </span>
  );
}

/**
 * Карточка ключевой услуги: своя светлая подложка чуть светлее страницы, тонкая граница и мягкая
 * тень — услуга читается отдельной карточкой. Фото — во всю ширину карточки сверху (статус —
 * на фото), под ним заголовок, текст не длиннее двух строк и первые факты услуги (их число
 * задаёт читатель, lib/showcase.ts) в одну строку с разделителем. Раскладка зависит от ширины
 * РОДИТЕЛЯ (container query): в ячейке шире 46rem фото слева во всю высоту, текст справа. Порог
 * выше самой широкой ячейки пары (≈43rem), поэтому в одной строке не окажутся горизонтальная и
 * вертикальная карточки рядом. Карточки строки одной высоты: факты прижаты к низу.
 *
 * Карточка ничего не открывает (окна подробностей у ключевой нет): ни стрелки, ни отклика на наведение,
 * фокус и курсор. Короткий текст показывается целиком, без обрезки, высота — по содержимому.
 * У расширенной (`href`) та же карточка — настоящая ссылка на страницу услуги: заголовок — `<a>`,
 * растянутый на всю карточку (берёт фокус, открывается и в новой вкладке), круглая стрелка в правом
 * нижнем углу — признак того же действия, не вторая ссылка.
 */
export function ServiceCard({ service, statusLabel, mediaClassName, sizes, delay = 0, headingLevel = "h3" }: Props) {
  const { image, title, description, facts, label, href } = service;
  const Heading = headingLevel;

  return (
    <motion.article
      variants={fadeUpVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      custom={delay}
      className={`@container relative h-full overflow-hidden rounded-2xl border border-foreground/[0.07] bg-card/70
        shadow-[0_1px_2px_rgba(43,33,24,0.04),0_12px_32px_-20px_rgba(43,33,24,0.18)] ${
          href
            ? `group transition-shadow duration-300 hover:shadow-[0_1px_2px_rgba(43,33,24,0.05),0_18px_40px_-20px_rgba(43,33,24,0.28)]
               has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-4 has-[a:focus-visible]:outline-accent`
            : ""
        }`}
    >
      <div className="flex h-full flex-col @min-[46rem]:flex-row">
        {image && (
          <div
            className={`relative w-full shrink-0 overflow-hidden ${mediaClassName}
              @min-[46rem]:aspect-auto @min-[46rem]:min-h-[22rem] @min-[46rem]:w-1/2`}
          >
            <CoverImage
              image={image}
              sizes={sizes}
              className={href ? "transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100" : ""}
            />
            {statusLabel && (
              <span className="absolute top-4 left-4">
                <Badge label={statusLabel} onPhoto />
              </span>
            )}
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col p-5 @min-[28rem]:p-6 @min-[46rem]:p-10 @min-[46rem]:justify-center">
          {/* Без фото (база в недопустимом для ключевой состоянии) — статус над заголовком */}
          {!image && statusLabel && (
            <div className="mb-4">
              <Badge label={statusLabel} onPhoto={false} />
            </div>
          )}

          {label && <p className="mb-2 break-words text-xs uppercase tracking-wide text-accent-deep">{label}</p>}
          <Heading className="text-[22px] @min-[28rem]:text-2xl font-semibold leading-snug text-balance break-words">
            {href ? (
              <Link
                href={href}
                className="transition-colors group-hover:text-accent-deep focus-visible:outline-none after:absolute after:inset-0 after:content-['']"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </Heading>
          {/* Целиком, без обрезки: длину держит лимит текста карточки (SERVICE_PUBLIC_LIMITS.cardTeaserMax) */}
          <p className="mt-2 whitespace-pre-line break-words text-[15px] leading-relaxed opacity-75 @min-[28rem]:text-base">{description}</p>

          {(facts.length > 0 || href) && (
            // В колонке факты прижаты к низу — карточки ряда выровнены; в горизонтальной — сразу под текстом
            <div className="mt-auto flex items-end justify-between gap-4 pt-5 @min-[46rem]:mt-0 @min-[46rem]:pt-7">
              {/* Факты — по порядку владельца; иконка и подпись у типа системные. Стоимость выделена */}
              {facts.length > 0 ? (
                // В узкой карточке факты столбиком, в широкой — в строку с разделителями. Разделитель — левая
                // граница каждого факта (вместе с отступом 17px), а список сдвинут влево на те же 17px под
                // overflow-hidden: у первого факта строки граница уходит за край и не видна, так что при любом
                // переносе разделитель стоит только между двумя фактами одной строки, не в начале и не в конце.
                // Граница есть у всех фактов, поэтому при одном факте разделителя нет
                <div className="min-w-0 overflow-hidden">
                  <ul className="flex min-w-0 flex-col gap-y-2 text-sm @min-[28rem]:-ml-[17px] @min-[28rem]:flex-row @min-[28rem]:flex-wrap @min-[28rem]:items-center @min-[28rem]:gap-x-4">
                    {facts.map((fact) => {
                      const Icon = serviceFactIcons[fact.icon];
                      return (
                        <li
                          key={fact.key}
                          className={`flex min-w-0 items-center gap-2 @min-[28rem]:border-l @min-[28rem]:border-foreground/15 @min-[28rem]:pl-4 ${
                            fact.key === "price" ? "font-semibold" : ""
                          }`}
                        >
                          <Icon className="h-[18px] w-[18px] shrink-0 text-accent" />
                          <span className="sr-only">{fact.label}: </span>
                          <span className="break-words">{fact.value}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <span />
              )}
              {href && (
                <span
                  aria-hidden
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-deep transition-colors
                    group-hover:bg-accent group-hover:text-white"
                >
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                    <path d="M4 10h12M11 5l5 5-5 5" />
                  </svg>
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </motion.article>
  );
}
