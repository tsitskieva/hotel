import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDate, formatPrice } from "@/components/booking/formatting";
import { CONTACT_TYPE_LABELS, formatTimestampDate } from "@/components/admin/bookings/bookingFormat";
import { GuestsFilterBar } from "@/components/admin/guests/GuestsFilterBar";
import { RepeatGuestBadge } from "@/components/admin/guests/RepeatGuestBadge";
import { requireSession } from "@/lib/auth/requireSession";
import { toISODate } from "@/lib/dates";
import { findGuests } from "@/lib/db/guests";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export default async function AdminGuestsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const params = await searchParams;
  const q = first(params.q).trim().slice(0, 100);
  const repeat = first(params.repeat) === "1";
  const pageNumber = Number.parseInt(first(params.page) || "1", 10);
  const page = Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1;

  const { guests, total } = findGuests(
    { query: q || undefined, repeatOnly: repeat },
    { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, today: toISODate(new Date()) }
  );

  function pageHref(target: number): string {
    const query = new URLSearchParams();
    if (q) query.set("q", q);
    if (repeat) query.set("repeat", "1");
    if (target > 1) query.set("page", String(target));
    const qs = query.toString();
    return qs ? `/admin/guests?${qs}` : "/admin/guests";
  }

  if (total > 0 && guests.length === 0) {
    redirect(pageHref(1));
  }

  const hasFilters = Boolean(q || repeat);
  const lastShown = Math.min(page * PAGE_SIZE, total);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-semibold">Гости</h1>

      <GuestsFilterBar values={{ q, repeat }} />

      {total === 0 ? (
        <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
          <p className="font-medium">{hasFilters ? "Никого не нашли" : "Гостей пока нет"}</p>
          <p className="mt-1 text-sm opacity-60">
            {hasFilters
              ? "Попробуйте изменить поиск или сбросить фильтр."
              : "Гость появляется здесь вместе с первым обращением — заявкой с сайта или бронью, созданной вручную."}
          </p>
        </div>
      ) : (
        <>
          <p className="text-sm opacity-60" aria-live="polite">
            {total > PAGE_SIZE
              ? `Показаны ${(page - 1) * PAGE_SIZE + 1}–${lastShown} из ${total}`
              : `Найдено: ${total}`}
          </p>

          <div className="hidden xl:block overflow-x-auto rounded-2xl bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b border-black/10">
                  <th className="px-4 py-3 font-medium">Гость</th>
                  <th className="px-4 py-3 font-medium">Обращений</th>
                  <th className="px-4 py-3 font-medium">Проживаний</th>
                  <th className="px-4 py-3 font-medium">Последнее обращение</th>
                  <th className="px-4 py-3 font-medium">Ближайший заезд</th>
                  <th className="px-4 py-3 font-medium">Доход</th>
                </tr>
              </thead>
              <tbody>
                {guests.map((guest) => (
                  <tr key={guest.id} className="border-b border-black/5 last:border-0 hover:bg-accent-soft/30 transition">
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/admin/guests/${guest.id}`} className="font-medium hover:text-accent">
                          {guest.fullName}
                        </Link>
                        {guest.bookingsCount > 1 && <RepeatGuestBadge count={guest.bookingsCount} />}
                      </div>
                      <p className="text-xs opacity-60">
                        {CONTACT_TYPE_LABELS[guest.contactType]}: {guest.contact}
                      </p>
                    </td>
                    <td className="px-4 py-3 tabular-nums">{guest.bookingsCount}</td>
                    <td className="px-4 py-3 tabular-nums">{guest.staysCount}</td>
                    <td className="px-4 py-3">{guest.lastRequestAt ? formatTimestampDate(guest.lastRequestAt) : "—"}</td>
                    <td className="px-4 py-3">{guest.nextCheckIn ? formatDate(guest.nextCheckIn) : "—"}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatPrice(guest.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="xl:hidden grid gap-3 md:grid-cols-2">
            {guests.map((guest) => (
              <li key={guest.id}>
                <Link
                  href={`/admin/guests/${guest.id}`}
                  className="block h-full bg-card rounded-2xl shadow-sm p-4 hover:bg-accent-soft/30 transition"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{guest.fullName}</p>
                    {guest.bookingsCount > 1 && <RepeatGuestBadge count={guest.bookingsCount} />}
                  </div>
                  <p className="text-xs opacity-60 break-words">
                    {CONTACT_TYPE_LABELS[guest.contactType]}: {guest.contact}
                  </p>
                  <p className="mt-3 text-sm">
                    Обращений: {guest.bookingsCount} · Проживаний: {guest.staysCount}
                  </p>
                  <p className="text-sm opacity-80">
                    {guest.nextCheckIn
                      ? `Ближайший заезд: ${formatDate(guest.nextCheckIn)}`
                      : guest.lastRequestAt
                        ? `Последнее обращение: ${formatTimestampDate(guest.lastRequestAt)}`
                        : ""}
                  </p>
                  <p className="mt-2 text-sm font-medium">Доход: {formatPrice(guest.revenue)}</p>
                </Link>
              </li>
            ))}
          </ul>

          {total > PAGE_SIZE && (
            <nav aria-label="Страницы списка" className="flex items-center justify-between gap-3">
              {page > 1 ? (
                <Link href={pageHref(page - 1)} className="rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition">
                  ← Назад
                </Link>
              ) : (
                <span />
              )}
              {lastShown < total && (
                <Link href={pageHref(page + 1)} className="rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition">
                  Дальше →
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
