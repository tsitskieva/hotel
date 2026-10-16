import { CoverImage } from "@/components/layout/CoverImage";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { ContactsMainCards } from "@/components/contacts/ContactsMainCards";
import type { ContactsMainView } from "@/lib/contactsPage";
import type { ImageAsset } from "@/types";

/**
 * Первый экран /contacts: крошки, H1, вступление и основные контакты — всё доступно сразу, без прокрутки до
 * карты. С md справа фото, мягко уходящее в фон страницы градиентом цвета фона (контраст текста не зависит от
 * снимка), карточки контактов ложатся поверх нижней кромки фото. На мобильном фото нет вовсе: заголовок,
 * вступление и контакты. Нет ни одного основного контакта — карточек нет, остаются заголовок и вступление.
 */
export function ContactsHero({
  heading,
  intro,
  image,
  crumbLabel,
  main,
  hasMain,
  routeLabel,
}: {
  heading: string;
  intro: string;
  image?: ImageAsset;
  crumbLabel: string;
  main: ContactsMainView;
  hasMain: boolean;
  /** Подпись внешнего маршрута для карточки адреса, когда карты нет */
  routeLabel: string;
}) {
  return (
    <section aria-labelledby="contacts-heading">
      <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />
      <div className="relative mt-4 md:mt-6">
        {image && (
          <div className="absolute right-0 top-0 hidden h-[17rem] w-[64%] overflow-hidden rounded-3xl md:block lg:w-[58%]">
            {/* Не первый экран на мобильном, поэтому не eager: на узком экране блок скрыт и файл не грузится */}
            <CoverImage image={image} sizes="(min-width: 1280px) 740px, 64vw" />
            <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-background from-0% via-background/55 via-30% to-transparent" />
          </div>
        )}
        <div className="relative z-10 max-w-[34rem] md:min-h-[12rem] md:pt-6 lg:max-w-[40rem]">
          <h1 id="contacts-heading" className="text-3xl font-semibold leading-[1.1] text-balance break-words md:text-5xl">
            {heading}
          </h1>
          <p className="mt-3 max-w-[34rem] text-base leading-relaxed text-foreground/80 md:mt-4 md:text-lg">{intro}</p>
        </div>
        {hasMain && (
          <div className="relative z-10 mt-6 md:mt-8">
            <ContactsMainCards main={main} routeLabel={routeLabel} />
          </div>
        )}
      </div>
    </section>
  );
}
