"use client";

import { useState, type Ref } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { PhoneIcon } from "@/components/layout/ContactIcons";
import { ChevronIcon } from "@/components/layout/HeaderHotelMenu";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import { MENU_CLOSE_MS, MENU_EASE, MENU_OPEN_MS, MENU_SHIFT_IN, MENU_SHIFT_OUT } from "@/components/layout/menuMotion";
import { socialIcons } from "@/components/landing/SocialIcons";
import { hotelSocialLinks, telHref } from "@/lib/hotelContactLinks";
import type { HeaderNavEntry } from "@/lib/siteNavigation";

export const MENU_ID = "site-menu";

interface Props {
  open: boolean;
  /** Пункты — те же, что в полной шапке (headerNavigation) */
  entries: HeaderNavEntry[];
  isActive: (path: string) => boolean;
  ctaHref: string;
  ctaLabel: string;
  ref: Ref<HTMLDivElement>;
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Панель ушла окончательно — после конца анимации закрытия, не в момент нажатия */
  onExitComplete: () => void;
}

type PanelProps = Omit<Props, "open" | "onExitComplete">;

const itemClass =
  "flex min-h-14 w-full items-center justify-between gap-3 py-3 text-left font-heading text-2xl transition hover:text-accent " +
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent";

const contactRowClass =
  "flex min-h-11 items-center gap-3 rounded-md text-base font-medium hover:underline underline-offset-4 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * «Связаться с отелем»: Telegram, WhatsApp и телефон — контакты отеля из базы (useHotelContacts),
 * те же, что в полной шапке. Чего у отеля нет — не выводится, нет ничего — нет и блока.
 * Ховер — подчёркивание, а не акцентный цвет: мелкий текст акцентом не красим (см. CLAUDE.md).
 */
function MenuContacts() {
  const { business, header } = siteConfig;
  const contacts = useHotelContacts();
  const phone = contacts.phone.trim();
  const messengers = hotelSocialLinks(contacts).filter((link) => link.key !== "vk");
  if (!phone && messengers.length === 0) return null;

  return (
    <section aria-labelledby="site-menu-contacts" className="mt-8">
      <p id="site-menu-contacts" className="mb-2 text-xs uppercase tracking-wide text-foreground/70">
        {header.menuContactsHeading}
      </p>
      <ul>
        {messengers.map((link) => {
          const Icon = socialIcons[link.label];
          return (
            <li key={link.key}>
              <a
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${link.label} — ${business.name} (откроется в новой вкладке)`}
                className={contactRowClass}
              >
                {Icon && <Icon className="h-5 w-5 shrink-0 text-foreground/70" />}
                <span className="min-w-0">{link.label}</span>
              </a>
            </li>
          );
        })}
        {phone && (
          <li>
            <a href={telHref(phone)} aria-label={`Позвонить: ${phone}`} className={contactRowClass}>
              <PhoneIcon className="h-5 w-5 shrink-0 text-foreground/70" />
              <span className="min-w-0">{phone}</span>
            </a>
          </li>
        )}
      </ul>
    </section>
  );
}

/** «Отель» в меню: раскрывающийся список разделов; раскрыт сразу, если открыт один из них */
function MenuGroup({
  entry,
  isActive,
}: {
  entry: Extract<HeaderNavEntry, { kind: "group" }>;
  isActive: (path: string) => boolean;
}) {
  const groupActive = entry.sections.some((section) => isActive(section.path));
  const [expanded, setExpanded] = useState(groupActive);
  const listId = `${MENU_ID}-hotel`;
  return (
    <li>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((current) => !current)}
        className={`${itemClass} ${groupActive ? "text-accent" : ""}`}
      >
        <span className="min-w-0 break-words">
          {entry.label}
          {groupActive && <span className="sr-only"> (текущий раздел)</span>}
        </span>
        <ChevronIcon open={expanded} className="h-6 w-6" />
      </button>
      <ul id={listId} hidden={!expanded} className="pb-3 pl-4">
        {entry.sections.map((section) => {
          const active = isActive(section.path);
          return (
            <li key={section.key}>
              <a
                href={section.path}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-12 items-center text-lg transition hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                  active ? "text-accent font-medium" : "text-foreground/85"
                }`}
              >
                <span className="min-w-0 break-words">{section.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </li>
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
function MenuPanel({ entries, isActive, ctaHref, ctaLabel, ref, onClick }: PanelProps) {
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
                {entries.map((entry) =>
                  entry.kind === "link" ? (
                    <li key={entry.section.key}>
                      <a
                        href={entry.section.path}
                        aria-current={isActive(entry.section.path) ? "page" : undefined}
                        className={`${itemClass} ${isActive(entry.section.path) ? "text-accent" : ""}`}
                      >
                        <span className="min-w-0 break-words">{entry.section.label}</span>
                      </a>
                    </li>
                  ) : (
                    <MenuGroup key="hotel-group" entry={entry} isActive={isActive} />
                  )
                )}
              </ul>
            </nav>

            <MenuContacts />

            <div className="mt-8">
              <Button href={ctaHref} emphasis="strong" className="w-full">
                {ctaLabel}
              </Button>
            </div>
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
