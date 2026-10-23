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

/**
 * `labels` — с видимой подписью рядом со значком (подвал: «Telegram» и «Telegram-канал» различаются текстом, а не только
 * подсказкой). Значок в рамке, подпись — ссылка целиком; `ariaLabel` в этом режиме не нужен: имя берётся из видимой подписи.
 * `direction="row"` — подписи в строку с переносом, иначе столбиком.
 */
export function SocialLinks({
  tone,
  links,
  labels = false,
  direction = "column",
}: {
  tone: keyof typeof TONE_CLASS;
  links: SocialButton[];
  labels?: boolean;
  direction?: "row" | "column";
}) {
  if (links.length === 0) return null;

  if (labels) {
    return (
      <ul className={direction === "row" ? "flex flex-wrap gap-x-6 gap-y-3" : "flex flex-col gap-3"}>
        {links.map((social) => {
          const Icon = social.Icon;
          return (
            <li key={social.id}>
              <a
                href={social.href}
                target="_blank"
                rel="noopener noreferrer"
                className="group inline-flex min-h-10 items-center gap-3 rounded-sm text-base text-background/85 transition-colors
                  hover:text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span
                  aria-hidden
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors ${TONE_CLASS[tone]} group-hover:border-background/60 group-hover:text-background`}
                >
                  {Icon ? <Icon className="h-[18px] w-[18px]" /> : <span className="text-xs">{social.label.slice(0, 2)}</span>}
                </span>
                <span className="group-hover:underline underline-offset-4">{social.label}</span>
                <span className="sr-only"> (откроется в новой вкладке)</span>
              </a>
            </li>
          );
        })}
      </ul>
    );
  }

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
