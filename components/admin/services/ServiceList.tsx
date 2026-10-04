"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatServicePrice } from "@/components/booking/formatting";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { ServiceBadges, serviceErrorText } from "@/components/admin/services/serviceAdmin";
import { SERVICE_LIMITS, SERVICE_UNITS, UNIT_LABELS } from "@/lib/serviceFields";
import type { ServiceUnit } from "@/types";

export interface ServiceListItem {
  id: string;
  name: string;
  price: number;
  unit: ServiceUnit;
  isActive: boolean;
  featured: boolean;
}

export interface FeaturedListItem {
  key: string;
  kind: "service" | "amenity";
  refId: string;
  title: string;
  isActive: boolean | null;
}

/**
 * «Услуги» (этап 9): все услуги в порядке формы заявки и отдельно — карточки «Ключевых услуг» в
 * порядке страницы. Правка самой услуги — на её странице.
 */
export function ServiceList({ services, featured }: { services: ServiceListItem[]; featured: FeaturedListItem[] }) {
  return (
    <div className="flex flex-col gap-8">
      <AddService />

      <section className="flex flex-col gap-3" aria-labelledby="services-order-heading">
        <div>
          <h2 id="services-order-heading" className="text-xl font-semibold">
            Порядок в форме заявки
          </h2>
          <p className="text-sm opacity-60 max-w-3xl">
            Так предлагаемые услуги идут в форме заявки на сайте и при создании брони. Не предлагаемые гостю не видны.
          </p>
        </div>
        {services.length === 0 ? (
          <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
            <p className="font-medium">Услуг пока нет</p>
            <p className="mt-1 text-sm opacity-60">Добавьте первую — сначала она не предлагается гостям, пока вы её не включите.</p>
          </div>
        ) : (
          <OrderedList
            url="/api/admin/services/order"
            body={(items) => ({ ids: items.map((item) => item.key) })}
            items={services.map((service) => ({
              key: service.id,
              title: service.name,
              href: `/admin/services/${service.id}`,
              meta: service.unit === "once" ? `${formatServicePrice(service)} разово` : formatServicePrice(service),
              badges: <ServiceBadges isActive={service.isActive} featured={service.featured} />,
            }))}
          />
        )}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="featured-order-heading">
        <div>
          <h2 id="featured-order-heading" className="text-xl font-semibold">
            «Ключевые услуги» на странице «Услуги»
          </h2>
          <p className="text-sm opacity-60 max-w-3xl">
            Карточки в порядке страницы. Чтобы добавить услугу или убрать её карточку, откройте услугу и включите или
            выключите «Показывать в „Ключевых услугах“». Возможности отеля (парковка, связь с командой и т. п.) здесь
            можно только переставить — их карточки пока настраивает разработчик.
          </p>
        </div>
        {featured.length === 0 ? (
          <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
            <p className="font-medium">Карточек нет</p>
            <p className="mt-1 text-sm opacity-60">Блока «Ключевые услуги» на странице «Услуги» сейчас нет.</p>
          </div>
        ) : (
          <OrderedList
            url="/api/admin/services/featured-order"
            body={(items) => ({ keys: items.map((item) => item.key) })}
            items={featured.map((item) => ({
              key: item.key,
              title: item.title,
              href: item.kind === "service" ? `/admin/services/${item.refId}` : undefined,
              meta:
                item.kind === "amenity"
                  ? "Возможность отеля — карточку пока настраивает разработчик"
                  : item.isActive
                    ? "Услуга"
                    : "Услуга не предлагается в форме заявки — карточка без цены",
            }))}
          />
        )}
      </section>
    </div>
  );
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
