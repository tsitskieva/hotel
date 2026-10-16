import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { CoverImage } from "@/components/layout/CoverImage";
import { ExpandedGallery } from "@/components/services/ExpandedGallery";
import { ArrowRightIcon, serviceFactIcons } from "@/components/services/ServiceIcons";
import { Button } from "@/components/ui/Button";
import type { ExpandedServicePage } from "@/lib/expandedServices";
import type { KeyServiceFact } from "@/lib/showcase";

/**
 * Страница расширенной услуги (C8) — один фиксированный шаблон для SPA, конференц-зала и любой
 * крупной услуги: хлебные крошки → первый экран → «Об услуге» → пункты → галерея → «Полезно знать» →
 * «Связаться с отелем». Последние три необязательны: нет данных — нет секции целиком, без пустого
 * заголовка и отступа (вертикальный отступ у каждой секции только сверху, нижний держит страница).
 * Своих секций, их порядка и шаблонов нет. Данные — lib/expandedServices.ts.
 *
 * Ритм: первый экран и «Об услуге» связаны плотно, дальше — умеренные интервалы. Размеры шрифтов:
 * H1 (первый экран) → H2 разделов заметно меньше → названия пунктов ещё меньше; факты и служебный текст —
 * тот же sans, что на остальном сайте. Строки текста ограничены по ширине (читаемая длина), длинное
 * содержимое показывается целиком.
 */

const CONTAINER = "max-w-[var(--container-width)] mx-auto";
/** Отступ сверху секции: нижний держит страница (<main>) */
const SECTION_TOP = "px-6 md:px-12 pt-10 md:pt-14";
const H2 = "text-2xl md:text-[1.9rem] font-semibold leading-tight text-balance break-words";
const FACT_LIST = "grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2";

/** Системный текст финальной плашки (не настраивается владельцем) */
const CTA_TEXT = {
  heading: "Хотите воспользоваться услугой?",
  text: "Свяжитесь с отелем — подскажем доступное время и условия посещения.",
};

export function ExpandedServiceView({
  page,
  servicesTitle,
  contact,
}: {
  page: ExpandedServicePage;
  /** Подпись «Услуги» в хлебных крошках — заголовок страницы услуг */
  servicesTitle: string;
  /** Глобальная кнопка связи — та же, что в окне подробностей услуг; null — страницы, куда она ведёт, нет, кнопки нет */
  contact: { label: string; href: string } | null;
}) {
  return (
    <>
      <Hero page={page} servicesTitle={servicesTitle} />
      <About about={page.about} />
      <Features features={page.features} />
      {page.gallery.length > 0 && (
        <section aria-label={`Фотографии: ${page.title}`} className={SECTION_TOP}>
          <div className={CONTAINER}>
            <ExpandedGallery photos={page.gallery} label={`Фотографии: ${page.title}`} />
          </div>
        </section>
      )}
      {page.info && <UsefulInfo info={page.info} />}
      {page.cta === "contact" && contact && <ContactPlate contact={contact} />}
    </>
  );
}

/**
 * Первый экран — одна плотная композиция текст/фото. На телефоне и планшете: фото → крошки →
 * надзаголовок → H1 → вводный текст → факты (порядок разметки тот же). С lg — текст слева, фото справа
 * на всю высоту текстовой колонки (колонка 5:6, чтобы H1 уложился примерно в две строки). Фото — LCP
 * страницы: грузится сразу и без анимации появления
 */
