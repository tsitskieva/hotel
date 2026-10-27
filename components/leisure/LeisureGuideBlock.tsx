import { CoverImage } from "@/components/layout/CoverImage";
import { FooterPhoneIcon } from "@/components/landing/FooterIcons";
import { socialIcons } from "@/components/landing/SocialIcons";
import { leisureFactIcons } from "@/components/leisure/LeisureIcons";
import { Button } from "@/components/ui/Button";
import { LEISURE_FACT_LABELS } from "@/lib/leisureFields";
import type { GuideContacts } from "@/lib/leisureGuide";
import type { LeisureGuideBlock as GuideTexts } from "@/types/leisure";

/**
 * Редакционный блок «Экскурсии с гидом» после карты — одна самостоятельная карточка без окна подробностей и без перехода на
 * другие страницы: надзаголовок, заголовок, короткое описание, компактные факты и прямые действия (позвонить, Telegram,
 * WhatsApp). Тексты и факты — студийный конфиг (config/things-to-do.config.ts), каналы приходят готовыми из общих контактов
 * (lib/leisureGuide.ts): отсутствующий канал не выводится, без каналов панели действий нет. Блок не входит ни в каталог, ни в
 * карту, ни в выбор главной. Мобильный порядок: текст → факты → контакты → фото.
 */
export function LeisureGuideBlock({ guide, contacts }: { guide: GuideTexts; contacts: GuideContacts }) {
  const { phone, messengers } = contacts;
  const hasActions = phone !== null || messengers.length > 0;
  return (
    <section aria-labelledby="leisure-guide-heading" className="mx-auto mt-14 max-w-[var(--container-width)] md:mt-20">
      <div className="grid overflow-hidden rounded-2xl border border-foreground/10 bg-card md:grid-cols-2">
        <div className="flex min-w-0 flex-col justify-center p-6 sm:p-8 lg:p-12">
          <p className="mb-2 text-sm uppercase tracking-wide text-accent-deep">{guide.eyebrow}</p>
          <h2 id="leisure-guide-heading" className="break-words text-2xl font-semibold text-balance md:text-3xl">
            {guide.heading}
          </h2>
          <p className="mt-3 max-w-md break-words leading-relaxed text-foreground/75">{guide.text}</p>

          {guide.facts.length > 0 && (
            <dl className="mt-6 flex flex-col gap-4">
              {guide.facts.map((fact) => {
                const Icon = leisureFactIcons[fact.type];
                return (
                  <div key={fact.type} className="flex min-w-0 items-start gap-3">
                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                    <div className="min-w-0">
                      <dt className="text-xs uppercase tracking-wide text-foreground/60">{LEISURE_FACT_LABELS[fact.type]}</dt>
                      <dd className="mt-0.5 break-words text-[15px] leading-snug">{fact.text}</dd>
                    </div>
                  </div>
                );
              })}
            </dl>
          )}

          {guide.note && <p className="mt-4 max-w-md break-words text-sm leading-relaxed text-foreground/70">{guide.note}</p>}

          {hasActions && (
            <div role="group" aria-label={guide.contact.groupLabel} className="mt-7 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6">
              {phone && (
                <Button href={phone.href} aria-label={`${guide.contact.callLabel}: ${phone.value}`} className="w-full gap-2.5 sm:w-auto">
                  <FooterPhoneIcon className="h-[18px] w-[18px]" />
                  {guide.contact.callLabel}
                </Button>
              )}
              {messengers.length > 0 && (
                <ul className="flex flex-wrap gap-x-6 gap-y-1">
                  {messengers.map((messenger) => {
                    const Icon = socialIcons[messenger.label];
                    return (
                      <li key={messenger.key}>
                        <a
                          href={messenger.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${messenger.label} (${guide.contact.newTabHint})`}
                          className="inline-flex min-h-11 items-center gap-2 text-[15px] font-medium text-foreground/80 underline-offset-4 transition hover:text-accent-deep hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          {Icon && <Icon className="h-[18px] w-[18px] text-accent" />}
                          {messenger.label}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
        <div className="relative aspect-[16/10] md:aspect-auto md:min-h-[18rem]">
          <CoverImage image={guide.image} sizes="(min-width: 768px) 50vw, 100vw" />
        </div>
      </div>
    </section>
  );
}
