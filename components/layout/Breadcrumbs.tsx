import Link from "next/link";

export interface BreadcrumbItem {
  label: string;
  /** Нет href — текущая страница: обычный текст с aria-current */
  href?: string;
}

/**
 * Хлебные крошки всех внутренних страниц. Ссылки считает вызывающая сторона: каталог и страница
 * номера несут в них даты/гостей (withStay), страница услуг — нет, компоненту это знать не нужно.
 */
export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Хлебные крошки" className="text-sm text-foreground/60">
      <ol className="flex flex-wrap items-center gap-2">
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`} className="flex items-center gap-2">
            {index > 0 && <span aria-hidden>→</span>}
            {item.href ? (
              <Link
                href={item.href}
                className="hover:text-accent transition rounded-sm
                  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-foreground">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
