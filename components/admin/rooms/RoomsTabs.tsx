import Link from "next/link";

/**
 * Вкладки раздела «Номера»: категории номеров и общий каталог удобств номеров. Каталог — та же
 * сущность и те же действия, что были в разделе «Услуги и удобства» (lib/db/amenities.ts); поменялось
 * только место в навигации.
 */
const TABS = [
  { key: "categories", label: "Категории", href: "/admin/rooms" },
  { key: "amenities", label: "Удобства номеров", href: "/admin/rooms/amenities" },
] as const;

export function RoomsTabs({ current }: { current: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Разделы «Номеров»">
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
