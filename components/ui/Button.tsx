import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/**
 * Единственная кнопка сайта. До неё акцентные кнопки набирались руками в каждом файле,
 * и на главной оказалось пять разных высот (40, 44, 48, 50, 52) — разнобой, который
 * не читается как иерархия, а выглядит как небрежность.
 *
 * Размеров два и ровно два:
 * - sm (40px) — плотное окружение: шапка, кнопка внутри карточки в сетке, инлайн-действие
 *   в уведомлении. Здесь важнее не занимать место, чем быть заметной;
 * - md (48px) — всё остальное, включая главные CTA и сабмиты форм.
 *
 * Третьей ступени нет намеренно: 48 и 52 различаются на 4px и как иерархия не читаются.
 * Заметность главного CTA держится на ширине (в формах они во всю колонку) и цвете.
 *
 * Высота задана через min-h, а не h: у кнопки во всю ширину на узком экране подпись
 * переносится на две строки, и фиксированная высота обрезала бы текст.
 *
 * Тег выбирается по href, а не пропом: внутренний путь — next/link (клиентская навигация),
 * внешний адрес, tel: и mailto: — обычный <a>, без href — <button>. Вызывающей стороне
 * не нужно знать это правило, достаточно передать адрес.
 */

export type ButtonSize = "sm" | "md";
export type ButtonVariant = "accent" | "outline" | "inverse";
/**
 * Плотность подписи. "strong" — главное действие шага воронки: проверка дат, переход
 * к заявке, отправка заявки. Белый текст 16px на плотной заливке при обычном весе
 * читается легковеснее, чем это действие заслуживает; разница видна особенно на узком
 * экране, где подпись занимает бóльшую долю кнопки.
 *
 * Это единственная роль, которой разрешено отличаться по весу, и живёт она пропом,
 * а не классом в вызове: иначе начертание снова расползётся по файлам, с чего всё и началось.
 */
export type ButtonEmphasis = "normal" | "strong";

const baseClass =
  "inline-flex items-center justify-center gap-2 rounded-xl text-center " +
  "transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60";

const emphasisClass: Record<ButtonEmphasis, string> = {
  normal: "font-medium",
  strong: "font-semibold",
};

const sizeClass: Record<ButtonSize, string> = {
  sm: "min-h-10 px-5 py-2 text-sm",
  md: "min-h-12 px-6 py-2.5 text-base",
};

const variantClass: Record<ButtonVariant, string> = {
  accent: "bg-accent text-white hover:brightness-110 focus-visible:outline-accent",
  outline: "border border-accent/40 text-accent hover:bg-accent-soft/60 focus-visible:outline-accent",
  // Светлая кнопка на тёмной заливке — блок CTA на странице услуг
  inverse: "bg-card text-accent-deep hover:bg-background focus-visible:outline-background",
};

/**
 * Какое CSS-свойство задаёт утилита Tailwind. Ключ включает вариантный префикс
 * (`hover:`, `focus-visible:`, `lg:`), потому что конфликтуют только утилиты с одинаковым
 * префиксом: `px-6` и `lg:px-11` живут в разных медиазапросах и спорить не могут.
 *
 * Список покрывает ровно те свойства, которые задаёт сама кнопка. Незнакомая утилита
 * возвращает null и просто добавляется к классу — как `w-full`, `mt-5` или `shrink-0`.
 */
