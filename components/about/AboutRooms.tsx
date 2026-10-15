import { CoverImage } from "@/components/layout/CoverImage";
import { bindShortWords } from "@/components/landing/typography";
import { Button } from "@/components/ui/Button";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP } from "@/components/about/spacing";
import type { AboutRoomsView } from "@/lib/aboutPage";

/**
 * Компактный блок про номера: фото слева, текст справа (с lg), ссылка на каталог. В разметке текст
 * идёт раньше фото на любой ширине — слева фото ставит только визуальный порядок на lg+. Фото
 * горизонтальное и невысокое: блок не занимает экран ради одного абзаца.
 */
export function AboutRooms({ view }: { view: AboutRoomsView }) {
  return (
    <section aria-labelledby="about-rooms-heading" className={`px-6 md:px-12 ${SECTION_GAP}`}>
      <div className="max-w-[var(--container-width)] mx-auto grid grid-cols-1 gap-6 md:gap-8 lg:grid-cols-2 lg:items-center lg:gap-14">
        <Reveal className="min-w-0 lg:order-2">
          <h2
            id="about-rooms-heading"
            className="text-3xl md:text-4xl font-semibold leading-[1.15] text-balance break-words"
          >
            {bindShortWords(view.heading)}
          </h2>
          <p className="mt-4 max-w-[34rem] leading-relaxed opacity-75">{view.text}</p>
          <Button href={view.link.href} variant="outline" className="group mt-5 gap-3">
            {view.link.label}
            <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
              →
            </span>
          </Button>
        </Reveal>
        <Reveal delay={0.08} className="min-w-0 lg:order-1">
          <div className="relative aspect-[16/10] overflow-hidden rounded-2xl lg:aspect-[16/9]">
            <CoverImage image={view.image} sizes="(min-width: 1280px) 585px, (min-width: 1024px) 48vw, 100vw" />
          </div>
        </Reveal>
      </div>
    </section>
  );
}
