import Link from "next/link";

/**
 * Вкладки раздела «Услуги и удобства». Объединена только навигация: услуги (lib/db/services.ts)
 * и удобства номеров (lib/db/amenities.ts) — разные сущности со своими страницами и данными.
 */
const TABS = [
  { key: "services", label: "Услуги", href: "/admin/services" },
  { key: "amenities", label: "Удобства номеров", href: "/admin/amenities" },
] as const;

export function ServicesAmenitiesTabs({ current }: { current: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Услуги и удобства" className="flex flex-col gap-3">
      <p className="text-sm opacity-60">Услуги и удобства</p>
      <ul className="flex flex-wrap gap-1 border-b border-black/10">
        {TABS.map((tab) => {
          const active = tab.key === current;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`-mb-px inline-flex min-h-11 items-center border-b-2 px-4 text-sm transition ${
                  active ? "border-accent font-medium text-accent-deep" : "border-transparent opacity-70 hover:opacity-100"
                }`}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
