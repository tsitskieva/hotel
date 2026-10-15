import { CoverImage } from "@/components/layout/CoverImage";
import { bindShortWords } from "@/components/landing/typography";
import { AboutAnchorButton } from "@/components/about/AboutAnchorButton";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP_WIDE } from "@/components/about/spacing";
import { LOCATION_ANCHOR, type AboutIntroView } from "@/lib/aboutPage";

/**
 * «О Панораме»: один содержательный блок — текст слева, атмосферное фото справа. Контурная кнопка «Узнать больше»
 * — плавный переход к секции расположения этой же страницы (AboutAnchorButton); секции нет — нет и кнопки
 * (`locationLinkLabel` = null), поэтому якорь никогда не ведёт в пустоту. Смещение цели под шапку задаёт сама
 * секция расположения (`scroll-mt`). Порядок в разметке: заголовок, текст, кнопка, фото — на любой ширине.
 */
export function AboutIntro({ view }: { view: AboutIntroView }) {
  return (
    <section aria-labelledby="about-intro-heading" className={`px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="max-w-[var(--container-width)] mx-auto grid grid-cols-1 gap-6 md:gap-8 lg:grid-cols-2 lg:items-center lg:gap-14">
        <Reveal className="min-w-0">
          <h2
            id="about-intro-heading"
            className="text-3xl md:text-4xl font-semibold leading-[1.15] text-balance break-words"
          >
            {bindShortWords(view.heading)}
          </h2>
          <div className="mt-4 flex max-w-[34rem] flex-col gap-3 leading-relaxed opacity-75">
            {view.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
          {view.locationLinkLabel && <AboutAnchorButton targetId={LOCATION_ANCHOR} label={view.locationLinkLabel} />}
        </Reveal>
        <Reveal delay={0.08} className="min-w-0">
          <div className="relative aspect-[16/10] overflow-hidden rounded-2xl lg:aspect-[16/9]">
            <CoverImage image={view.image} sizes="(min-width: 1280px) 585px, (min-width: 1024px) 48vw, 100vw" />
          </div>
        </Reveal>
      </div>
    </section>
  );
}
