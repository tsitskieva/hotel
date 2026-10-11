"use client";

import type { Ref } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import type { HeaderNavItem } from "@/types";
import { Button } from "@/components/ui/Button";
import { MailIcon, PhoneIcon } from "@/components/layout/ContactIcons";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import { MENU_CLOSE_MS, MENU_EASE, MENU_OPEN_MS, MENU_SHIFT_IN, MENU_SHIFT_OUT } from "@/components/layout/menuMotion";
import { PinIcon } from "@/components/landing/LocationIcons";
import { SocialLinks } from "@/components/landing/SocialLinks";
import { hotelMapUrl, hotelSocialLinks, telHref } from "@/lib/hotelContactLinks";

export const MENU_ID = "site-menu";

interface Props {
  open: boolean;
  items: HeaderNavItem[];
  hrefFor: (item: HeaderNavItem) => string;
  isActive: (item: HeaderNavItem) => boolean;
  ctaHref: string;
  ctaLabel: string;
  ref: Ref<HTMLDivElement>;
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Панель ушла окончательно — после конца анимации закрытия, не в момент нажатия */
  onExitComplete: () => void;
}

type PanelProps = Omit<Props, "open" | "onExitComplete">;

const contactRowClass =
  "flex min-h-11 items-center gap-3 rounded-md text-base font-medium hover:underline underline-offset-4 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * «Связаться с отелем»: телефон, почта, короткий адрес ссылкой на карту и круглые иконки соцсетей.
 * Данные те же, что в подвале (контакты отеля из базы, useHotelContacts); чего у отеля нет — не выводится,
 * нет ничего — нет и блока. Идёт сразу под кнопкой, а не прижат к низу: на повёрнутом телефоне
 * он продолжает список и прокручивается вместе с панелью, не налезая на пункты.
 * Ховер — подчёркивание, а не акцентный цвет: мелкий текст акцентом не красим (см. CLAUDE.md).
 */
function MenuContacts() {
  const { business, header } = siteConfig;
  const contacts = useHotelContacts();
  const phone = contacts.phone.trim();
  const email = contacts.email.trim();
  const street = contacts.address.street.trim();
  const mapUrl = hotelMapUrl(contacts);
  const showAddress = Boolean(street && mapUrl);
  const socials = hotelSocialLinks(contacts);
  const hasSocials = socials.length > 0;

  if (!phone && !email && !showAddress && !hasSocials) return null;

  return (
    <section aria-labelledby="site-menu-contacts" className="mt-8 border-t border-foreground/10 pt-6">
      <p id="site-menu-contacts" className="mb-2 text-xs uppercase tracking-wide text-foreground/70">
        {header.menuContactsHeading}
      </p>

      {(phone || email || showAddress) && (
        <ul>
          {phone && (
            <li>
              <a href={telHref(phone)} aria-label={`Позвонить: ${phone}`} className={contactRowClass}>
                <PhoneIcon className="h-5 w-5 shrink-0 text-foreground/70" />
                <span className="min-w-0">{phone}</span>
              </a>
            </li>
          )}
          {email && (
            <li>
              <a href={`mailto:${email}`} aria-label={`Написать на почту: ${email}`} className={contactRowClass}>
                <MailIcon className="h-5 w-5 shrink-0 text-foreground/70" />
                <span className="min-w-0 break-all">{email}</span>
              </a>
            </li>
          )}
          {showAddress && (
            <li>
              <a
                href={mapUrl ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${street} — ${business.name} на карте (откроется в новой вкладке)`}
                className={contactRowClass}
              >
                <PinIcon className="h-5 w-5 shrink-0 text-foreground/70" />
                <span className="min-w-0">{street}</span>
              </a>
            </li>
          )}
        </ul>
      )}

      {hasSocials && (
        <div className="mt-3">
          <SocialLinks tone="onLight" links={socials} />
        </div>
      )}
    </section>
  );
}

/**
 * Панель мобильного меню: на весь экран, под полосой шапки (та остаётся видимой и несёт
 * кнопку закрытия). Не dialog: кнопка-открыватель лежит вне панели, а aria-modal увёл бы
 * её из дерева скринридера. Управляет панелью Header — здесь только разметка и анимация.
 *
 * Панель не вложена в <header>: у шапки backdrop-blur, а backdrop-filter делает элемент
 * containing block для fixed-потомков, и панель «съёжилась» бы до высоты шапки.
 * z-[45]: выше закреплённой полосы каталога (z-40), ниже шапки (z-50).
 *
 * Анимируются только прозрачность и сдвиг (transform) — не высота и не размеры, чтобы на слабых
 * телефонах не дёргалось. Сдвиг получает внутренний слой, а не сама панель: у панели фон,
 * и при сдвиге всей панели открылась бы полоска страницы у нижнего края. Сдвинутая вверх
 * часть уходит под шапку (она выше по z) и не видна.
 */
function MenuPanel({ items, hrefFor, isActive, ctaHref, ctaLabel, ref, onClick }: PanelProps) {
  const reduced = useReducedMotion();
  /* При «уменьшении движения» панель сразу рождается в конечном состоянии, без кадра прозрачности. */
  /* Уходящая панель ещё в разметке: inert убирает её из Tab и из нажатий, пока она гаснет. */
  const isPresent = useIsPresent();

  const enter = reduced ? { duration: 0 } : { duration: MENU_OPEN_MS / 1000, ease: MENU_EASE };
  const leave = reduced ? { duration: 0 } : { duration: MENU_CLOSE_MS / 1000, ease: MENU_EASE };

  return (
    <motion.div
      id={MENU_ID}
      ref={ref}
      inert={!isPresent}
      onClick={onClick}
      className="fixed inset-0 z-[45] overflow-y-auto overscroll-contain bg-background pt-[var(--header-height)]"
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1, transition: enter }}
      exit={{ opacity: 0, transition: leave }}
    >
      <motion.div
        className="px-6 md:px-12"
        initial={reduced ? false : { y: MENU_SHIFT_IN }}
        animate={{ y: 0, transition: enter }}
        exit={{ y: MENU_SHIFT_OUT, transition: leave }}
      >
        <div className="max-w-[var(--container-width)] mx-auto py-6 md:py-10">
          <div className="md:max-w-md">
            <nav aria-label="Основная навигация">
              <ul className="border-y border-foreground/10 divide-y divide-foreground/10">
                {items.map((item) => {
                  const active = isActive(item);
                  return (
                    <li key={item.label}>
                      <a
                        href={hrefFor(item)}
                        aria-current={active ? "page" : undefined}
                        className={`flex min-h-14 items-center py-3 font-heading text-2xl transition hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                          active ? "text-accent" : ""
                        }`}
                      >
                        <span className="min-w-0 break-words">{item.label}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="mt-8">
              <Button href={ctaHref} emphasis="strong" className="w-full">
                {ctaLabel}
              </Button>
            </div>

            <MenuContacts />
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

export function HeaderMenu({ open, onExitComplete, ...panel }: Props) {
  return (
    <AnimatePresence onExitComplete={onExitComplete}>{open && <MenuPanel key="menu" {...panel} />}</AnimatePresence>
  );
}
