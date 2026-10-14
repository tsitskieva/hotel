"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatPrice, guestsGenitive, roomsWord } from "@/components/booking/formatting";
import {
  CategoryStateBadge,
  categoryState,
  fieldClass,
  primaryButton,
  roomErrorText,
  secondaryButton,
  sendJson,
  type CategoryState,
} from "@/components/admin/rooms/roomAdmin";

export interface CategoryListItem {
  id: string;
  name: string | null;
  status: "draft" | "published";
  isActive: boolean;
  pricePerNight: number | null;
  capacity: number | null;
  unitsCount: number | null;
}

/**
 * «Номера» (вкладка «Категории»): все категории в «Порядке в списке» и отдельно «Приоритет в рекомендациях»
 * (решение владельца, этап 6: рабочий порядок и порядок для гостя — разные настройки).
 * Правка самой категории — на её странице.
 */
export function RoomCategoryList({
  categories,
  recommended,
}: {
  categories: CategoryListItem[];
  /** Опубликованные — в том порядке, в каком их показывают «Рекомендуемые» на сайте */
  recommended: CategoryListItem[];
}) {
  return (
    <div className="flex flex-col gap-8">
      <AddCategory />

      <section className="flex flex-col gap-3" aria-labelledby="admin-order-heading">
        <div>
          <h2 id="admin-order-heading" className="text-xl font-semibold">
            Порядок в списке
          </h2>
          <p className="text-sm opacity-60 max-w-3xl">
            Так категории идут здесь, в шахматке и в форме брони. На сайт этот порядок не влияет.
          </p>
        </div>
        {categories.length === 0 ? (
          <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
            <p className="font-medium">Категорий пока нет</p>
            <p className="mt-1 text-sm opacity-60">Добавьте первую — сначала она сохранится как черновик.</p>
          </div>
        ) : (
          <OrderedList list="admin" items={categories} renderMeta={adminMeta} />
        )}
      </section>

      {recommended.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="recommended-order-heading">
          <div>
            <h2 id="recommended-order-heading" className="text-xl font-semibold">
              Приоритет в рекомендациях
            </h2>
            <p className="text-sm opacity-60 max-w-3xl">
              Так опубликованные категории идут на сайте в «Рекомендуемых» в каталоге номеров. Первые три
              из тех, что в продаже, показываются на главной. Снятые с продажи гостю не видны.
            </p>
          </div>
          <OrderedList list="recommended" items={recommended} renderMeta={recommendedMeta(recommended)} />
        </section>
      )}
    </div>
  );
}

function adminMeta(item: CategoryListItem): string {
  const parts = [
    item.pricePerNight !== null ? `${formatPrice(item.pricePerNight)} за ночь` : "цена не указана",
    item.capacity !== null ? `до ${item.capacity} ${guestsGenitive(item.capacity)}` : "вместимость не указана",
    item.unitsCount !== null ? `${item.unitsCount} ${roomsWord(item.unitsCount)}` : "число номеров не указано",
  ];
  return parts.join(" · ");
}

/** Отметка «на главной» — первые три в продаже, как их выбирает главная */
function recommendedMeta(items: CategoryListItem[]) {
  const onHome = new Set(items.filter((item) => item.isActive).slice(0, 3).map((item) => item.id));
  return (item: CategoryListItem) => (onHome.has(item.id) ? "На главной" : "");
}

function OrderedList({
  list,
  items,
  renderMeta,
}: {
  list: "admin" | "recommended";
  items: CategoryListItem[];
  renderMeta: (item: CategoryListItem) => string;
}) {
  const router = useRouter();
  const [order, setOrder] = useState(items);
  const [synced, setSynced] = useState(items);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");

  // Сервер прислал новый список (после router.refresh) — показываем его
  if (synced !== items) {
    setSynced(items);
    setOrder(items);
  }

  async function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const previous = order;
    const next = [...order];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setOrder(next);
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson("/api/admin/rooms/order", "PUT", { list, ids: next.map((item) => item.id) });
      if (!res) return;
      if (res.status !== 200) {
        setOrder(previous);
        setError(roomErrorText(res.data));
        return;
      }
      const moved = next[target]!;
      setAnnounce(`«${moved.name ?? "Без названия"}» — ${target + 1}-я из ${next.length}`);
      router.refresh();
    } catch {
      setOrder(previous);
      setError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ol className="bg-card rounded-2xl shadow-sm divide-y divide-black/5">
        {order.map((item, index) => {
          const state: CategoryState = categoryState(item);
          const name = item.name ?? "Без названия";
          const meta = renderMeta(item);
          return (
            <li key={item.id} className="flex items-center gap-3 px-4 py-3 md:px-5">
              <span className="w-6 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link href={`/admin/rooms/${item.id}`} className="font-medium hover:text-accent break-words">
                    {name}
                  </Link>
                  <CategoryStateBadge state={state} />
                </div>
                {meta && <p className="mt-0.5 text-xs opacity-60">{meta}</p>}
              </div>
              <div className="flex shrink-0 gap-1">
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={busy || index === 0}
                  aria-label={`Поднять «${name}» выше`}
                  className={`${secondaryButton} px-3`}
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={busy || index === order.length - 1}
                  aria-label={`Опустить «${name}» ниже`}
                  className={`${secondaryButton} px-3`}
                >
                  ↓
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </>
  );
}

/** «Добавить категорию»: только название — дальше черновик заполняется на своей странице */
function AddCategory() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Укажите название — остальное можно заполнить потом.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson("/api/admin/rooms", "POST", { name: name.trim() });
      if (!res) return;
      const category = res.data.category as { id: string } | undefined;
      if (res.status !== 201 || !category) {
        setError(roomErrorText(res.data));
        return;
      }
      router.push(`/admin/rooms/${category.id}`);
    } catch {
      setError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)} className={primaryButton}>
          Добавить категорию
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={create} className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3 max-w-xl">
      <h2 className="text-lg font-semibold">Новая категория</h2>
      <p className="text-sm opacity-60">
        Достаточно названия: категория сохранится черновиком и не появится на сайте, пока вы её не
        опубликуете.
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-category-name" className="text-sm font-medium">
          Название
        </label>
        <input
          id="new-category-name"
          // Форма появилась по нажатию — сразу в поле
          ref={(el) => el?.focus()}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "new-category-error" : undefined}
          className={fieldClass}
        />
      </div>
      {error && (
        <p id="new-category-error" role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Создаём…" : "Создать черновик"}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setName("");
            setError(null);
          }}
          disabled={busy}
          className={secondaryButton}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}
