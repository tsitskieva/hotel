"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatServiceCost, formatServicePrice } from "@/components/booking/formatting";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { ExpandedPromoEditor, type ExpandedPromoItem } from "@/components/admin/services/ExpandedPromoEditor";
import { KeyCompositionEditor, type KeyCandidate } from "@/components/admin/services/KeyCompositionEditor";
import { OrdinaryCatalogEditor, type OrdinaryCategory } from "@/components/admin/services/OrdinaryCatalogEditor";
import { ServiceBadges, serviceErrorText, type CategoryLabel } from "@/components/admin/services/serviceAdmin";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import type { ExpandedIntro } from "@/lib/serviceExpanded";
import { SERVICE_LIMITS, SERVICE_UNITS, UNIT_LABELS, type ServiceRepresentation } from "@/lib/serviceFields";
import type { ServiceUnit } from "@/types";

export interface ServiceListItem {
  id: string;
  name: string;
  price: number;
  unit: ServiceUnit;
  isActive: boolean;
  publicState: { visible: boolean; representation: ServiceRepresentation | null; category: ServiceCategoryKey | null };
}

/**
 * «Услуги» (шаг C3): все услуги с обоими контекстами — в заявке и на сайте — и отдельно порядок
 * в форме заявки, только для предлагаемых. Правка самой услуги — на её странице. Над ними —
 * публичные блоки страницы «Услуги»: «Ключевые услуги» (C4) и «Ещё для вашего комфорта» (C5).
 */
