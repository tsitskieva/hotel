import { CoverImage } from "@/components/layout/CoverImage";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP_WIDE } from "@/components/restaurant/spacing";
import type { RestaurantView } from "@/lib/restaurantPage";

/**
 * «О ресторане»: одно атмосферное фото и содержательный текст на один–два абзаца — редакционная композиция без россыпи
 * мелких карточек. С lg фото слева, текст справа; ниже — фото над текстом. Нет фото — текст в одной колонке нормальной длины.
 */
export function RestaurantAbout({ about }: { about: NonNullable<RestaurantView["about"]> }) {
  return (
    <section aria-labelledby="restaurant-about-heading" className={`px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="mx-auto max-w-[var(--container-width)]">
        <Reveal>
          <div className={about.image ? "grid items-center gap-6 md:gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-12" : "max-w-3xl"}>
            {about.image && (
              <div className="relative aspect-[3/2] overflow-hidden rounded-2xl">
                <CoverImage image={about.image} sizes="(min-width: 1280px) 600px, (min-width: 1024px) 50vw, 100vw" />
              </div>
            )}
            <div>
              <p className="mb-3 text-sm uppercase tracking-wide text-accent-deep">{about.eyebrow}</p>
              <h2 id="restaurant-about-heading" className="text-3xl font-semibold leading-tight text-balance md:text-4xl">
                {about.heading}
              </h2>
              <div className="mt-4 flex flex-col gap-3 text-base leading-relaxed opacity-80 md:mt-5 md:text-lg">
                {about.paragraphs.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
