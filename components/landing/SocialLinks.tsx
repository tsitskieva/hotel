import { siteConfig } from "@/config/site.config";
import { socialIcons } from "@/components/landing/SocialIcons";
import type { HotelSocialLink } from "@/lib/hotelContactLinks";

/**
 * Круглые иконки соцсетей и мессенджеров отеля. Единственное место, где они рисуются:
 * подвал (на тёмном фоне) и мобильное меню (на светлом) передают один и тот же список —
 * hotelSocialLinks() из контактов отеля — и получают одну разметку. Пустой список — ничего не выводится.
 *
 * Круг 40×40 — не меньше кнопки меню в шапке (размер sm общей Button).
 */
const TONE_CLASS = {
  onDark: "border-background/20 text-background/80 hover:border-background/60 hover:text-background",
  onLight: "border-foreground/25 text-foreground/80 hover:border-foreground/60 hover:text-foreground",
} as const;

export function SocialLinks({ tone, links }: { tone: keyof typeof TONE_CLASS; links: HotelSocialLink[] }) {
  const { business } = siteConfig;
  if (links.length === 0) return null;

  return (
    <ul className="flex flex-wrap items-center gap-3">
      {links.map((social) => {
        const Icon = socialIcons[social.label];
        return (
          <li key={social.label}>
            <a
              href={social.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${social.label} — ${business.name} (откроется в новой вкладке)`}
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