export function ServiceList({
  services,
  counts,
  keyCandidates,
  shownKeys,
  categories,
  categoryLabels,
  expandedShown,
  expandedIntro,
}: {
  services: ServiceListItem[];
  counts: { key: number; expanded: number };
  keyCandidates: KeyCandidate[];
  shownKeys: string[];
  categories: OrdinaryCategory[];
  categoryLabels: Partial<Record<ServiceCategoryKey, CategoryLabel>>;
  /** Показанные расширенные по порядку промо и общий заголовок блока (C8) */
  expandedShown: ExpandedPromoItem[];
  expandedIntro: ExpandedIntro;
}) {
  const offered = services.filter((service) => service.isActive);
  return (
    <div className="flex flex-col gap-8">
      <AddService />

      <KeyCompositionEditor candidates={keyCandidates} shown={shownKeys} />

      <OrdinaryCatalogEditor categories={categories} />

      <ExpandedPromoEditor items={expandedShown} intro={expandedIntro} />

      <section className="flex flex-col gap-3" aria-labelledby="services-all-heading">
        <div>
          <h2 id="services-all-heading" className="text-xl font-semibold">
            Все услуги
          </h2>
          <p className="text-sm opacity-60 max-w-3xl">
            Предлагается ли услуга в форме заявки и как она показана на сайте. Сейчас на сайте ключевых услуг: {counts.key},
            расширенных: {counts.expanded}.
          </p>
        </div>
        {services.length === 0 ? (
          <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
            <p className="font-medium">Услуг пока нет</p>
            <p className="mt-1 text-sm opacity-60">Добавьте первую — сначала она не предлагается гостям и не показывается на сайте.</p>
          </div>
        ) : (
          <ul className="bg-card rounded-2xl shadow-sm divide-y divide-black/5">
            {services.map((service) => (
              <li key={service.id} className="flex flex-col gap-1.5 px-4 py-3 md:px-5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <Link href={`/admin/services/${service.id}`} className="font-medium hover:text-accent break-words">
                    {service.name}
                  </Link>
                  {/* Цена важна, только пока услуга предлагается в заявке */}
                  {service.isActive && <p className="mt-0.5 text-xs opacity-60">{priceLabel(service)}</p>}
                </div>
                <div className="flex flex-wrap gap-1.5 sm:justify-end">
                  <ServiceBadges
                    isActive={service.isActive}
                    publicState={service.publicState}
                    category={service.publicState.category ? categoryLabels[service.publicState.category] : undefined}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="services-order-heading">
        <div>
          <h2 id="services-order-heading" className="text-xl font-semibold">
            Порядок в форме заявки
          </h2>
          <p className="text-sm opacity-60 max-w-3xl">
            Так предлагаемые услуги идут в форме заявки на сайте и при создании брони. Здесь только услуги, которые
            предлагаются гостям; включённая услуга встаёт в конец.
          </p>
        </div>
        {offered.length === 0 ? (
          <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
            <p className="font-medium">Гостям сейчас не предлагается ни одной услуги</p>
            <p className="mt-1 text-sm opacity-60">Откройте услугу и включите «Предлагать гостям в форме заявки».</p>
          </div>
        ) : (
          <OrderedList
            url="/api/admin/services/order"
            body={(items) => ({ ids: items.map((item) => item.key) })}
            items={offered.map((service) => ({
              key: service.id,
              title: service.name,
              href: `/admin/services/${service.id}`,
              meta: priceLabel(service),
            }))}
          />
        )}
      </section>
    </div>
  );
}

function priceLabel(service: Pick<ServiceListItem, "price" | "unit">): string {
  if (service.price === 0) return formatServiceCost(service);
  return service.unit === "once" ? `${formatServicePrice(service)} разово` : formatServicePrice(service);
}

interface OrderedItem {
  key: string;
  title: string;
  href?: string;
  meta: string;
  badges?: React.ReactNode;
}

function OrderedList({
  url,
  body,
  items,
}: {
  url: string;
  body: (items: OrderedItem[]) => unknown;
  items: OrderedItem[];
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
      const res = await sendJson(url, "PUT", body(next));
      if (!res) return;
      if (res.status !== 200) {
        setOrder(previous);
        setError(serviceErrorText(res.data));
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

  return (
    <>
      <ol className="bg-card rounded-2xl shadow-sm divide-y divide-black/5">
        {order.map((item, index) => (
          <li key={item.key} className="flex items-center gap-3 px-4 py-3 md:px-5">
            <span className="w-6 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {item.href ? (
                  <Link href={item.href} className="font-medium hover:text-accent break-words">
                    {item.title}
                  </Link>
                ) : (
                  <span className="font-medium break-words">{item.title}</span>
                )}
                {item.badges}
              </div>
              <p className="mt-0.5 text-xs opacity-60">{item.meta}</p>
            </div>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                onClick={() => move(index, -1)}
                disabled={busy || index === 0}
                aria-label={`Поднять «${item.title}» выше`}
                className={`${secondaryButton} px-3`}
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => move(index, 1)}
                disabled={busy || index === order.length - 1}
                aria-label={`Опустить «${item.title}» ниже`}
                className={`${secondaryButton} px-3`}
              >
                ↓
              </button>
            </div>
          </li>
        ))}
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

/**
 * «Добавить услугу»: название, цена и способ расчёта — дальше услуга заполняется на своей
 * странице. Создаётся выключенной: гость её не видит, пока владелец не включит
 */
function AddService() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState<ServiceUnit>("once");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  // Форма появилась по нажатию — сразу в поле названия. Один раз при появлении: колбэк-ref
  // с focus() срабатывал на каждом рендере и уводил фокус из цены после первой цифры
  useEffect(() => {
    if (open) nameInput.current?.focus();
  }, [open]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    const priceNumber = Number(price.trim());
    if (!name.trim()) {
      setError("Укажите название.");
      return;
    }
    if (price.trim() === "" || !Number.isInteger(priceNumber) || priceNumber < 0 || priceNumber > SERVICE_LIMITS.price) {
      setError("Укажите цену целым числом рублей, 0 или больше.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson("/api/admin/services", "POST", { name: name.trim(), price: priceNumber, unit });
      if (!res) return;
      const service = res.data.service as { id: string } | undefined;
      if (res.status !== 201 || !service) {
        setError(serviceErrorText(res.data));
        return;
      }
      router.push(`/admin/services/${service.id}`);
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
          Добавить услугу
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={create} className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3 max-w-xl" noValidate>
      <h2 className="text-lg font-semibold">Новая услуга</h2>
      <p className="text-sm opacity-60">
        Услуга сохранится выключенной: гости её не увидят ни в форме заявки, ни на странице «Услуги», пока вы её не
        заполните и не включите.
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-service-name" className="text-sm font-medium">
          Название
        </label>
        <input
          id="new-service-name"
          ref={nameInput}
          value={name}
          maxLength={SERVICE_LIMITS.name}
          placeholder="Например: Поздний выезд"
          onChange={(e) => setName(e.target.value)}
          aria-describedby={error ? "new-service-error" : undefined}
          className={fieldClass}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-service-price" className="text-sm font-medium">
            Цена, ₽
          </label>
          <input
            id="new-service-price"
            inputMode="numeric"
            value={price}
            maxLength={9}
            onChange={(e) => setPrice(e.target.value)}
            aria-describedby={error ? "new-service-error" : undefined}
            className={fieldClass}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-service-unit" className="text-sm font-medium">
            Как считать
          </label>
          <select id="new-service-unit" value={unit} onChange={(e) => setUnit(e.target.value as ServiceUnit)} className={fieldClass}>
            {SERVICE_UNITS.map((value) => (
              <option key={value} value={value}>
                {UNIT_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error && (
        <p id="new-service-error" role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Создаём…" : "Создать услугу"}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setName("");
            setPrice("");
            setUnit("once");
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
