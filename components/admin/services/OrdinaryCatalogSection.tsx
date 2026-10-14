"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { serviceCategoryErrorText, serviceErrorText } from "@/components/admin/services/serviceAdmin";
import { serviceCategoryIcons } from "@/components/services/ServiceIcons";
import { DragHandle, HandleSpacer, RowMenu, useDragReorder } from "@/components/admin/services/reorder";
import {
  CounterChip,
  EmptyNote,
  MoveButtons,
  NoticeLine,
  RowIndex,
  SectionHeader,
  ServicePicker,
  smallButton,
  useDiscreteAction,
  usePanel,
  useServerDraft,
  useUnsavedGuard,
  type PickerItem,
} from "@/components/admin/services/ui";
import { moveBy } from "@/lib/reorderList";
import { SERVICE_CATEGORY_NAME_MAX, serviceCategoryType, type ServiceCategoryKey } from "@/lib/serviceCategories";
import type { ServiceOverview } from "@/lib/servicesAdminView";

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
  /** Показаны на сайте — по порядку (только у них есть место в списке) */
  shown: OrdinaryItem[];
  /** Обычные этой категории, скрытые с сайта (порядка у них нет) */
  hidden: OrdinaryItem[];
}

const UNSAVED_COLLAPSE = "Название категории изменено, но не сохранено. Закрыть без сохранения?";

function servicesCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  return `${count} ${mod10 === 1 && mod100 !== 11 ? "услуга" : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? "услуги" : "услуг"}`;
}

function hiddenCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  return `${count} ${mod10 === 1 && mod100 !== 11 ? "скрыта" : "скрыты"}`;
}

/**
 * «Каталог услуг» на экране «Страница „Услуги“»: 7 системных категорий. Владелец меняет показ, название и
 * порядок категорий; создать, удалить категорию или сменить иконку нельзя (иконка — та же системная, что у
 * категории на публичном странице). Все категории свёрнуты; «Показывать категорию» — в свёрнутой строке, сохраняется
 * сразу. Внутри — название (локально, «Сохранить»), порядок показанных услуг, «Убрать из категории» и
 * добавление существующей обычной услуги. Публикацией отдельной услуги здесь не управляют — это редактор.
 * Перетаскивание и ↑/↓ — только внутри своего списка.
 */