function Hero({ page, servicesTitle }: { page: ExpandedServicePage; servicesTitle: string }) {
  return (
    <div className="px-6 md:px-12 pt-4 md:pt-8">
      <section
        aria-labelledby="service-page-heading"
        className={`${CONTAINER} grid grid-cols-1 gap-x-10 gap-y-4 md:gap-y-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr] xl:gap-x-14`}
      >
        <div className="relative aspect-[3/2] overflow-hidden rounded-2xl md:aspect-[16/9] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:aspect-auto lg:min-h-[20rem]">
          <CoverImage image={page.heroImage} eager sizes="(min-width: 1280px) 640px, (min-width: 1024px) 52vw, 100vw" />
        </div>
        {/* Крошки в одну строку, пока помещаются; длинное название переносится и не раздувает страницу */}
        <div className="min-w-0 lg:col-start-1 lg:row-start-1 [&_li]:min-w-0 [&_ol]:gap-x-2 [&_ol]:gap-y-0.5 [&_span]:break-words [&_nav]:text-[0.8125rem]">
          <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: servicesTitle, href: "/services" }, { label: page.title }]} />
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-2 lg:self-center">
          {page.label && <p className="mb-2 break-words text-xs uppercase tracking-wide text-accent-deep md:text-sm">{page.label}</p>}
          <h1
            id="service-page-heading"
            className="text-[1.9rem] font-semibold leading-[1.12] text-balance break-words hyphens-auto sm:text-4xl lg:text-[2.1rem] xl:text-[2.6rem]"
          >
            {page.title}
          </h1>
          <p className="mt-3 max-w-[34rem] whitespace-pre-line break-words text-base leading-relaxed opacity-75 md:text-[1.0625rem]">{page.intro}</p>
          {page.facts.length > 0 && <FactList facts={page.facts} className={`mt-5 ${FACT_LIST}`} />}
        </div>
      </section>
    </div>
  );
}

/**
 * «Об услуге» — спокойная полоса на всю ширину сразу под первым экраном. С фото — текст и фото в две
 * колонки (фото тянется по высоте текста, но не выше предела); без фото — одна колонка текста без пустой
 * половины. Абзацы — по пустой строке; длина строки ограничена, длинное содержимое показывается целиком
 */
