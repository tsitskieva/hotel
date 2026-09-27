import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BookingsTable } from "@/components/admin/BookingsTable";
import { BookingsFilterBar } from "@/components/admin/bookings/BookingsFilterBar";
import { NewBookingsBar } from "@/components/admin/live/NewBookingsBar";
import { requireSession } from "@/lib/auth/requireSession";
import { BOOKINGS_PAGE_SIZE, parseBookingQuery } from "@/lib/bookingFilters";
import { findBookings, latestPendingId } from "@/lib/db/bookings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Заявки и брони" };

export default async function AdminBookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const params = await searchParams;
  const { filters, page, values } = parseBookingQuery((key) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  });
  const { bookings, total } = findBookings(filters, {
    limit: BOOKINGS_PAGE_SIZE,
    offset: (page - 1) * BOOKINGS_PAGE_SIZE,
  });
  // Отправная точка для полосы «Появились новые заявки» (задача 7) — из данных, с которыми
  // отрисовалась именно эта страница, а не из первого опроса.
  const baselineId = latestPendingId();

  const hasFilters = Boolean(values.status || values.from || values.to || values.q);
  const firstShown = total === 0 ? 0 : (page - 1) * BOOKINGS_PAGE_SIZE + 1;
  const lastShown = Math.min(page * BOOKINGS_PAGE_SIZE, total);

  function pageHref(target: number): string {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
    if (target > 1) query.set("page", String(target));
    const qs = query.toString();
    return qs ? `/admin/bookings?${qs}` : "/admin/bookings";
  }

  // Номер страницы из старой ссылки больше существующих — возвращаем на первую
  if (total > 0 && bookings.length === 0) {
    redirect(pageHref(1));
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">Заявки и брони</h1>
        <Link
          href="/admin/bookings/new"
          className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
        >
          Новая бронь
        </Link>
      </div>

      <BookingsFilterBar values={values} />
      <NewBookingsBar baselineId={baselineId} />

      {total === 0 ? (
        <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
          <p className="font-medium">{hasFilters ? "Ничего не найдено" : "Заявок и броней пока нет"}</p>
          <p className="mt-1 text-sm opacity-60">
            {hasFilters
              ? "Попробуйте изменить поиск или сбросить фильтр."
              : "Заявки с сайта и брони, созданные вручную, появятся здесь."}
          </p>
        </div>
      ) : (
        <>
          <p className="text-sm opacity-60" aria-live="polite">
            {total > BOOKINGS_PAGE_SIZE ? `Показаны ${firstShown}–${lastShown} из ${total}` : `Найдено: ${total}`}
          </p>
          <BookingsTable bookings={bookings} nowIso={new Date().toISOString()} />
          {total > BOOKINGS_PAGE_SIZE && (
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