export function OrdinaryCatalogSection({
  categories,
  services,
  displayedCount,
}: {
  categories: OrdinaryCategory[];
  services: ServiceOverview[];
  /** Сколько категорий гость видит сейчас (ответ публичного читателя) */
  displayedCount: number;
}) {
  const { busy, notice, run } = useDiscreteAction();
  const [at, setAt] = useState<string>("section");
  const [open, setOpen] = useState<Set<ServiceCategoryKey>>(new Set());
  const dirty = useRef(new Set<ServiceCategoryKey>());
  const [announce, setAnnounce] = useState("");
  const setDirty = useCallback((key: ServiceCategoryKey, isDirty: boolean) => {
    if (isDirty) dirty.current.add(key);
    else dirty.current.delete(key);
  }, []);

  const categoryNames = Object.fromEntries(categories.map((category) => [category.key, category.name]));

  function act(where: string, action: Parameters<typeof run>[0]) {
    setAt(where);
    return run(action);
  }

  function toggle(key: ServiceCategoryKey) {
    if (open.has(key) && dirty.current.has(key) && !window.confirm(UNSAVED_COLLAPSE)) return;
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function reorder(nextKeys: string[]) {
    const first = categories.find((category) => category.key === nextKeys[0]);
    void act("section", {
      send: () => sendJson("/api/admin/services/categories", "PUT", { keys: nextKeys }),
      ok: "Порядок категорий сохранён.",
      error: serviceCategoryErrorText,
    }).then((done) => done && setAnnounce(`Первая категория: «${first?.name ?? ""}»`));
  }

  function move(index: number, delta: -1 | 1) {
    const next = moveBy(categories.map((category) => category.key), index, delta);
    if (next) reorder(next);
  }

  const drag = useDragReorder({ listId: "categories", ids: categories.map((category) => category.key), disabled: busy, onReorder: reorder });

  function setEnabled(category: OrdinaryCategory, enabled: boolean) {
    void act("section", {
      send: () => sendJson(`/api/admin/services/categories/${category.key}`, "PATCH", { enabled }),
      ok: enabled ? `Категория «${category.name}» показывается на сайте.` : `Категория «${category.name}» скрыта. Услуги и их порядок сохранены.`,
      error: serviceCategoryErrorText,
    });
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="ordinary-catalog-heading">
      <SectionHeader
        id="ordinary-catalog-heading"
        title="Каталог услуг"
        counter={
          <CounterChip>
            Категорий на сайте: {displayedCount} из {categories.length}
          </CounterChip>
        }
      >
        Обычные услуги по категориям. Категория без показанных услуг на сайте не видна.
      </SectionHeader>

      <ol className="rounded-xl border border-black/10 divide-y divide-black/5" aria-label="Категории по порядку на сайте">
        {categories.map((category, index) => {
          const expanded = open.has(category.key);
          const panelId = `ordinary-category-${category.key}`;
          const Icon = serviceCategoryIcons[serviceCategoryType(category.key).icon];
          const checkId = `category-show-${category.key}`;
          return (
            <li key={category.key} {...drag.rowProps(category.key)} className={drag.rowClass(category.key)}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 sm:flex-nowrap">
                <DragHandle label={category.name} props={drag.handleProps(category.key)} />
                <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft/60 text-accent-deep">
                  <Icon className="h-5 w-5" />
                </span>
                <button
                  type="button"
                  onClick={() => toggle(category.key)}
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  className="group min-h-9 min-w-0 flex-1 basis-40 text-left"
                >
                  <span className="block font-medium break-words group-hover:text-accent">{category.name}</span>
                  <span className="block text-xs opacity-60">
                    {servicesCount(category.shown.length)} на сайте{category.hidden.length > 0 && ` · ${hiddenCount(category.hidden.length)}`}
                    {category.enabled && category.shown.length === 0 && " · категория не видна"}
                    {category.customName && ` · системная: ${category.defaultName}`}
                  </span>
                </button>
                <label htmlFor={checkId} className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-accent-soft/50">
                  <input
                    id={checkId}
                    type="checkbox"
                    checked={category.enabled}
                    disabled={busy}
                    onChange={(event) => setEnabled(category, event.target.checked)}
                    className="h-5 w-5 accent-[var(--accent)]"
                  />
                  <span className="select-none text-sm">Показывать категорию</span>
                </label>
                <MoveButtons title={category.name} index={index} count={categories.length} busy={busy} onMove={(delta) => move(index, delta)} />
                <button
                  type="button"
                  onClick={() => toggle(category.key)}
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  aria-label={`${expanded ? "Свернуть" : "Развернуть"} категорию «${category.name}»`}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-black/10 hover:bg-accent-soft/60"
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className={`h-4 w-4 transition ${expanded ? "rotate-180" : ""}`}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5.5 8l4.5 4.5L14.5 8" />
                  </svg>
                </button>
              </div>
              {expanded && (
                <div id={panelId} className="flex flex-col gap-4 border-t border-black/5 bg-background/40 px-3 py-3 md:px-4">
                  <CategoryPanel category={category} services={services} categoryNames={categoryNames} busy={busy} act={act} onDirty={setDirty} />
                  {at === category.key && <NoticeLine notice={notice} />}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {(at === "section" || !open.has(at as ServiceCategoryKey)) && <NoticeLine notice={notice} />}
    </section>
  );
}

function CategoryPanel({
  category,
  services,
  categoryNames,
  busy,
  act,
  onDirty,
}: {
  category: OrdinaryCategory;
  services: ServiceOverview[];
  categoryNames: Record<string, string>;
  busy: boolean;
  act: (where: string, action: Parameters<ReturnType<typeof useDiscreteAction>["run"]>[0]) => Promise<boolean>;
  onDirty: (key: ServiceCategoryKey, dirty: boolean) => void;
}) {
  const key = category.key;
  const name = useServerDraft(category.customName ?? "");
  const picker = usePanel();
  const [removing, setRemoving] = useState<OrdinaryItem | null>(null);
  // Куда перевести фокус, когда строка исчезнет: следующая, предыдущая или кнопка добавления
  const focusAfter = useRef<{ removedId: string; targetId: string } | null>(null);
  const id = `category-${key}`;
  const nameChanged = name.dirty && name.draft.trim() !== (category.customName ?? "");

  useUnsavedGuard(nameChanged);
  useEffect(() => {
    onDirty(key, nameChanged);
    return () => onDirty(key, false);
  }, [key, nameChanged, onDirty]);

  const everyone = [...category.shown, ...category.hidden];
  useEffect(() => {
    const pending = focusAfter.current;
    if (!pending || everyone.some((item) => item.id === pending.removedId)) return;
    focusAfter.current = null;
    document.getElementById(pending.targetId)?.focus();
  });

  const patch = (body: { name?: string | null; enabled?: boolean }, ok: string, after?: () => void) =>
    act(key, { send: () => sendJson(`/api/admin/services/categories/${key}`, "PATCH", body), ok, error: serviceCategoryErrorText, after });

  function reorder(next: string[]) {
    void act(key, {
      send: () => sendJson(`/api/admin/services/categories/${key}/services`, "PUT", { ids: next }),
      ok: "Порядок услуг сохранён.",
      error: serviceCategoryErrorText,
    });
  }

  function moveService(index: number, delta: -1 | 1) {
    const next = moveBy(category.shown.map((item) => item.id), index, delta);
    if (next) reorder(next);
  }

  const drag = useDragReorder({ listId: `category-${key}`, ids: category.shown.map((item) => item.id), disabled: busy, onReorder: reorder });
  const menuId = (itemId: string) => `svc-menu-${key}-${itemId}`;
  const addId = `${id}-add`;

  /** Убрать из категории: категория снимается и показ выключается одной правкой; представление, содержимое, фото и заявка остаются */
  function confirmRemove(item: OrdinaryItem) {
    const index = everyone.findIndex((x) => x.id === item.id);
    const neighbour = everyone[index + 1] ?? everyone[index - 1];
    void act(key, {
      send: () => sendJson(`/api/admin/services/${item.id}`, "PATCH", { public: { category: null, visible: false } }),
      ok: `«${item.title}» убрана из категории и не показывается на сайте. Услуга осталась в «Все услуги».`,
      error: serviceErrorText,
      after: () => {
        setRemoving(null);
        focusAfter.current = { removedId: item.id, targetId: neighbour ? menuId(neighbour.id) : addId };
      },
    });
  }

  // Обычные услуги других категорий и без категории — «Добавить» или «Перенести сюда»
  const items: PickerItem[] = services
    .filter((service) => service.representation === "ordinary" && service.category !== key)
    .sort((a, b) => a.title.localeCompare(b.title, "ru"))
    .map((service) => ({
      id: service.id,
      title: service.title,
      sub: service.category ? `Сейчас: «${categoryNames[service.category] ?? service.category}»${service.visible ? "" : ", скрыта"}` : `Без категории${service.visible ? "" : ", скрыта"}`,
      actionLabel: service.category ? "Перенести сюда" : "Добавить",
    }));

  // Перенос и добавление меняют только категорию; показ и заявка остаются как были, место в списке — по правилам записи
  function add(serviceId: string) {
    const service = services.find((item) => item.id === serviceId)!;
    return act(key, {
      send: () => sendJson(`/api/admin/services/${serviceId}`, "PATCH", { public: { category: key } }),
      ok: service.category ? `«${service.title}» перенесена в «${category.name}».` : `«${service.title}» добавлена в «${category.name}».`,
      error: serviceErrorText,
    });
  }

  const rowMenu = (item: OrdinaryItem) => (
    <RowMenu
      buttonId={menuId(item.id)}
      label={item.title}
      items={[
        { label: "Редактировать", href: `/admin/services/${item.id}` },
        { label: "Убрать из категории", onSelect: () => setRemoving(item) },
      ]}
    />
  );

  const removeConfirm = (item: OrdinaryItem) =>
    removing?.id === item.id && (
      <div role="alert" className="mx-2 mb-2 flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
        <p>Услуга останется в системе и перестанет показываться на сайте. Её содержимое, фото и настройки заявки не изменятся.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => confirmRemove(item)} className={primaryButton}>
            Убрать из категории
          </button>
          <button type="button" autoFocus disabled={busy} onClick={() => setRemoving(null)} className={secondaryButton}>
            Отмена
          </button>
        </div>
      </div>
    );

  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!nameChanged) return;
          const value = name.draft.trim();
          void patch({ name: value === "" ? null : value }, "Название сохранено.");
        }}
        className="flex max-w-xl flex-col gap-1.5"
        noValidate
      >
        <label htmlFor={`${id}-name`} className="text-sm font-medium">
          Название на сайте
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`${id}-name`}
            value={name.draft}
            maxLength={SERVICE_CATEGORY_NAME_MAX}
            placeholder={category.defaultName}
            onChange={(event) => name.setDraft(event.target.value)}
            aria-describedby={`${id}-name-hint`}
            className={`${fieldClass} min-w-0 sm:flex-1`}
          />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !nameChanged} className={`${primaryButton} shrink-0`}>
              Сохранить
            </button>
            <button type="button" disabled={busy || !name.dirty} onClick={name.reset} className={`${secondaryButton} shrink-0`}>
              Отмена
            </button>
          </div>
        </div>
        <p id={`${id}-name-hint`} className="text-xs opacity-60">
          Пусто — «{category.defaultName}». До {SERVICE_CATEGORY_NAME_MAX} символов. Иконка остаётся прежней.
          {name.changedRemotely && " Название на сервере уже изменилось — ваш текст остался в поле."}
        </p>
        {category.customName && (
          <button type="button" onClick={() => void patch({ name: null }, `Название по умолчанию: «${category.defaultName}».`, name.reset)} disabled={busy} className={`${smallButton} w-fit`}>
            Вернуть «{category.defaultName}»
          </button>
        )}
      </form>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Услуги категории</p>
        {everyone.length === 0 ? (
          <EmptyNote>В категории нет услуг. Добавьте существующую обычную услугу ниже.</EmptyNote>
        ) : (
          <ol className="rounded-xl border border-black/10 bg-card divide-y divide-black/5" aria-label={`Услуги категории «${category.name}»`}>
            {category.shown.map((item, index) => (
              <li key={item.id} {...drag.rowProps(item.id)} className={drag.rowClass(item.id)}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 sm:flex-nowrap">
                  <DragHandle label={item.title} props={drag.handleProps(item.id)} />
                  <RowIndex n={index + 1} />
                  <div className="min-w-0 flex-1 basis-40">
                    <span className="block text-sm font-medium break-words">{item.title}</span>
                    {item.name !== item.title && <span className="block text-xs opacity-60 break-words">{item.name}</span>}
                  </div>
                  <MoveButtons title={item.title} index={index} count={category.shown.length} busy={busy} onMove={(delta) => moveService(index, delta)} />
                  {rowMenu(item)}
                </div>
                {removeConfirm(item)}
              </li>
            ))}
            {category.hidden.map((item) => (
              <li key={item.id} className="bg-black/[0.02]">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 sm:flex-nowrap">
                  <HandleSpacer />
                  <RowIndex n={null} />
                  <div className="min-w-0 flex-1 basis-40">
                    <span className="block text-sm break-words">{item.title}</span>
                    {item.name !== item.title && <span className="block text-xs opacity-60 break-words">{item.name}</span>}
                    <span className="block text-xs opacity-60">Скрыта на сайте — место в списке появится при показе</span>
                  </div>
                  {rowMenu(item)}
                </div>
                {removeConfirm(item)}
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div>
          <button id={addId} type="button" onClick={picker.show} disabled={picker.open} className={smallButton}>
            + Добавить существующую услугу
          </button>
        </div>
        {picker.open && (
          <ServicePicker
            label={`Обычные услуги: добавить в «${category.name}»`}
            items={items}
            emptyText="Других обычных услуг нет. Услугу делают обычной в её редакторе — найти её можно в «Все услуги»."
            busy={busy}
            onAdd={add}
            onClose={picker.hide}
          />
        )}
        <p className="text-xs opacity-60 max-w-3xl">
          Здесь добавляют и переносят только обычные услуги. Новую услугу создают на экране{" "}
          <Link href="/admin/services" className="underline underline-offset-2 hover:no-underline">
            «Все услуги»
          </Link>
          , публикуют — в её редакторе.
        </p>
      </div>
    </>
  );
}
