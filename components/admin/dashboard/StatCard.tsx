import Link from "next/link";

const cardClass = "bg-card rounded-2xl shadow-sm p-5 flex flex-col gap-1";

export function StatCard({
  label,
  value,
  hint,
  href,
  children,
}: {
  label: string;
  value: string | number;
  hint?: string;
  /** Карточка ведёт в список, где эти брони можно разобрать */
  href?: string;
  children?: React.ReactNode;
}) {
  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm opacity-60">{label}</p>
        {children}
      </div>
      <p className="text-3xl font-semibold font-heading">{value}</p>
      {hint && <p className="text-xs opacity-50">{hint}</p>}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={`${cardClass} transition hover:shadow-md hover:bg-accent-soft/30`}>
        {content}
      </Link>
    );
  }

  return <div className={cardClass}>{content}</div>;
}
