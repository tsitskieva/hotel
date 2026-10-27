import { siteConfig } from "@/config/site.config";

/**
 * Пояснение под публичными формами выбора дат: единый текст (`siteConfig.directBooking.formNote`) и оформление для всех страниц.
 * Выводится только внутри `DateCheckPanel` — других мест, где его можно «поставить второй раз», нет; не ссылка и не кнопка.
 * "page" — на светлом фоне страницы, "photo" — на фотографии (белый текст с мягкой тенью поверх затемнения фото).
 */
export function BookingFormNote({ tone = "page" }: { tone?: "page" | "photo" }) {
  return (
    <p
      className={`mt-3 flex items-start gap-2 text-sm leading-snug ${
        tone === "photo" ? "text-white [text-shadow:0_1px_3px_rgb(14_10_7/0.65)]" : "text-foreground/75"
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mt-px h-4 w-4 shrink-0"
        aria-hidden
      >
        <path d="M12 3.5l7 2.5v5.5c0 4-2.9 7.3-7 8.5-4.1-1.2-7-4.5-7-8.5V6l7-2.5Z" />
        <path d="M9.2 12.2l2 2 3.6-3.8" />
      </svg>
      <span className="min-w-0">{siteConfig.directBooking.formNote}</span>
    </p>
  );
}
