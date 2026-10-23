"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import {
  MOSAIC_MAX_PHOTOS,
  MOSAIC_MIN_PHOTOS,
  mosaicTiles,
} from "@/components/landing/aboutMosaic";
import { bindShortWords } from "@/components/landing/typography";
import { RoomLightbox } from "@/components/rooms/RoomLightbox";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";

/**
 * «Об отеле»: текст слева, мозаика из фотографий справа. Всё содержимое — в siteConfig.about,
 * компонент ничего не знает ни про количество абзацев, ни про количество кадров.
 *
 * Границы поведения (шаблон реskin'ится под разные отели):
 * - 3–6 кадров — мозаика, раскладку считает aboutMosaic.ts;
 * - 1–2 кадра — мозаики нет, остаётся текст и один крупный кадр;
 * - кадров нет вовсе — секция не рендерится, соседние смыкаются без пустого места;
 * - строка фактов между текстом и кнопкой не обязательна: нет данных — нет блока и следов
 *   от него, кнопка встаёт сразу за абзацами.
 *
 * Просмотр фото крупно ведёт общий RoomLightbox — тот же, что на странице номера. Второго
 * такого компонента в проекте нет и заводить его не нужно.
 *
 * Каждый блок секции ведёт свою анимацию появления сам и ничего не наследует от родителя:
 * при заходе сразу по ссылке /#about браузер прыгает к якорю до гидратации, и при наследовании
 * последняя плитка мозаики оставалась в hidden навсегда.
 *
 * Деление колонок 45/55, а не 40/60: заголовку нужна мера, в которую помещается смысловая
 * группа целиком. При 36px перечислению вроде «для поездок, работы и отдыха» нужно ~525px,
 * а 40% контейнера дают 483px — фраза рвалась посреди себя.
 *
 * Кегль заголовка задаёт container query по ширине САМОЙ колонки, а не ширина окна: колонка
 * на 1280 и на 1440 отличается на 40px, и привязка к окну давала 36px там, где строка уже
 * не помещалась. Порог 34rem — ширина, с которой 36px перестаёт рвать длинную группу.
 *
 * text-balance и text-pretty на заголовке НЕ стоят намеренно: обе эвристики ради ровных строк
 * перетаскивают слова и на узкой колонке оставляют строку, оканчивающуюся запятой. Обычный
 * жадный перенос вместе с неразрывными пробелами (bindShortWords) на всех проверенных ширинах
 * рвёт строку не хуже, а в диапазоне 1024–1130px заметно лучше.
 *
 * Надзаголовок и подпись намеренно набраны accent-deep, а не accent, как в соседних секциях:
 * accent на фоне страницы даёт 3.87:1 и мелким текстом не проходит порог 4.5:1.
 */
const MAX_FACTS = 4;

