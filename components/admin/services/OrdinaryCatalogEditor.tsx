"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { serviceCategoryErrorText } from "@/components/admin/services/serviceAdmin";
import { SERVICE_CATEGORY_NAME_MAX, type ServiceCategoryKey } from "@/lib/serviceCategories";

/** Обычная услуга в категории: заголовок на сайте и название, если он другой */
export interface OrdinaryItem {
  id: string;
  title: string;
  name: string;
}

/** Категория в порядке сайта: настройки владельца и её обычные услуги */
export interface OrdinaryCategory {
  key: ServiceCategoryKey;
  name: string;
  defaultName: string;
  customName: string | null;
  enabled: boolean;
  /** Показанные на сайте — по порядку */
  shown: OrdinaryItem[];
  /** Скрытые с сайта обычные этой категории */
  hidden: OrdinaryItem[];
}

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";
const BADGE = "inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium";

function servicesCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? "услуга" : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? "услуги" : "услуг";
  return `${count} ${word}`;
}

/** Видна ли категория на сайте и почему нет — одной фразой */
function siteState(category: OrdinaryCategory): { label: string; tone: "on" | "off" } {
  if (!category.enabled) return { label: "Скрыта на сайте", tone: "off" };
  if (category.shown.length === 0) return { label: "Нет услуг — на сайте не видна", tone: "off" };
  return { label: `На сайте · ${servicesCount(category.shown.length)}`, tone: "on" };
}

/**
 * «Ещё для вашего комфорта» (шаг C5): системные категории обычных услуг — порядок на сайте, показ и
 * название — и порядок показанных услуг внутри каждой. Каждое действие сохраняется сразу; название —
 * кнопкой «Сохранить». Какая услуга в какой категории — на странице услуги. Выключенная категория
 * остаётся здесь со своими услугами: на сайте её нет, при включении всё вернётся как было.
 */
