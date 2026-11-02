"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { formatServiceCost, formatServicePrice } from "@/components/booking/formatting";
import { fieldClass, sendJson } from "@/components/admin/rooms/roomAdmin";
import { bookingActionErrorText } from "@/components/admin/services/serviceAdmin";
import { BookingFormSettingsPanel, type BookingFormCategory } from "@/components/admin/services/BookingFormSettingsPanel";
import { CounterChip, EditLink, EmptyNote, MoveButtons, NoticeLine, RowIndex, smallButton, useDiscreteAction } from "@/components/admin/services/ui";
import type { ServiceOverview } from "@/lib/servicesAdminView";
import { formCategoryOf, type BookingFormSettings } from "@/lib/bookingFormSettings";
import { BOOKING_SCOPE_LABELS, BOOKING_SCOPES, bookingScopeSelectable, serviceCategoryTab } from "@/lib/serviceFields";
import { bookingCandidates, bookingReadiness, type BookingReadyFilter } from "@/lib/servicesBookingView";
import type { BookingScope } from "@/types";

/** Цена в том виде, как её видит гость в форме заявки (то же форматирование, что на сайте) */
function priceLabel(service: Pick<ServiceOverview, "price" | "unit">): string {
  if (service.price === 0) return formatServiceCost(service);
  return service.unit === "once" ? `${formatServicePrice(service)} разово` : formatServicePrice(service);
}

const addButton =
  "inline-flex min-h-8 items-center justify-center rounded-lg bg-accent px-3 text-sm font-medium text-white transition hover:brightness-110 disabled:opacity-40 disabled:hover:brightness-100";

/**
 * «Форма заявки»: настройки формы и какие услуги гость может добавить к заявке, в каком порядке. Меняется только
 * состав (is_active), порядок (sort_order) и признак «на номер / на всю заявку»; цена, описание, показ на сайте,
 * подробности и категория — на странице услуги, категория здесь только показывается со ссылкой на нужную вкладку. Добавление, снятие и порядок сохраняются сразу. «Убрать из заявки» только выключает предложение:
 * услуга, её данные и представление на сайте остаются.
 *
 * Добавление — встроенный блок под заголовком (одна кнопка сверху открывает и закрывает его): поиск и
 * компактный список существующих услуг, ещё не в заявке, независимо от их показа на сайте. Готовая услуга —
 * «цена · способ» и «Добавить»; без выбранной стоимости — «Не настроена стоимость», «Настроить» (редактор) и
 * неактивное «Добавить»: цену экран никому не назначает и «бесплатно» за неё не решает. После добавления блок
 * остаётся открытым, поиск сохраняется, строка уходит из кандидатов в выбранные.
 */