export function About() {
  const { about } = siteConfig;
  // Больше шести кадров мозаика не раскладывает — лишние не показываем, а не ломаем сетку.
  const photos = about.photos.slice(0, MOSAIC_MAX_PHOTOS);
  const facts = (about.facts ?? []).slice(0, MAX_FACTS);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // Плитка, с которой открыли просмотр: на неё возвращается фокус при закрытии.
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  function openLightbox(index: number, trigger: HTMLButtonElement) {
    triggerRef.current = trigger;
    setLightboxIndex(index);
  }

  function closeLightbox() {
    setLightboxIndex(null);
    triggerRef.current?.focus();
  }

  if (photos.length === 0) return null;

  const tiles = photos.length >= MOSAIC_MIN_PHOTOS ? mosaicTiles(photos.length) : null;

  return (
    <section id="about" aria-labelledby="about-heading" className="px-6 md:px-12 py-16 md:py-20">
      <div className="max-w-[var(--container-width)] mx-auto grid grid-cols-1 lg:grid-cols-20 gap-y-10 lg:gap-x-12">
        {/* Текст первым и в разметке, и на мобильном — мозаика идёт под ним */}
        <div className="@container lg:col-span-9">
          <motion.p
            className="flex items-center gap-4 text-sm uppercase tracking-wide text-accent-deep"
            variants={fadeUpVariants}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.4 }}
          >
            {about.eyebrow}
            <span className="h-px w-10 bg-accent-deep/40" aria-hidden />
          </motion.p>

          <motion.h2
            id="about-heading"
            className="mt-4 text-3xl @min-[34rem]:text-4xl font-semibold leading-[1.15]"
            variants={fadeUpVariants}
            custom={0.05}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.3 }}
          >
            {bindShortWords(about.heading)}
          </motion.h2>

          <motion.div
            className="mt-6 flex flex-col gap-4 max-w-[34rem] leading-relaxed opacity-70"
            variants={fadeUpVariants}
            custom={0.1}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.2 }}
          >
            {about.paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </motion.div>

          {facts.length > 0 && (
            <motion.ul
              /* Факты — продолжение описания, поэтому стоят сразу за абзацами, с тем же
                 отступом, что был у кнопки, а кнопка идёт последней. Так на одной колонке
                 (< lg) за кнопкой сразу начинается мозаика: прежде между ними висела строка
                 фактов, и кнопку от фото отделяли 150–230px.

                 Пункты идут по ширине содержимого и НЕ делят колонку поровну: равные доли
                 разносили три коротких факта по всей ширине, и они читались как три отдельных
                 блока. Свободное место справа — это нормально. Перенос по строкам сам
                 отрабатывает и на мобильном, и на четырёх пунктах: пустых ячеек тут нет
                 в принципе, выстраивать раскладку по количеству нечего. */
              className="mt-8 flex flex-wrap items-start gap-x-10 gap-y-6 overflow-hidden"
              variants={fadeUpVariants}
              custom={0.15}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.5 }}
            >
              {facts.map((fact) => (
                <li
                  key={`${fact.value}-${fact.label}`}
                  className="relative min-w-0 max-w-[11rem] before:absolute before:inset-y-0 before:-left-5 before:w-px before:bg-foreground/15 first:before:hidden"
                >
                  {/* Разделитель — левая линия пункта на середине зазора gap-x-10 (-left-5), высотой в сам пункт
                      (значение + подпись). Первый пункт без линии; у пункта в начале перенесённой
                      строки линия уходит за левый край списка, и её срезает overflow-hidden у ul —
                      на внешних краях рядов разделителей не остаётся. */}
                  {/* Цифра набрана заголовочным шрифтом, приглушённым терракотовым (accent-deep) и без подложки;
                      размер и насыщенность у всех значений одни, поэтому базовая линия общая.
                      break-words — только для слова шире пункта: иначе оно наезжало на соседа,
                      а на 320px давало горизонтальную прокрутку страницы. */}
                  <p className="font-heading text-3xl leading-tight text-accent-deep break-words">{fact.value}</p>
                  <p className="mt-2 text-sm leading-snug text-foreground/70 text-pretty break-words">
                    {fact.label}
                  </p>
                </li>
              ))}
            </motion.ul>
          )}

          <motion.div
            /* После фактов отступ чуть больше, чем после абзацев: кнопка не читается
               ещё одним пунктом строки. Фактов нет — тот же отступ, что у них самих. */
            className={facts.length > 0 ? "mt-10" : "mt-8"}
            variants={fadeUpVariants}
            custom={0.2}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.5 }}
          >
            {/* gap-3: стрелка уезжает вправо на hover, и при 8px запас под ход выглядит тесно */}
            <Button href={about.button.href} className="group gap-3">
              {about.button.label}
              <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                →
              </span>
            </Button>
          </motion.div>
        </div>

        <div className="lg:col-span-11 lg:self-center">
          {tiles ? (
            <div className="grid grid-cols-2 md:grid-cols-12 gap-3 md:gap-4">
              {photos.map((photo, index) => (
                <motion.button
                  key={`${photo.src}-${index}`}
                  type="button"
                  onClick={(e) => openLightbox(index, e.currentTarget)}
                  aria-haspopup="dialog"
                  className={`group relative rounded-2xl overflow-hidden cursor-zoom-in
                    ${tiles[index]!.className}`}
                  variants={fadeUpVariants}
                  custom={index * 0.06}
                  initial="hidden"
                  whileInView="show"
                  viewport={{ once: true, amount: 0.2 }}
                >
                  <CoverImage
                    image={photo}
                    sizes={tiles[index]!.sizes}
                    className="transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                  />
                </motion.button>
              ))}
            </div>
          ) : (
            <motion.button
              type="button"
              onClick={(e) => openLightbox(0, e.currentTarget)}
              aria-haspopup="dialog"
              className="group relative w-full rounded-2xl overflow-hidden aspect-[3/2] cursor-zoom-in"
              variants={fadeUpVariants}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.2 }}
            >
              <CoverImage
                image={photos[0]!}
                sizes="(min-width: 1024px) 55vw, 100vw"
                className="transition-transform duration-500 ease-out group-hover:scale-[1.03]"
              />
            </motion.button>
          )}

          {about.caption && (
            <motion.p
              className="mt-6 flex items-center justify-end gap-4 text-xs uppercase tracking-wide text-foreground/70"
              variants={fadeUpVariants}
              custom={0.2}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.6 }}
            >
              {about.caption}
              <span className="h-px w-12 bg-foreground/20" aria-hidden />
            </motion.p>
          )}
        </div>
      </div>

      <AnimatePresence>
        {lightboxIndex !== null && (
          <RoomLightbox
            photos={photos}
            label={`Фотографии: ${about.heading}`}
            initialIndex={lightboxIndex}
            onClose={closeLightbox}
          />
        )}
      </AnimatePresence>
    </section>
  );
}
