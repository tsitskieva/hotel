import Link from "next/link";

/** Вкладки раздела «Чем заняться»: каталог объектов и выбор объектов для главной */
const TABS = [
  { key: "catalog", label: "Каталог", href: "/admin/leisure" },
  { key: "home", label: "На главной", href: "/admin/leisure/home" },
] as const;

export function LeisureTabs({ current }: { current: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Разделы «Чем заняться»">
      <ul className="flex flex-wrap gap-1 border-b border-black/10">
        {TABS.map((tab) => {
          const active = tab.key === current;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`-mb-px inline-flex min-h-10 items-center border-b-2 px-4 text-sm transition ${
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