export function OrdinaryCatalogEditor({ categories }: { categories: OrdinaryCategory[] }) {
  const router = useRouter();
  const [order, setOrder] = useState(categories);
  const [synced, setSynced] = useState(categories);
  const [open, setOpen] = useState<Set<ServiceCategoryKey>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");

  // Сервер прислал новый список (после router.refresh) — показываем его
  if (synced !== categories) {
    setSynced(categories);
    setOrder(categories);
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
      const res = await sendJson("/api/admin/services/categories", "PUT", { keys: next.map((category) => category.key) });
      if (!res) return;
      if (res.status !== 200) {
        setOrder(previous);
        setError(serviceCategoryErrorText(res.data));
        return;
      }
      setAnnounce(`«${next[target]!.name}» — ${target + 1}-я из ${next.length}`);
      router.refresh();
    } catch {
      setOrder(previous);
      setError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  function toggleOpen(key: ServiceCategoryKey) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const visibleCount = order.filter((category) => siteState(category).tone === "on").length;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="ordinary-catalog-heading">
      <div>
        <h2 id="ordinary-catalog-heading" className="text-xl font-semibold">
          Ещё для вашего комфорта
        </h2>
        <p className="text-sm opacity-60 max-w-3xl">
          Компактный список обычных услуг по категориям на странице «Услуги». Здесь — порядок категорий, их названия и показ, а
          внутри категории — порядок услуг. Категория без показанных услуг на сайте не видна. Перенести услугу в другую
          категорию можно на странице услуги.
        </p>
      </div>

      <div className="bg-card rounded-2xl shadow-sm p-4 md:p-5 flex flex-col gap-3">
        <p className="text-sm opacity-70">
          {visibleCount === 0 ? "Сейчас на сайте нет ни одной категории — блока нет." : `Сейчас на сайте категорий: ${visibleCount} из ${order.length}.`}
        </p>
        <ol className="flex flex-col gap-2" aria-label="Категории по порядку на сайте">
          {order.map((category, index) => {
            const state = siteState(category);
            const expanded = open.has(category.key);
            const panelId = `ordinary-category-${category.key}`;
            return (
              <li key={category.key} className="rounded-xl border border-black/10">
                <div className="flex items-start gap-3 px-3 py-2.5">
                  <span className="w-5 shrink-0 pt-1.5 text-sm tabular-nums opacity-50">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => toggleOpen(category.key)}
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      className="group flex w-full min-h-9 items-start gap-2 text-left"
                    >
                      <span aria-hidden="true" className={`mt-0.5 shrink-0 text-xs opacity-50 transition ${expanded ? "rotate-90" : ""}`}>
                        ▶
                      </span>
                      <span className="min-w-0">
                        <span className="block font-medium break-words group-hover:text-accent">{category.name}</span>
                        {category.customName && <span className="block text-xs opacity-60 break-words">Системная категория: {category.defaultName}</span>}
                      </span>
                    </button>
                    <span className={`mt-1.5 ml-5 ${BADGE} ${state.tone === "on" ? "bg-accent-soft text-accent-deep" : "bg-black/5 text-black/60"}`}>
                      {state.label}
                    </span>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => move(index, -1)}
                      disabled={busy || index === 0}
                      aria-label={`Выше: категория «${category.name}»`}
                      className={iconButton}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => move(index, 1)}
                      disabled={busy || index === order.length - 1}
                      aria-label={`Ниже: категория «${category.name}»`}
                      className={iconButton}
                    >
                      ↓
                    </button>
                  </div>
                </div>
                {expanded && (
                  <div id={panelId} className="flex flex-col gap-5 border-t border-black/5 px-3 py-4 md:px-4">
                    <CategorySettings category={category} />
                    <CategoryServices category={category} />
                  </div>
                )}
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
      </div>
    </section>
  );
}

/** Показ и название категории */
function CategorySettings({ category }: { category: OrdinaryCategory }) {
  const router = useRouter();
  const [name, setName] = useState(category.customName ?? "");
  const [synced, setSynced] = useState(category.customName);
  // Показ меняется сразу (откат при отказе), чтобы флажок не «залипал» до ответа сервера
  const [enabled, setEnabled] = useState(category.enabled);
  const [syncedEnabled, setSyncedEnabled] = useState(category.enabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  if (synced !== category.customName) {
    setSynced(category.customName);
    setName(category.customName ?? "");
  }
  if (syncedEnabled !== category.enabled) {
    setSyncedEnabled(category.enabled);
    setEnabled(category.enabled);
  }

  const id = `category-${category.key}`;
  const changed = name.trim() !== (category.customName ?? "");

  async function patch(body: { name?: string | null; enabled?: boolean }, ok: string) {
    setBusy(true);
    setMessage(null);
    if (body.enabled !== undefined) setEnabled(body.enabled);
    const revert = () => {
      if (body.enabled !== undefined) setEnabled(category.enabled);
    };
    try {
      const res = await sendJson(`/api/admin/services/categories/${category.key}`, "PATCH", body);
      if (!res) return revert();
      if (res.status !== 200) {
        revert();
        setMessage({ kind: "error", text: serviceCategoryErrorText(res.data) });
        return;
      }
      setMessage({ kind: "ok", text: ok });
      router.refresh();
    } catch {
      revert();
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label className="inline-flex items-center gap-2 text-sm font-medium w-fit">
          <input
            id={`${id}-enabled`}
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(e) =>
              patch(
                { enabled: e.target.checked },
                e.target.checked ? "Категория снова показывается на сайте." : "Категория скрыта на сайте. Услуги и их порядок сохранены."
              )
            }
            aria-describedby={`${id}-enabled-hint`}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Показывать на сайте
        </label>
        <p id={`${id}-enabled-hint`} className="text-xs opacity-60 max-w-3xl">
          {enabled
            ? "Выключите, чтобы временно убрать категорию с сайта вместе с её услугами. Сами услуги не меняются."
            : "Категория и её услуги сейчас не видны на сайте. Включите — они вернутся в прежнем порядке."}
        </p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (changed) void patch({ name: name.trim() === "" ? null : name.trim() }, "Название сохранено.");
        }}
        className="flex flex-col gap-1.5 max-w-xl"
        noValidate
      >
        <label htmlFor={`${id}-name`} className="text-sm font-medium">
          Название на сайте
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`${id}-name`}
            value={name}
            maxLength={SERVICE_CATEGORY_NAME_MAX}
            placeholder={category.defaultName}
            onChange={(e) => setName(e.target.value)}
            aria-describedby={`${id}-name-hint`}
            className={`${fieldClass} min-w-0 sm:flex-1`}
          />
          <button type="submit" disabled={busy || !changed} className={`${primaryButton} shrink-0`}>
            Сохранить
          </button>
        </div>
        <p id={`${id}-name-hint`} className="text-xs opacity-60">
          Пусто — «{category.defaultName}». До {SERVICE_CATEGORY_NAME_MAX} символов. Иконка остаётся прежней.
        </p>
        {category.customName && (
          <button
            type="button"
            onClick={() => patch({ name: null }, `Название по умолчанию: «${category.defaultName}».`)}
            disabled={busy}
            className={`${secondaryButton} w-fit`}
          >
            Вернуть «{category.defaultName}»
          </button>
        )}
      </form>
      <div aria-live="polite">
        {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
      </div>
    </div>
  );
}