function About({ about }: { about: ExpandedServicePage["about"] }) {
  const paragraphs = about.text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== "");
  return (
    <section aria-labelledby="service-about-heading" className="mt-8 bg-accent-soft/35 px-6 py-8 md:mt-12 md:px-12 md:py-10">
      <div className={`${CONTAINER} grid grid-cols-1 gap-6 lg:gap-12 ${about.image ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]" : ""}`}>
        <div className="min-w-0 max-w-[40rem] lg:self-center">
          <h2 id="service-about-heading" className={H2}>
            {about.heading}
          </h2>
          <div className="mt-3 flex flex-col gap-3 text-base leading-relaxed opacity-80">
            {paragraphs.map((paragraph, index) => (
              <p key={index} className="whitespace-pre-line break-words">
                {paragraph}
              </p>
            ))}
          </div>
        </div>
        {about.image && (
          <div className="relative aspect-[16/10] overflow-hidden rounded-2xl lg:aspect-auto lg:min-h-[13rem] lg:max-h-[24rem] lg:self-stretch">
            <CoverImage image={about.image} sizes="(min-width: 1280px) 520px, (min-width: 1024px) 44vw, 100vw" />
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Пункты: на lg 2 → 2 колонки, 3 → 3, 4 → 2×2, 5–6 → 3 колонки с переносом; на планшете по две, на
 * телефоне одна. Карточка — фото 16:10 → название → описание → необязательный короткий факт (в двух
 * колонках на lg фото стоит слева от текста, порядок чтения тот же); высота текста не фиксируется,
 * карточки ряда выравниваются по самой высокой
 */
function Features({ features }: { features: ExpandedServicePage["features"] }) {
  const count = features.items.length;
  const wide = count === 2 || count === 4;
  return (
    <section aria-labelledby="service-features-heading" className="px-6 pt-10 md:px-12 md:pt-14">
      <div className={CONTAINER}>
        <h2 id="service-features-heading" className={`${H2} max-w-3xl`}>
          {features.heading}
        </h2>
        <ul className={`mt-5 grid grid-cols-1 gap-4 md:mt-6 md:grid-cols-2 md:gap-5 ${wide ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
          {features.items.map((feature, index) => (
            <li key={index} className={`flex min-w-0 flex-col overflow-hidden rounded-2xl bg-card shadow-sm ${wide ? "lg:flex-row" : ""}`}>
              {/* Широкие карточки (2 и 4 пункта, две колонки): на lg фото слева, чтобы карточка не вытягивалась в
                  высоту; фото 16:10 до lg и во всех трёхколоночных сетках */}
              <div className={`relative aspect-[16/10] ${wide ? "lg:aspect-auto lg:min-h-[11rem] lg:w-[44%] lg:shrink-0" : ""}`}>
                <CoverImage image={feature.image} sizes={wide ? "(min-width: 1024px) 26vw, (min-width: 768px) 46vw, 100vw" : "(min-width: 1024px) 31vw, (min-width: 768px) 46vw, 100vw"} />
              </div>
              <div className={`flex flex-1 flex-col gap-2 p-5 ${wide ? "lg:justify-center" : ""}`}>
                <h3 className="text-lg font-semibold leading-snug text-balance break-words md:text-xl">{feature.title}</h3>
                <p className="whitespace-pre-line break-words text-[0.9375rem] leading-relaxed opacity-75">{feature.description}</p>
                {feature.fact && (
                  <p className="mt-auto self-start rounded-full bg-accent-soft px-3 py-1 text-sm font-medium text-accent-deep break-words">{feature.fact}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function UsefulInfo({ info }: { info: NonNullable<ExpandedServicePage["info"]> }) {
  return (
    <section aria-labelledby="service-info-heading" className={SECTION_TOP}>
      <div className={`${CONTAINER} rounded-2xl bg-accent-soft/45 px-5 py-5 md:px-8 md:py-7`}>
        <h2 id="service-info-heading" className="text-xl font-semibold leading-tight text-balance break-words md:text-2xl">
          {info.heading}
        </h2>
        <FactList facts={info.facts} className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3" />
      </div>
    </section>
  );
}

/**
 * Финальная плашка вместо одинокой кнопки — системная подача действия «Связаться с отелем» (тексты и
 * адрес — общие, у услуги своих нет). Светлая, без фото; высоту задают отступы и текст, не жёсткое
 * значение. Нет действия — плашки нет вовсе
 */
function ContactPlate({ contact }: { contact: { label: string; href: string } }) {
  return (
    <section aria-labelledby="service-cta-heading" className={SECTION_TOP}>
      <div
        className={`${CONTAINER} flex flex-col gap-5 rounded-3xl bg-accent-soft px-6 py-7 md:flex-row md:items-center md:justify-between md:gap-10 md:px-12 md:py-14`}
      >
        <div className="min-w-0 max-w-xl">
          <h2 id="service-cta-heading" className="text-xl font-semibold leading-tight text-balance md:text-[1.75rem]">
            {CTA_TEXT.heading}
          </h2>
          <p className="mt-3 text-base leading-relaxed opacity-80 md:text-[1.0625rem]">{CTA_TEXT.text}</p>
        </div>
        <Button href={contact.href} className="w-full shrink-0 md:w-auto">
          {contact.label}
          <ArrowRightIcon className="h-[18px] w-[18px]" />
        </Button>
      </div>
    </section>
  );
}

/** Факты: иконка типа, подпись типа и значение — как в окне подробностей услуги; компактно */
function FactList({ facts, className }: { facts: KeyServiceFact[]; className: string }) {
  return (
    <ul className={className}>
      {facts.map((fact) => {
        const Icon = serviceFactIcons[fact.icon];
        return (
          <li key={fact.key} className="flex min-w-0 items-start gap-2.5">
            <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 text-accent-deep" aria-hidden />
            <div className="min-w-0">
              <p className="text-[0.6875rem] uppercase leading-tight tracking-wide opacity-60">{fact.label}</p>
              <p className={`mt-0.5 break-words text-sm leading-snug ${fact.key === "price" ? "font-semibold" : ""}`}>{fact.value}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