function utilityKey(cls: string): string | null {
  const split = cls.lastIndexOf(":");
  const prefix = split === -1 ? "" : cls.slice(0, split + 1);
  const name = cls.slice(split + 1);

  const prop = (() => {
    if (/^(inline-flex|flex|block|inline-block|inline|grid|inline-grid)$/.test(name)) return "display";
    if (/^items-/.test(name)) return "align-items";
    if (/^justify-/.test(name)) return "justify-content";
    if (/^gap(-x|-y)?-/.test(name)) return "gap";
    if (/^rounded(-|$)/.test(name)) return "border-radius";
    if (/^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/.test(name))
      return "font-weight";
    if (/^min-h-/.test(name)) return "min-height";
    if (/^h-/.test(name)) return "height";
    if (/^p-/.test(name)) return "padding";
    if (/^px-/.test(name)) return "padding-x";
    if (/^py-/.test(name)) return "padding-y";
    if (/^text-(xs|sm|base|lg|[2-9]?xl)$/.test(name)) return "font-size";
    if (/^text-(left|center|right|justify|start|end)$/.test(name)) return "text-align";
    if (/^text-/.test(name)) return "color";
    if (/^bg-/.test(name)) return "background";
    if (name === "border" || /^border-(\d|\[)/.test(name)) return "border-width";
    if (/^border-/.test(name)) return "border-color";
    if (/^outline-offset-/.test(name)) return "outline-offset";
    if (name === "outline" || /^outline-(\d|\[)/.test(name)) return "outline-width";
    if (/^outline-/.test(name)) return "outline-color";
    if (/^opacity-/.test(name)) return "opacity";
    if (/^cursor-/.test(name)) return "cursor";
    if (/^transition(-|$)/.test(name)) return "transition";
    return null;
  })();

  return prop === null ? null : prefix + prop;
}

/** p-* перекрывает и px-*, и py-*: иначе `p-4` из вызова уживался бы с собственным px кнопки. */
function keysCoveredBy(key: string): string[] {
  const split = key.lastIndexOf(":");
  const prefix = split === -1 ? "" : key.slice(0, split + 1);
  const prop = key.slice(split + 1);
  if (prop === "padding") return [key, `${prefix}padding-x`, `${prefix}padding-y`];
  return [key];
}

/**
 * Класс из вызова всегда побеждает собственный класс кнопки, задающий то же свойство.
 *
 * Без этого победитель определялся порядком утилит в сгенерированном CSS, а не тем, что
 * написано в вызове: `gap-3` рядом с базовым `gap-2` срабатывал случайно, и зазор в
 * кнопках со стрелкой молча ужался с 12px до 8px. Классы с одинаковой специфичностью
 * так и работают — поэтому спор решается здесь, а не надеждой на порядок в файле.
 */
function mergeClasses(owned: string, className?: string): string {
  const extra = (className ?? "").split(/\s+/).filter(Boolean);
  if (extra.length === 0) return owned;

  const overridden = new Set<string>();
  for (const cls of extra) {
    const key = utilityKey(cls);
    if (key) for (const covered of keysCoveredBy(key)) overridden.add(covered);
  }

  const kept = owned
    .split(/\s+/)
    .filter(Boolean)
    .filter((cls) => {
      const key = utilityKey(cls);
      return key === null || !overridden.has(key);
    });

  return [...kept, ...extra].join(" ");
}

function classesFor(
  size: ButtonSize,
  variant: ButtonVariant,
  emphasis: ButtonEmphasis,
  className?: string
) {
  return mergeClasses(
    [baseClass, sizeClass[size], variantClass[variant], emphasisClass[emphasis]].join(" "),
    className
  );
}

/**
 * Внутренний путь ведём через next/link; всё остальное (http, tel:, mailto:, #якорь) — обычной ссылкой.
 * PDF документов (/documents/…/pdf) и ручки (/api/…) — тоже обычной ссылкой: это не страницы приложения, клиентская
 * навигация и предзагрузка к ним не нужны.
 */
function isInternal(href: string) {
  return href.startsWith("/") && !href.startsWith("/api/") && !/^\/documents\/.*\/pdf(\?|$)/.test(href);
}

interface StyleProps {
  size?: ButtonSize;
  variant?: ButtonVariant;
  emphasis?: ButtonEmphasis;
  className?: string;
  children: ReactNode;
}

/* ComponentProps, а не ComponentPropsWithoutRef: в React 19 ref — обычный проп,
   и раскрывающая кнопка контактов передаёт его напрямую. */
type AnchorProps = StyleProps &
  Omit<ComponentProps<"a">, "className" | "children"> & { href: string };

type NativeProps = StyleProps &
  Omit<ComponentProps<"button">, "className" | "children"> & { href?: undefined };

export type ButtonProps = AnchorProps | NativeProps;

export function Button({
  size = "md",
  variant = "accent",
  emphasis = "normal",
  className,
  children,
  ...rest
}: ButtonProps) {
  const classes = classesFor(size, variant, emphasis, className);

  if (rest.href !== undefined) {
    const { href, ...anchorProps } = rest;
    return isInternal(href) ? (
      <Link href={href} className={classes} {...anchorProps}>
        {children}
      </Link>
    ) : (
      <a href={href} className={classes} {...anchorProps}>
        {children}
      </a>
    );
  }

  const { type = "button", ...buttonProps } = rest;
  return (
    <button type={type} className={classes} {...buttonProps}>
      {children}
    </button>
  );
}
