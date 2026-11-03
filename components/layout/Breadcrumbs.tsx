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
export function Breadcrumbs({
  items,
  tone = "default",
  separator = "arrow",
}: {
  items: BreadcrumbItem[];
  tone?: "default" | "onPhoto";
  /** Разделитель: стрелка у всех страниц, слэш — у плашки PageHero */
  separator?: "arrow" | "slash";
}) {
  // onPhoto — белые крошки на затемнённом фото плашки (PageHero)
  const onPhoto = tone === "onPhoto";
  return (
    <nav aria-label="Хлебные крошки" className={`text-sm ${onPhoto ? "text-white/90" : "text-foreground/60"}`}>
      <ol className="flex flex-wrap items-center gap-2">
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-2">
            {index > 0 && <span aria-hidden>{separator === "slash" ? "/" : "→"}</span>}
            {item.href ? (
              <Link
                href={item.href}
                className={`transition rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  onPhoto ? "hover:text-white focus-visible:outline-white" : "hover:text-accent focus-visible:outline-accent"
                }`}
              >
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className={`min-w-0 hyphens-auto break-words ${onPhoto ? "text-white" : "text-foreground"}`}>
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
