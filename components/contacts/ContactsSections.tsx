import { CoverImage } from "@/components/layout/CoverImage";
import { GuestIcon } from "@/components/guests/GuestIcons";
import { MailIcon, PhoneIcon } from "@/components/layout/ContactIcons";
import { socialPlatformIcons } from "@/components/landing/SocialIcons";
import { howToGetIcons } from "@/components/contacts/ContactsIcons";
import type { ContactsView } from "@/lib/contactsPage";

function SectionHeading({ id, title, description }: { id: string; title: string; description?: string }) {
  return (
    <div className="mb-4 md:mb-5">
      <h2 id={id} className="text-2xl font-semibold leading-tight md:text-3xl">
        {title}
      </h2>
      {description && <p className="mt-1.5 text-sm text-foreground/70 md:text-base">{description}</p>}
    </div>
  );
}

const wrap = "mt-10 scroll-mt-4 md:mt-14";

/**
 * «Как добраться»: до трёх пунктов — способ, короткий текст, необязательное фото. Полный текст виден сразу;
 * пункты не кликабельны (ни стрелок, ни ссылок, ни окон): это справка, а не навигация.
 */
export function ContactsHowToGet({ view }: { view: NonNullable<ContactsView["howToGet"]> }) {
  return (
    <section aria-labelledby="contacts-how-heading" className={wrap}>
      <SectionHeading id="contacts-how-heading" title={view.heading} description={view.intro} />
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-3 lg:gap-4">
        {view.items.map((item) => {
          const Icon = howToGetIcons[item.kind];
          return (
            <li key={item.kind} className="flex min-w-0 items-start gap-4 rounded-2xl border border-foreground/10 bg-card p-4 lg:p-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-deep">
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold leading-snug">{item.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-foreground/75">{item.text}</p>
              </div>
              {item.image && (
                <div className="relative hidden h-24 w-32 shrink-0 overflow-hidden rounded-xl sm:block">
                  <CoverImage image={item.image} sizes="128px" />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const subtleLink =
  "inline-flex min-h-8 items-center gap-2 rounded-md text-sm [overflow-wrap:anywhere] outline-none hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Дополнительные контакты подразделений: визуально второстепенны (без тени, плотнее и тише основных). Каждая
 * строка — свой канал: телефон `tel:`, почта `mailto:`; часы — подпись без ссылки. Нет контактов — секции нет.
 */
export function ContactsDepartments({ view }: { view: NonNullable<ContactsView["departments"]> }) {
  return (
    <section aria-labelledby="contacts-departments-heading" className={wrap}>
      <SectionHeading id="contacts-departments-heading" title={view.heading} description={view.intro} />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
        {view.items.map((item) => (
          <li key={item.id} className="min-w-0 rounded-2xl border border-foreground/10 bg-card/60 p-4">
            <h3 className="font-semibold leading-snug [overflow-wrap:anywhere]">{item.name}</h3>
            <div className="mt-2 flex flex-col text-foreground/80">
              {item.phone && (
                <a href={item.phone.href} className={subtleLink}>
                  <PhoneIcon className="h-4 w-4 shrink-0 text-accent-deep" />
                  <span className="sr-only">Позвонить: </span>
                  {item.phone.value}
                </a>
              )}
              {item.email && (
                <a href={item.email.href} className={subtleLink}>
                  <MailIcon className="h-4 w-4 shrink-0 text-accent-deep" />
                  <span className="sr-only">Написать: </span>
                  {item.email.value}
                </a>
              )}
              {item.hours && (
                <p className="mt-1 flex items-start gap-2 text-sm text-foreground/70">
                  <GuestIcon name="clock" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="[overflow-wrap:anywhere]">{item.hours}</span>
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * «Мы в соцсетях»: страницы отеля из общего списка в порядке владельца — компактные полноценные ссылки «[значок] Название →»
 * (название платформы, без повтора вроде «VK + VK»). Заголовок и подзаголовок — в одной карточке со ссылками: с md в строку
 * (карточка по ширине содержимого, одна сеть выглядит законченно, без огромного контейнера и пустой колонки; сети
 * переносятся при нехватке места), на мобильном — вертикально, ссылки на всю ширину. Пустой список — секции нет.
 */
export function ContactsSocials({ view }: { view: NonNullable<ContactsView["socials"]> }) {
  return (
    <section aria-labelledby="contacts-socials-heading" className={wrap}>
      <div className="flex w-full flex-col gap-4 rounded-2xl border border-foreground/10 bg-card p-5 md:w-fit md:max-w-full md:flex-row md:items-center md:gap-8 md:p-6">
        <div className="min-w-0 md:max-w-[17rem]">
          <h2 id="contacts-socials-heading" className="text-2xl font-semibold leading-tight">
            {view.heading}
          </h2>
          {view.intro && <p className="mt-1.5 text-sm text-foreground/70">{view.intro}</p>}
        </div>
        <ul className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap">
          {view.links.map((link) => {
            const Icon = socialPlatformIcons[link.platform];
            return (
              <li key={link.platform} className="min-w-0 sm:w-auto">
                <a
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-accent/40 px-4 text-sm font-medium text-accent-deep outline-none transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:justify-start"
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="[overflow-wrap:anywhere]">{link.label}</span>
                  <span aria-hidden className="transition-transform duration-200 group-hover:translate-x-0.5">
                    →
                  </span>
                  <span className="sr-only"> (откроется в новой вкладке)</span>
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
