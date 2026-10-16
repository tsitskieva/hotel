import { PinIcon } from "@/components/landing/LocationIcons";
import { socialIcons } from "@/components/landing/SocialIcons";
import { AddressMapLink } from "@/components/contacts/AddressMapLink";
import { ChatIcon } from "@/components/contacts/ContactsIcons";
import { MailIcon, PhoneIcon } from "@/components/layout/ContactIcons";
import { CONTACT_LABELS, type ContactsMainView } from "@/lib/contactsPage";
import type { ReactNode } from "react";

const focusRing = "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-accent";
const linkReset = "outline-none";

/** `linked` — карточка целиком одна ссылка (телефон, почта): рамка карточки показывает фокус и наведение; у остальных свои элементы */
function Card({ icon, label, children, linked = false }: { icon: ReactNode; label: string; children: ReactNode; linked?: boolean }) {
  return (
    <li
      className={`relative flex min-w-0 items-start gap-4 rounded-2xl border border-foreground/10 bg-card p-4 shadow-sm lg:flex-col lg:gap-3 lg:p-5 ${
        linked ? `transition hover:border-accent/30 ${focusRing}` : ""
      }`}
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-deep lg:h-12 lg:w-12">
        {icon}
      </span>
      <div className="min-w-0 flex-1 lg:w-full">
        <p className="text-sm text-foreground/70">{label}</p>
        {children}
      </div>
    </li>
  );
}

/** Кнопка-вид внутри карточки: сама карточка — одна ссылка (после::inset-0), поэтому кнопка не интерактивна и скрыта от скринридера */
function ActionPill({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="mt-3 hidden min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-accent/40 px-5 py-2 text-sm font-medium text-accent sm:inline-flex"
    >
      {children}
    </span>
  );
}

/**
 * Основные контакты: телефон, почта, мессенджеры, адрес. Нет значения — нет карточки (сборка — lib/contactsPage.ts).
 * Карточка телефона и почты — целиком одна ссылка (`tel:` / `mailto:`) с большой областью нажатия; значения
 * переносятся (`[overflow-wrap:anywhere]`), длинный адрес или почта не распирают сетку. Мессенджеры — строки «Telegram →»,
 * «WhatsApp →»: кликабельна вся строка (наведение, видимый фокус), вложенных ссылок нет. Адрес — текст; под ним небольшая
 * ссылка к карте, а когда карты нет, — внешний маршрут (AddressMapLink); «Построить маршрут» как кнопка — в блоке расположения.
 */
export function ContactsMainCards({ main, routeLabel }: { main: ContactsMainView; routeLabel: string }) {
  const { phone, email, messengers, address } = main;
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] lg:gap-4">
      {phone && (
        <Card linked icon={<PhoneIcon className="h-5 w-5" />} label={CONTACT_LABELS.phone}>
          <a
            href={phone.href}
            className={`${linkReset} mt-0.5 block text-lg font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-2xl`}
          >
            <span className="sr-only">{CONTACT_LABELS.call}: </span>
            {phone.value}
          </a>
          <ActionPill>
            <PhoneIcon className="h-4 w-4" />
            {CONTACT_LABELS.call}
          </ActionPill>
        </Card>
      )}
      {email && (
        <Card linked icon={<MailIcon className="h-5 w-5" />} label={CONTACT_LABELS.email}>
          <a
            href={email.href}
            className={`${linkReset} mt-0.5 block text-lg font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-2xl`}
          >
            <span className="sr-only">{CONTACT_LABELS.write}: </span>
            {email.value}
          </a>
          <ActionPill>
            <MailIcon className="h-4 w-4" />
            {CONTACT_LABELS.write}
          </ActionPill>
        </Card>
      )}
      {messengers.length > 0 && (
        <Card icon={<ChatIcon className="h-5 w-5" />} label={CONTACT_LABELS.messengers}>
          <ul className="mt-1 flex flex-col gap-0.5">
            {messengers.map((link) => {
              const Icon = socialIcons[link.label];
              return (
                <li key={link.key}>
                  {/* Строка целиком — одна ссылка: наведение, видимый фокус, «Название →» читается как переход */}
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group -mx-2 flex min-h-11 items-center gap-2.5 rounded-lg px-2 font-semibold outline-none transition hover:bg-accent-soft/60 hover:text-accent-deep focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                  >
                    {Icon && <Icon className="h-5 w-5 shrink-0 text-accent-deep" />}
                    <span>
                      {link.label}{" "}
                      <span aria-hidden className="inline-block transition-transform duration-200 group-hover:translate-x-0.5">
                        →
                      </span>
                    </span>
                    <span className="sr-only"> (откроется в новой вкладке)</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {address && (
        <Card icon={<PinIcon className="h-5 w-5" />} label={CONTACT_LABELS.address}>
          <p className="mt-0.5 text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{address.line}</p>
          {address.district && <p className="mt-1 text-sm text-foreground/70 [overflow-wrap:anywhere]">{address.district}</p>}
          <AddressMapLink hasMap={main.hasMap} routeUrl={main.routeUrl} routeLabel={routeLabel} />
        </Card>
      )}
    </ul>
  );
}
