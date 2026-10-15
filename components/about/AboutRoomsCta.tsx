import { Button } from "@/components/ui/Button";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP } from "@/components/about/spacing";

interface Props {
  heading: string;
  text: string;
  button: { label: string; href: string };
}

/**
 * Финальный переход к выбору номера — спокойная кремовая полоса без фото и баннерной высоты: заголовок,
 * одна строка текста и одна кнопка, которая ведёт на каталог. Единственное главное действие страницы.
 */
export function AboutRoomsCta({ heading, text, button }: Props) {
  return (
    <section aria-labelledby="about-cta-heading" className={`px-6 md:px-12 ${SECTION_GAP}`}>
      <Reveal className="max-w-[var(--container-width)] mx-auto flex flex-col gap-5 rounded-2xl bg-accent-soft/50 px-6 py-6 md:flex-row md:items-center md:justify-between md:gap-8 md:px-10 md:py-8">
        <div className="min-w-0">
          <h2 id="about-cta-heading" className="text-2xl md:text-3xl font-semibold text-balance">
            {heading}
          </h2>
          <p className="mt-2 max-w-xl leading-relaxed text-foreground/75">{text}</p>
        </div>
        <Button href={button.href} className="group gap-3 self-start md:self-auto md:shrink-0">
          {button.label}
          <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
            →
          </span>
        </Button>
      </Reveal>
    </section>
  );
}
