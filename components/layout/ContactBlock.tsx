"use client";

import { motion } from "motion/react";
import { Button } from "@/components/ui/Button";
import { FooterPhoneIcon } from "@/components/landing/FooterIcons";
import { SupportIcon } from "@/components/rooms-catalog/CatalogIcons";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { socialIcons } from "@/components/landing/SocialIcons";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import { resolveDepartmentChannels, type ResolvedDepartmentChannels } from "@/lib/departmentChannels";
import type { ContactBlockTexts } from "@/types";

/** Что блок выводит: телефон (или нет) и мессенджеры для личного обращения; соцсети отеля сюда не входят */
export type ContactBlockChannels = Pick<ResolvedDepartmentChannels, "phone" | "messengers">;

const CALL_LABEL = "Позвонить";
const NEW_TAB_HINT = "откроется в новой вкладке";

interface Props extends ContactBlockTexts {
  channels: ContactBlockChannels;
  /** Внешний отступ: его задаёт страница, блок собственных внешних отступов не имеет */
  className?: string;
  /** id заголовка для aria-labelledby; меняется, только если на странице два таких блока */
  headingId?: string;
  /** Страница уже держит боковые поля и контейнер (каталог /rooms): блок без собственных полей и ограничения ширины */
  bare?: boolean;
}

/**
 * Общий блок «не нашли ответ — свяжитесь с отелем»: один дизайн и поведение на всех страницах, меняются только тексты и источник
 * каналов. Подложка, наушники, типографика и отступы — как у блока «Не нашли нужную услугу?» на /services; новое — устройство
 * контактной части: сразу видимая кнопка «Позвонить» и вторичные Telegram и WhatsApp (без раскрывающейся панели, QR, копирования
 * и показа номеров и @имён). Звонок и мессенджеры — настоящие ссылки; мессенджеры открываются в новой вкладке, и это сказано
 * скринридеру. Канала нет — его нет и в разметке; каналов нет вовсе — блока нет (подпись без действий ничего не даёт).
 *
 * С lg текст слева, действия справа (колонка ≈ 20 rem); ниже lg действия переходят под текст, на телефоне — друг под другом:
 * звонок, затем мессенджеры в одну строку. Каналы приходят готовыми (lib/departmentChannels.ts), блок их не выдумывает.
 */
export function ContactBlock({ heading, description, channels, className = "", headingId = "contact-block-heading", bare = false }: Props) {
  const { phone, messengers } = channels;
  if (!phone && messengers.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className={`${bare ? "" : "px-6 md:px-12"} ${className}`}>
      <motion.div
        variants={fadeUpVariants}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.4 }}
        className={`${bare ? "" : "mx-auto max-w-[var(--container-width)]"} flex flex-col gap-5 rounded-2xl bg-accent-soft/45 px-5 py-6 md:px-8 md:py-7 lg:flex-row lg:items-center lg:gap-8`}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-5 md:flex-row md:items-center md:gap-6 lg:gap-8">
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-card text-accent">
            <SupportIcon className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <h2 id={headingId} className="break-words text-2xl font-semibold leading-tight text-balance md:text-3xl">
              {heading}
            </h2>
            <p className="mt-2 max-w-[620px] break-words text-base leading-snug opacity-75 md:text-lg md:leading-snug">{description}</p>
          </div>
        </div>

        <div className="flex w-full shrink-0 flex-col gap-3 lg:w-80">
          {phone && (
            <Button href={phone.href} aria-label={`${CALL_LABEL}: ${phone.value}`} className="w-full gap-2.5">
              <FooterPhoneIcon className="h-[18px] w-[18px]" />
              {CALL_LABEL}
            </Button>
          )}
          {messengers.length > 0 && (
            <ul className="flex gap-3">
              {messengers.map((messenger) => {
                const Icon = socialIcons[messenger.label];
                return (
                  <li key={messenger.key} className="min-w-0 flex-1">
                    <Button
                      href={messenger.href}
                      variant="outline"
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${messenger.label} (${NEW_TAB_HINT})`}
                      className="w-full gap-2 px-3 text-foreground"
                    >
                      {Icon && <Icon className="h-[18px] w-[18px] shrink-0 text-accent" />}
                      {messenger.label}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </motion.div>
    </section>
  );
}

/**
 * Блок с основными контактами отеля (телефон и мессенджеры из `hotel_contacts`, через тот же разрешитель, что у ресторана, —
 * без привязки к подразделению). Для страниц, у которых своего подразделения нет: /about, /services, /guests, расширенная услуга.
 */
export function HotelContactBlock(props: ContactBlockTexts & { className?: string; headingId?: string; bare?: boolean }) {
  const contacts = useHotelContacts();
  return <ContactBlock {...props} channels={resolveDepartmentChannels({ status: "not_assigned" }, contacts)} />;
}
