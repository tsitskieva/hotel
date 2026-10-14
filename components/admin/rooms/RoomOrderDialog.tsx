"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { RoomDialog } from "@/components/admin/rooms/RoomDialog";
import { CategoryStateBadge, categoryState, roomErrorText, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { Chip, MoveButtons, NETWORK_ERROR } from "@/components/admin/services/ui";
import { moveBy } from "@/lib/reorderList";
import type { CategoryListItem } from "@/lib/roomsListView";

/**
 * «Настроить порядок и рекомендации»: два независимых списка в одном компактном окне. Каждый перенос (за ручку
 * или кнопками ↑/↓) сразу сохраняется: один запрос на перенос, при отказе список возвращается. «Порядок в списке» —
 * `sort_order` всех категорий; «Рекомендации» — `sort_priority` опубликованных, в том порядке, в каком их читает
 * `recommendedOrder` (главная, «Рекомендуемые» в каталоге номеров, бронирование).
 */
export function RoomOrderButton({ categories, recommended, homeIds }: { categories: CategoryListItem[]; recommended: CategoryListItem[]; homeIds: string[] }) {
  const [open, setOpen] = useState(false);
  const triggerId = useId();
  return (
    <>
      <button id={triggerId} type="button" onClick={() => setOpen(true)} className={secondaryButton}>
        Настроить порядок и рекомендации
      </button>
      {open && (
        <RoomDialog
          title="Порядок и рекомендации"
          width="38rem"
          onRequestClose={() => {
            setOpen(false);
            requestAnimationFrame(() => document.getElementById(triggerId)?.focus());
          }}
        >
          <p className="text-sm opacity-70">Изменения сохраняются сразу — кнопки «Применить» нет. Списки независимы.</p>
          <OrderList
            list="admin"
            title="Порядок в списке"
            note="Так категории идут в админке и шахматке. На сайте влияет только на порядок вариантов фильтров и на категории без места в рекомендациях."
            items={categories}
            homeIds={homeIds}
          />
          {recommended.length > 0 && (
            <OrderList
              list="recommended"
              title="Рекомендации"
              note="Порядок «Рекомендуемых» на сайте и в бронировании; первые категории в продаже показываются на главной. Снятая с продажи гостю не видна, но место в списке сохраняется."
              items={recommended}
              homeIds={homeIds}
            />
          )}
        </RoomDialog>
      )}
    </>
  );
}

/** Какая строка переехала (для объявления): первая из различающихся позиций, если её унесли вверх, иначе — последняя */
function movedItem(before: string[], after: string[]): string {
  const first = before.findIndex((id, index) => id !== after[index]);
  if (first < 0) return after[0]!;
  let last = before.length - 1;
  while (before[last] === after[last]) last -= 1;
  return before[first] === after[last] ? before[first]! : after[first]!;
}

function OrderList({
  list,
  title,
  note,
  items,
  homeIds,
}: {
  list: "admin" | "recommended";
  title: string;
  note: string;
  items: CategoryListItem[];
  homeIds: string[];
}) {
  const router = useRouter();
  const headingId = useId();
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

  const ids = order.map((item) => item.id);
  const byId = new Map(order.map((item) => [item.id, item]));

  async function persist(next: string[], movedId: string) {
    const previous = order;
    setOrder(next.map((id) => byId.get(id)!));
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson("/api/admin/rooms/order", "PUT", { list, ids: next });
      if (!res) return;
      if (res.status !== 200) {
        setOrder(previous);
        setError(roomErrorText(res.data));
        return;
      }
      const moved = byId.get(movedId);
      setAnnounce(`«${moved?.name ?? "Без названия"}» — ${next.indexOf(movedId) + 1}-я из ${next.length}`);
      router.refresh();
    } catch {
      setOrder(previous);
      setError(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  }

  const drag = useDragReorder({
    listId: `rooms-${list}`,
    ids,
    disabled: busy,
    onReorder: (next) => {
      void persist(next, movedItem(ids, next));
    },
  });

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div>
        <h3 id={headingId} className="text-sm font-semibold">
          {title}
        </h3>
        <p className="text-xs opacity-60">{note}</p>
      </div>
      <ol className="flex flex-col gap-1.5">
        {order.map((item, index) => {
          const name = item.name ?? "Без названия";
          const state = categoryState(item);
          return (
            <li
              key={item.id}
              {...drag.rowProps(item.id)}
              className={`flex items-center gap-2 rounded-xl border border-black/10 bg-background px-2 py-1.5 text-sm ${state === "off_sale" ? "opacity-70" : ""} ${drag.rowClass(item.id)}`}
            >
              <DragHandle label={name} props={drag.handleProps(item.id)} />
              <span className="w-5 shrink-0 text-xs tabular-nums opacity-50">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-words font-medium">{name}</span>
                <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <CategoryStateBadge state={state} />
                  {list === "recommended" && homeIds.includes(item.id) && <Chip tone="accent">На главной</Chip>}
                </span>
              </span>
              <MoveButtons
                title={name}
                index={index}
                count={order.length}
                busy={busy}
                onMove={(delta) => {
                  const next = moveBy(ids, index, delta);
                  if (next) void persist(next, item.id);
                }}
              />
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
