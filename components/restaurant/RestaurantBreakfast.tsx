import Link from "next/link";
import { CoverImage } from "@/components/layout/CoverImage";
import { Reveal } from "@/components/about/Reveal";
import { bindShortWords } from "@/components/landing/typography";
import { RestaurantIcon } from "@/components/restaurant/RestaurantIcons";
import { SECTION_GAP_WIDE } from "@/components/restaurant/spacing";
import type { RestaurantView } from "@/lib/restaurantPage";

/**
 * Факты в строке равных колонок только на широком экране (xl): иконка сверху, текст под ней, по левому краю, все на одном уровне. Число
 * колонок равно числу фактов (пустой колонки нет, «двое сверху и один снизу» не бывает). Ниже xl колонки были бы тесными — аккуратный
 * вертикальный список (иконка слева, текст справа). Полные строки классов — Tailwind находит их в исходнике только целиком.
 */
const FACT_COLUMNS: Record<1 | 2 | 3, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 xl:grid-cols-2",
  3: "grid-cols-1 xl:grid-cols-3",
};

/**
 * Завтрак — необязательный блок (его включает студия): светлая подложка, текст, до трёх фактов — иконка и текст без подписей
 * (часы из расписания владельца, формат подачи — студия, условие — по форме заявки) — и фото справа с lg (ниже — над текстом). Условия называются только те, что заданы студией: «включён» без
 * соответствующего условия здесь не обещается. Ссылка на «Услуги» — только пока страница услуг доступна; цены в блоке нет.
 */
export function RestaurantBreakfast({ breakfast }: { breakfast: NonNullable<RestaurantView["breakfast"]> }) {
  return (
    <section aria-labelledby="restaurant-breakfast-heading" className={`px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="mx-auto max-w-[var(--container-width)]">
        <Reveal>
          <div className="flex flex-col overflow-hidden rounded-2xl bg-accent-soft/45 lg:flex-row">
            {breakfast.image && (
              <div className="relative aspect-[3/2] shrink-0 lg:order-2 lg:aspect-auto lg:w-[38%]">
                <CoverImage image={breakfast.image} sizes="(min-width: 1024px) 38vw, 100vw" />
              </div>
            )}
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-4 p-6 md:p-8 lg:p-10">
              <div>
                <p className="mb-2 text-sm uppercase tracking-wide text-accent-deep">{breakfast.eyebrow}</p>
                <h2 id="restaurant-breakfast-heading" className="text-3xl font-semibold leading-tight text-balance md:text-4xl">
                  {breakfast.heading}
                </h2>
                <p className="mt-3 max-w-xl text-base leading-relaxed opacity-80">{breakfast.text}</p>
              </div>

              {breakfast.facts.length > 0 && (
                <ul className={`grid gap-x-8 gap-y-4 ${FACT_COLUMNS[Math.min(breakfast.facts.length, 3) as 1 | 2 | 3]}`}>
                  {breakfast.facts.map((fact) => (
                    <li key={`${fact.icon}-${fact.text}`} className="flex min-w-0 items-start gap-3 xl:flex-col xl:gap-2">
                      <RestaurantIcon name={fact.icon} className="mt-0.5 h-6 w-6 shrink-0 text-accent-deep xl:mt-0" />
                      <span className="min-w-0 text-[0.95rem] font-medium leading-snug">{bindShortWords(fact.text)}</span>
                    </li>
                  ))}
                </ul>
              )}

              {breakfast.servicesLink && (
                <Link
                  href={breakfast.servicesLink.href}
                  className="group inline-flex items-center gap-2 self-start rounded-sm text-sm font-medium text-accent-deep underline-offset-4 hover:underline
                    focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  {breakfast.servicesLink.label}
                  <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                    →
                  </span>
                </Link>
              )}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