/** Услуги категории: показанные по порядку (порядок меняется сразу) и скрытые с сайта */
function CategoryServices({ category }: { category: OrdinaryCategory }) {
  const router = useRouter();
  const [order, setOrder] = useState(category.shown);
  const [synced, setSynced] = useState(category.shown);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");

  if (synced !== category.shown) {
    setSynced(category.shown);
    setOrder(category.shown);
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
      const res = await sendJson(`/api/admin/services/categories/${category.key}/services`, "PUT", { ids: next.map((item) => item.id) });
      if (!res) return;
      if (res.status !== 200) {
        setOrder(previous);
        setError(serviceCategoryErrorText(res.data));
        return;
      }
      setAnnounce(`«${next[target]!.title}» — ${target + 1}-я из ${next.length}`);
      router.refresh();
    } catch {
      setOrder(previous);
      setError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  const listId = `category-${category.key}-services`;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium" id={listId}>
        Услуги на сайте — по порядку
      </p>
      {order.length === 0 ? (
        <p className="rounded-xl border border-dashed border-black/15 px-4 py-4 text-center text-sm opacity-70">
          В категории нет услуг, показанных на сайте, — на сайте её не видно.
        </p>
      ) : (
        <ol className="flex flex-col gap-2" aria-labelledby={listId}>
          {order.map((item, index) => (
            <li key={item.id} className="flex items-center gap-3 rounded-xl border border-black/10 px-3 py-2">
              <span className="w-5 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <Link href={`/admin/services/${item.id}`} className="text-sm font-medium hover:text-accent break-words">
                  {item.title}
                </Link>
                {item.name !== item.title && <p className="text-xs opacity-60 break-words">{item.name}</p>}
              </div>
              <div className="flex shrink-0 gap-1.5">
                <button type="button" onClick={() => move(index, -1)} disabled={busy || index === 0} aria-label={`Выше: «${item.title}»`} className={iconButton}>
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={busy || index === order.length - 1}
                  aria-label={`Ниже: «${item.title}»`}
                  className={iconButton}
                >
                  ↓
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {category.hidden.length > 0 && (
        <p className="text-sm">
          <span className="opacity-60">Скрыты с сайта: </span>
          {category.hidden.map((item, index) => (
            <span key={item.id}>
              {index > 0 && ", "}
              <Link href={`/admin/services/${item.id}`} className="underline decoration-black/20 underline-offset-2 hover:text-accent break-words">
                {item.title}
              </Link>
            </span>
          ))}
        </p>
      )}
      <p className="text-xs opacity-60 max-w-3xl">
        Скрытую услугу показывают и переносят в другую категорию на её странице. Вернувшаяся на сайт услуга встаёт в конец
        категории.
      </p>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