export function BookingFormView({
  services,
  settings,
  categories,
}: {
  services: ServiceOverview[];
  settings: BookingFormSettings;
  categories: BookingFormCategory[];
}) {
  const { busy, notice, run } = useDiscreteAction();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [readyFilter, setReadyFilter] = useState<BookingReadyFilter>("all");
  const listRef = useRef<HTMLUListElement>(null);
  // Услуга, с которой действие не удалось: к ней ведёт ссылка рядом с сообщением об отказе
  const [problem, setProblem] = useState<ServiceOverview | null>(null);
  const toggleId = useId();
  const search = useRef<HTMLInputElement>(null);
  // Куда перевести фокус, когда нажатая строка исчезнет из списка
  const focusAfter = useRef<{ goneId: string; from: "candidates" | "offered"; targetId: string } | null>(null);

  /** Услуга без категории в форме стоит в группе по умолчанию */
  const categoryName = (service: ServiceOverview) => {
    const name = categories.find((category) => category.key === formCategoryOf(service))?.name ?? "";
    return service.category === null ? `не выбрана (группа «${name}»)` : name;
  };

  // Порядок формы: тот, в котором их присылает сервер (sort_order)
  const offered = services.filter((service) => service.isActive);
  const candidates = bookingCandidates(services, query, readyFilter);
  const allAdded = services.every((service) => service.isActive);

  const addId = (id: string) => `booking-add-${id}`;
  const removeId = (id: string) => `booking-remove-${id}`;

  useEffect(() => {
    if (open) search.current?.focus();
  }, [open]);

  // Нажатая строка ушла (добавлена или убрана) — фокус на следующее доступное действие, иначе на запасное
  useEffect(() => {
    const pending = focusAfter.current;
    if (!pending) return;
    const list = pending.from === "candidates" ? candidates : offered;
    if (list.some((service) => service.id === pending.goneId)) return;
    focusAfter.current = null;
    (document.getElementById(pending.targetId) ?? (pending.from === "candidates" ? search.current : document.getElementById(toggleId)))?.focus();
  });

  // Поиск или фильтр изменились — список кандидатов с начала
  function changeFilters(next: { query?: string; filter?: BookingReadyFilter }) {
    if (next.query !== undefined) setQuery(next.query);
    if (next.filter !== undefined) setReadyFilter(next.filter);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function toggleBlock() {
    if (open) {
      setOpen(false);
      requestAnimationFrame(() => document.getElementById(toggleId)?.focus());
    } else {
      setOpen(true);
    }
  }

  function move(index: number, delta: -1 | 1) {
    const next = offered.map((service) => service.id);
    const target = index + delta;
    [next[index], next[target]] = [next[target]!, next[index]!];
    void run({
      send: () => sendJson("/api/admin/services/order", "PUT", { ids: next }),
      ok: `Порядок сохранён: «${offered[index]!.name}» — ${target + 1}-я.`,
      error: bookingActionErrorText,
    });
  }

  async function toggle(service: ServiceOverview, active: boolean): Promise<boolean> {
    setProblem(null);
    if (active) {
      // Следующая готовая кандидатная строка (после, затем до) — туда уйдёт фокус; нет — на поиск
      const index = candidates.findIndex((item) => item.id === service.id);
      const ready = (item: ServiceOverview) => bookingReadiness(item).ready;
      const neighbour = candidates.slice(index + 1).find(ready) ?? candidates.slice(0, Math.max(index, 0)).reverse().find(ready);
      focusAfter.current = { goneId: service.id, from: "candidates", targetId: neighbour ? addId(neighbour.id) : "" };
    } else {
      const index = offered.findIndex((item) => item.id === service.id);
      const neighbour = offered[index + 1] ?? offered[index - 1];
      focusAfter.current = { goneId: service.id, from: "offered", targetId: neighbour ? removeId(neighbour.id) : "" };
    }
    const done = await run({
      send: () => sendJson(`/api/admin/services/${service.id}`, "PATCH", { isActive: active }),
      ok: active ? `«${service.name}» добавлена в заявку — в конец списка.` : `«${service.name}» убрана из заявки. Услуга и её данные сохранены, сайт не изменился.`,
      error: bookingActionErrorText,
    });
    if (!done) {
      focusAfter.current = null;
      setProblem(service);
    }
    return done;
  }

  function setScope(service: ServiceOverview, bookingScope: BookingScope) {
    void run({
      send: () => sendJson(`/api/admin/services/${service.id}`, "PATCH", { bookingScope }),
      ok: `«${service.name}»: ${BOOKING_SCOPE_LABELS[bookingScope].toLowerCase()}.`,
      error: bookingActionErrorText,
    });
  }

  const unready = candidates.some((service) => !bookingReadiness(service).ready);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-semibold">Форма заявки</h1>
            <CounterChip>
              В заявке: {offered.length} из {services.length}
            </CounterChip>
          </div>
          <p className="mt-1 text-sm opacity-60 max-w-3xl">Услуги, которые гость добавляет к заявке, и их порядок. Цена и описание — на странице услуги.</p>
        </div>
        <button
          id={toggleId}
          type="button"
          aria-expanded={open}
          onClick={toggleBlock}
          className={open ? "rounded-xl border border-black/10 px-5 py-2.5 text-sm font-medium hover:bg-accent-soft/60 transition" : "rounded-xl bg-accent px-5 py-2.5 text-sm font-medium text-white transition hover:brightness-110"}
        >
          {open ? "Закрыть" : "Добавить в заявку"}
        </button>
      </div>

      <BookingFormSettingsPanel settings={settings} categories={categories} offered={offered} />

      {open && (
        <div
          role="group"
          aria-label="Добавить услугу в форму заявки"
          onKeyDown={(event) => {
            if (event.key === "Escape") toggleBlock();
          }}
          className="flex flex-col gap-2 rounded-xl border border-black/10 bg-card p-3"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-sm font-semibold">Добавить услугу в форму заявки</h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                ref={search}
                type="search"
                value={query}
                onChange={(event) => changeFilters({ query: event.target.value })}
                placeholder="Поиск по названию"
                aria-label="Поиск по названию"
                className={`${fieldClass} w-full py-1.5 sm:w-56`}
              />
              <label className="flex items-center gap-2 text-sm">
                <span className="shrink-0 opacity-70">Показывать:</span>
                <select value={readyFilter} onChange={(event) => changeFilters({ filter: event.target.value as BookingReadyFilter })} className={`${fieldClass} admin-select w-full py-1.5 sm:w-auto`}>
                  <option value="all">Все</option>
                  <option value="ready">Готовы к добавлению</option>
                  <option value="setup">Требуют настройки</option>
                </select>
              </label>
            </div>
          </div>
          {allAdded ? (
            <p className="py-2 text-sm opacity-70">Все услуги уже добавлены в заявку.</p>
          ) : candidates.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3 py-2">
              <p className="text-sm opacity-70">Нет услуг по выбранным условиям</p>
              <button type="button" onClick={() => changeFilters({ query: "", filter: "all" })} className={smallButton}>
                Сбросить поиск и фильтр
              </button>
            </div>
          ) : (
            <ul ref={listRef} className="max-h-64 overflow-y-auto rounded-lg border border-black/10 divide-y divide-black/5">
              {candidates.map((service) => {
                const readiness = bookingReadiness(service);
                return (
                  <li key={service.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 sm:flex-nowrap">
                    <span className="min-w-0 flex-1 basis-40 break-words text-sm font-medium">{service.name}</span>
                    <span className={`text-xs ${readiness.ready ? "opacity-70" : "text-amber-900"}`}>{readiness.ready ? priceLabel(service) : readiness.reason}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      {!readiness.ready && (
                        <Link href={`/admin/services/${service.id}`} className={smallButton}>
                          Настроить<span className="sr-only"> «{service.name}»</span>
                        </Link>
                      )}
                      <button id={addId(service.id)} type="button" disabled={busy || !readiness.ready} onClick={() => void toggle(service, true)} className={readiness.ready ? addButton : smallButton}>
                        Добавить<span className="sr-only"> «{service.name}»</span>
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {unready && !allAdded && <p className="text-xs opacity-60">Услугу без стоимости добавить нельзя: откройте её через «Настроить» и выберите «бесплатно» или «платно».</p>}
        </div>
      )}

      {offered.length === 0 ? (
        <EmptyNote>В форме заявки нет ни одной услуги. Нажмите «Добавить в заявку», чтобы предложить гостям услугу.</EmptyNote>
      ) : (
        <ol className="bg-card rounded-2xl shadow-sm divide-y divide-black/5" aria-label="Услуги в форме заявки по порядку">
          {offered.map((service, index) => (
            <li key={service.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 xl:flex-nowrap">
              <RowIndex n={index + 1} />
              <div className="min-w-0 flex-1 basis-56">
                <Link href={`/admin/services/${service.id}`} className="font-medium hover:text-accent break-words">
                  {service.name}
                </Link>
                <p className="text-xs opacity-60">{priceLabel(service)}</p>
                <p className="text-xs">
                  <Link
                    href={`/admin/services/${service.id}?tab=${serviceCategoryTab({ visible: service.visible, representation: service.representation })}`}
                    className="underline underline-offset-2 opacity-70 hover:no-underline"
                  >
                    Категория: {categoryName(service)}
                  </Link>
                  {settings.hiddenCategories.includes(formCategoryOf(service)) && <span className="text-amber-900"> · Категория скрыта: гость её не увидит</span>}
                </p>
              </div>
              {bookingScopeSelectable(service.unit) ? (
                <label className="flex items-center gap-2 text-sm">
                  <span className="sr-only">Признак услуги «{service.name}»</span>
                  <select
                    value={service.bookingScope}
                    onChange={(event) => setScope(service, event.target.value as BookingScope)}
                    className={`${fieldClass} admin-select w-auto py-1.5`}
                  >
                    {BOOKING_SCOPES.map((value) => (
                      <option key={value} value={value}>
                        {BOOKING_SCOPE_LABELS[value]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="text-xs opacity-70">На номер — считается с человека</span>
              )}
              {offered.length > 1 && <MoveButtons title={service.name} index={index} count={offered.length} busy={busy} onMove={(delta) => move(index, delta)} />}
              <button id={removeId(service.id)} type="button" disabled={busy} onClick={() => void toggle(service, false)} className={smallButton}>
                Убрать из заявки<span className="sr-only"> «{service.name}»</span>
              </button>
              <EditLink id={service.id} title={service.name} label="Редактировать" />
            </li>
          ))}
        </ol>
      )}
      <NoticeLine notice={notice} />
      {problem && notice?.kind === "error" && (
        <p className="text-sm">
          <Link href={`/admin/services/${problem.id}`} className="underline underline-offset-2 hover:no-underline">
            Открыть услугу «{problem.name}»
          </Link>
        </p>
      )}
    </div>
  );
}
