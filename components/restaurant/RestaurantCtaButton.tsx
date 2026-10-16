import { Button } from "@/components/ui/Button";
import type { RestaurantCtaButton as CtaButton } from "@/lib/restaurantPage";
import type { ButtonVariant } from "@/components/ui/Button";

/**
 * Кнопка действия связи («Забронировать стол»). Бронирования на сайте нет: кнопка открывает канал связи, который выбрала
 * студия, — звонок или конкретный мессенджер (lib/restaurantPage.ts, resolveCtaButton). Что произойдёт при нажатии, сказано
 * скринридеру («позвонить по номеру …», «написать в Telegram»), внешняя ссылка открывается в новой вкладке и это тоже сказано.
 */
export function RestaurantCtaButton({ button, variant = "outline", className = "" }: { button: CtaButton; variant?: ButtonVariant; className?: string }) {
  return (
    <Button
      href={button.href}
      variant={variant}
      className={`group gap-3 ${className}`}
      {...(button.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {button.label}
      <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
        →
      </span>
      <span className="sr-only">
        {" "}
        — {button.note}
        {button.external ? " (откроется в новой вкладке)" : ""}
      </span>
    </Button>
  );
}
