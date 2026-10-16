import type { ReactElement, SVGProps } from "react";

/**
 * Круглые кнопки мессенджеров, соцсетей и карты отеля в подвале: список собирает подвал — мессенджеры из контактов
 * отеля (hotelMessengerLinks), страницы отеля в соцсетях из общего списка (getHotelSocialLinks) и ссылка на карту.
 * Подпись для скринридера у каждой кнопки своя (личный Telegram и канал отеля различаются). Пустой список — ничего
 * не выводится.
 *
 * Круг 40×40 — не меньше кнопки меню в шапке (размер sm общей Button).
 */
const TONE_CLASS = {
  onDark: "border-background/20 text-background/80 hover:border-background/60 hover:text-background",
  onLight: "border-foreground/25 text-foreground/80 hover:border-foreground/60 hover:text-foreground",
} as const;

export interface SocialButton {
  id: string;
  /** Название — запасной вид кнопки без значка */
  label: string;
  href: string;
  /** Подпись для скринридера; «(откроется в новой вкладке)» добавляется здесь */
  ariaLabel: string;
  Icon?: (props: SVGProps<SVGSVGElement>) => ReactElement;
}

export function SocialLinks({ tone, links }: { tone: keyof typeof TONE_CLASS; links: SocialButton[] }) {
  if (links.length === 0) return null;

  return (
    <ul className="flex flex-wrap items-center gap-3">
      {links.map((social) => {
        const Icon = social.Icon;
        return (
          <li key={social.id}>
            <a
              href={social.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${social.ariaLabel} (откроется в новой вкладке)`}
              className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors
                focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${TONE_CLASS[tone]}`}
            >
              {Icon ? (
                <Icon className="w-[18px] h-[18px]" />
              ) : (
                <span className="text-xs">{social.label.slice(0, 2)}</span>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
