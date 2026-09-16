import Link from "next/link";

const fieldClass =
  "w-full min-w-0 rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent";

/** GET-форма, как у списка броней: фильтр живёт в URL и работает без JavaScript */
export function GuestsFilterBar({ values }: { values: { q: string; repeat: boolean } }) {
  const hasFilters = Boolean(values.q || values.repeat);

  return (
    <form
      // Поля неуправляемые — без key после «Сбросить» в них остались бы прежние значения
      key={`${values.q}|${values.repeat}`}
      method="get"
      action="/admin/guests"
      role="search"
      aria-label="Поиск гостей"
      className="bg-card rounded-2xl shadow-sm p-4 md:p-5 flex flex-col gap-3 md:flex-row md:items-end"
    >
      <div className="flex flex-col gap-1.5 md:flex-1">
        <label htmlFor="guests-q" className="text-xs font-medium opacity-60">
          Гость
        </label>
        <input
          id="guests-q"
          name="q"
          type="search"
          defaultValue={values.q}
          placeholder="Имя, телефон или Telegram"
          className={fieldClass}
        />
      </div>
      <label className="flex items-center gap-2 text-sm cursor-pointer md:pb-2.5">
        <input type="checkbox" name="repeat" value="1" defaultChecked={values.repeat} className="accent-accent size-4" />
        Только повторные
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          className="flex-1 md:flex-none rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
        >
          Найти
        </button>
        {hasFilters && (
          <Link
            href="/admin/guests"
            className="flex-1 md:flex-none text-center rounded-xl border border-black/10 px-4 py-2.5 text-sm hover:bg-accent-soft/60 transition"
          >
            Сбросить
          </Link>
        )}
      </div>
    </form>
  );
}
