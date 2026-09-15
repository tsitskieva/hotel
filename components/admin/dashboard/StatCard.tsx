export function StatCard({
  label,
  value,
  hint,
  children,
}: {
  label: string;
  value: string | number;
  hint?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="bg-card rounded-2xl shadow-sm p-5 flex flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm opacity-60">{label}</p>
        {children}
      </div>
      <p className="text-3xl font-semibold font-heading">{value}</p>
      {hint && <p className="text-xs opacity-50">{hint}</p>}
    </div>
  );
}
