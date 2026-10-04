"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FocusEvent, type ReactNode } from "react";
import { dangerButton, fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import {
  HAS_HISTORY_TEXT,
  IN_DEVELOPER_BLOCKS_TEXT,
  ServiceBadges,
  serviceErrorText,
} from "@/components/admin/services/serviceAdmin";
import {
  CARD_STATUSES,
  CARD_STATUS_LABELS,
  SERVICE_LIMITS,
  SERVICE_UNITS,
  UNIT_LABELS,
  type ServiceShowcaseFields,
} from "@/lib/serviceFields";
import type { ServiceStatus, ServiceUnit } from "@/types";

/** Услуга для редактора — из lib/db/services.ts (ServiceAdmin) */
export interface EditableService {
  id: string;
  name: string;
  description: string;
  price: number;
  unit: ServiceUnit;
  isActive: boolean;
  showcase: ServiceShowcaseFields;
  featured: boolean;
  images: { path: string; alt: string | null }[];
  usedInBookings: boolean;
  inDeveloperBlocks: boolean;
}

interface FormValues {
  name: string;
  description: string;
  price: string;
  unit: ServiceUnit;
  isActive: boolean;
  displayName: string;
  detailDescription: string;
  cardStatus: ServiceStatus | "";
  schedule: string;
  details: string[];
  note: string;
  featured: boolean;
}

function toForm(service: EditableService): FormValues {
  const details = [...service.showcase.details];
  while (details.length < SERVICE_LIMITS.details) details.push("");
  return {
    name: service.name,
    description: service.description,
    price: String(service.price),
    unit: service.unit,
    isActive: service.isActive,
    displayName: service.showcase.displayName ?? "",
    detailDescription: service.showcase.detailDescription ?? "",
    cardStatus: service.showcase.cardStatus ?? "",
    schedule: service.showcase.schedule ?? "",
    details,
    note: service.showcase.note ?? "",
    featured: service.featured,
  };
}

/** Текст витрины, как его хранит база: обрезан по краям, пустой — null */
function textValue(raw: string): string | null {
  const value = raw.trim();
  return value === "" ? null : value;
}

/**
 * Редактор услуги (задача 20, этап 9). Два независимых состояния — «предлагать гостям в форме
 * заявки» и «показывать карточку в „Ключевых услугах“»; новая услуга приходит с обоими
 * выключенными. Проверки на сервере (lib/db/services.ts) — основные: форма только подсказывает.
 */
export function ServiceEditor({ service }: { service: EditableService }) {
  const router = useRouter();
  const [saved, setSaved] = useState(service);
  const [values, setValues] = useState(() => toForm(service));
  const [busy, setBusy] = useState<null | "save" | "delete">(null);
  // Пока идёт запрос и пока страница получает новую версию, форма заперта: иначе правки,
  // набранные в это время, затёр бы приход новой версии (сброс формы ниже)
  const [refreshing, startRefresh] = useTransition();
  const [lastAction, setLastAction] = useState<typeof busy>(null);
  const locked = busy !== null || refreshing;
  const pending = busy ?? (refreshing ? lastAction : null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Панель «Сохранить» прилипает к низу экрана; поле под ней докручиваем при переходе по Tab
  const saveBar = useRef<HTMLDivElement>(null);
  function keepAboveSaveBar(event: FocusEvent) {
    const bar = saveBar.current;
    if (!bar || bar.contains(event.target)) return;
    const overlap = event.target.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
    if (overlap > -8) window.scrollBy({ top: overlap + 16 });
  }

  // Сервер прислал новую версию (router.refresh после сохранения) — форма берёт её
  if (saved !== service) {
    setSaved(service);
    setValues(toForm(service));
  }

  // ── Что изменилось ────────────────────────────────────────────────────────────────────
  const problems: Partial<Record<"name" | "price" | "detailDescription", string>> = {};
  const patch: Record<string, unknown> = {};
  const showcasePatch: Partial<ServiceShowcaseFields> = {};

  const name = values.name.trim();
  if (name === "") problems.name = "Укажите название";
  if (name !== service.name) patch.name = name;
  const description = values.description.trim();
  if (description !== service.description) patch.description = description;
  const price = Number(values.price.trim());
  if (values.price.trim() === "" || !Number.isInteger(price)) problems.price = "Целое число рублей";
  else if (price < 0) problems.price = "Цена не может быть отрицательной";
  else if (price > SERVICE_LIMITS.price) problems.price = "Слишком большая цена";
  else if (price !== service.price) patch.price = price;
  if (values.unit !== service.unit) patch.unit = values.unit;
  if (values.isActive !== service.isActive) patch.isActive = values.isActive;

  const showcaseText = {
    displayName: textValue(values.displayName),
    detailDescription: textValue(values.detailDescription),
    schedule: textValue(values.schedule),
    note: textValue(values.note),
  };
  for (const key of Object.keys(showcaseText) as (keyof typeof showcaseText)[]) {
    if (showcaseText[key] !== service.showcase[key]) showcasePatch[key] = showcaseText[key];
  }
  const cardStatus = values.cardStatus === "" ? null : values.cardStatus;
  if (cardStatus !== service.showcase.cardStatus) showcasePatch.cardStatus = cardStatus;
  const details = values.details.map((item) => item.trim()).filter(Boolean);
  if (JSON.stringify(details) !== JSON.stringify(service.showcase.details)) showcasePatch.details = details;
  if (Object.keys(showcasePatch).length > 0) patch.showcase = showcasePatch;
  if (values.featured !== service.featured) patch.featured = values.featured;
  if (values.featured && showcaseText.detailDescription === null) problems.detailDescription = "Нужен, пока карточка показывается";

  const changed = Object.keys(patch).length > 0;
  const hasProblems = Object.keys(problems).length > 0;
  // Прошлые заявки показывают услугу по текущему списку: новое название и способ расчёта видны и в них
  const historyNote = service.usedInBookings && (patch.name !== undefined || patch.unit !== undefined);

  function set<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setMessage(null);
  }

  // ── Действия ──────────────────────────────────────────────────────────────────────────
  async function run(kind: "save" | "delete", action: () => Promise<boolean>) {
    setBusy(kind);
    setLastAction(kind);
    setMessage(null);
    try {
      if (await action()) startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(null);
    }
  }

  function save() {
    return run("save", async () => {
      const res = await sendJson(`/api/admin/services/${service.id}`, "PATCH", patch);
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: serviceErrorText(res.data) });
        return false;
      }
      setMessage({ kind: "ok", text: "Сохранено" });
      return true;
    });
  }

  function remove() {
    setConfirmDelete(false);
    return run("delete", async () => {
      const res = await sendJson(`/api/admin/services/${service.id}`, "DELETE");
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: serviceErrorText(res.data) });
        return false;
      }
      router.push("/admin/services");
      return false;
    });
  }

  // ── Разметка ──────────────────────────────────────────────────────────────────────────
  const input = (key: "name" | "price" | "displayName" | "schedule" | "note", max: number, props: { inputMode?: "numeric" } = {}) => (
    <input
      id={`field-${key}`}
      value={values[key]}
      maxLength={max}
      inputMode={props.inputMode}
      onChange={(e) => set(key, e.target.value)}
      aria-invalid={key in problems ? true : undefined}
      aria-describedby={`field-${key}-hint`}
      className={fieldClass}
    />
  );
  const canFeature = values.featured || showcaseText.detailDescription !== null;
  const cover = service.images[0] ?? null;
  const cardTitle = showcaseText.displayName ?? (name || service.name);

  return (
    <div className="flex flex-col gap-6 pb-24" onFocus={keepAboveSaveBar}>
      <div>
        <Link href="/admin/services" className="text-sm text-accent hover:underline">
          ← Услуги
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold break-words">{service.name}</h1>
          <ServiceBadges isActive={service.isActive} featured={service.featured} />
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed || hasProblems || locked) return;
          void save();
        }}
        className="flex flex-col gap-6"
        noValidate
      >
        <fieldset disabled={locked} aria-busy={locked} className="flex flex-col gap-6 min-w-0">
          <Group title="В форме заявки" intro="Как гость выбирает услугу в заявке и как она считается в стоимости.">
            <Field id="field-name" label="Название" hint="Так услугу видит гость в форме заявки и в письмах, а вы — в заявках и бронированиях." problem={problems.name}>
              {input("name", SERVICE_LIMITS.name)}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="field-price" label="Цена, ₽" hint="Целое число. Новая цена — для новых заявок; у созданных сумма не меняется." problem={problems.price}>
                {input("price", 9, { inputMode: "numeric" })}
              </Field>
              <Field id="field-unit" label="Как считать" hint="Разово за бронь, за каждую ночь, с каждого гостя или с гостя за ночь.">
                <select
                  id="field-unit"
                  value={values.unit}
                  onChange={(e) => set("unit", e.target.value as ServiceUnit)}
                  aria-describedby="field-unit-hint"
                  className={fieldClass}
                >
                  {SERVICE_UNITS.map((value) => (
                    <option key={value} value={value}>
                      {UNIT_LABELS[value]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {historyNote && (
              <p role="note" className="rounded-xl bg-amber-50 text-amber-900 px-4 py-3 text-sm max-w-3xl">
                Услуга уже есть в заявках. Прошлые заявки показывают её по текущему списку: новое название и способ расчёта
                будут видны и в них — в карточке заявки, на странице гостя и в следующих письмах. Сумма прошлых заявок не
                меняется.
              </p>
            )}
            <Field id="field-description" label="Короткое описание" hint="Сейчас видно только здесь, в админке. На странице «Услуги» показывается текст карточки ниже.">
              <textarea
                id="field-description"
                rows={2}
                maxLength={SERVICE_LIMITS.description}
                value={values.description}
                onChange={(e) => set("description", e.target.value)}
                aria-describedby="field-description-hint"
                className={fieldClass}
              />
            </Field>
            <Toggle
              id="field-active"
              checked={values.isActive}
              onChange={(checked) => set("isActive", checked)}
              label="Предлагать гостям в форме заявки"
              hint={
                values.isActive
                  ? "Гость может добавить услугу к заявке на сайте, а вы — к брони в админке."
                  : "Гостю не предлагается. Заявки и бронирования, где она уже выбрана, не меняются."
              }
            />
          </Group>

          <Group
            title="Карточка на странице «Услуги»"
            intro="Карточка в блоке «Ключевые услуги». Показывается независимо от формы заявки: у услуги, которую гостю сейчас не предлагают, карточка будет без цены."
          >
            <Field id="field-displayName" label="Заголовок карточки" hint={`Необязательно. Пусто — карточка показывает название услуги «${name || service.name}».`}>
              {input("displayName", SERVICE_LIMITS.displayName)}
            </Field>
            <Field id="field-detailDescription" label="Текст карточки" hint="Нужен, чтобы показывать карточку." problem={problems.detailDescription}>
              <textarea
                id="field-detailDescription"
                rows={4}
                maxLength={SERVICE_LIMITS.detailDescription}
                value={values.detailDescription}
                onChange={(e) => set("detailDescription", e.target.value)}
                aria-invalid={problems.detailDescription ? true : undefined}
                aria-describedby="field-detailDescription-hint"
                className={fieldClass}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="field-cardStatus" label="Бейдж" hint="Метка на карточке. С ценой не сверяется — выберите ту, что верна для гостя.">
                <select
                  id="field-cardStatus"
                  value={values.cardStatus}
                  onChange={(e) => set("cardStatus", e.target.value as ServiceStatus | "")}
                  aria-describedby="field-cardStatus-hint"
                  className={fieldClass}
                >
                  <option value="">Без бейджа</option>
                  {CARD_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {CARD_STATUS_LABELS[value]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="field-schedule" label="Расписание" hint="Например: «Ежедневно 7:30–11:00». Необязательно.">
                {input("schedule", SERVICE_LIMITS.schedule)}
              </Field>
            </div>
            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-sm font-medium">Короткие факты</legend>
              <p className="text-xs opacity-60">
                До {SERVICE_LIMITS.details} коротких строк под текстом, например «По предварительной заявке». Цену сюда не пишите —
                она показывается сама.
              </p>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                {values.details.map((detail, index) => (
                  <input
                    key={index}
                    value={detail}
                    maxLength={SERVICE_LIMITS.detail}
                    aria-label={`Факт ${index + 1}`}
                    onChange={(e) => {
                      const next = [...values.details];
                      next[index] = e.target.value;
                      set("details", next);
                    }}
                    className={fieldClass}
                  />
                ))}
              </div>
            </fieldset>
            <Field id="field-note" label="Примечание" hint="Мелкая строка под фактами. Необязательно.">
              {input("note", SERVICE_LIMITS.note)}
            </Field>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium">Фото</p>
              {cover ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                  <div className="relative w-40 aspect-[4/3] rounded-xl overflow-hidden bg-black/5 shrink-0">
                    <Image src={cover.path} alt={cover.alt ?? cardTitle} fill unoptimized className="object-cover" />
                  </div>
                  <div className="text-xs opacity-70 max-w-sm flex flex-col gap-1">
                    <p>Описание фото для незрячих: «{cover.alt ?? cardTitle}».</p>
                    <p className="opacity-80">
                      Фото задано при настройке сайта. Заменить его можно будет после появления управления фотографиями.
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-xs opacity-60">Без фото — на сайте карточка будет только с текстом.</p>
              )}
            </div>
            <Toggle
              id="field-featured"
              checked={values.featured}
              disabled={!canFeature}
              onChange={(checked) => set("featured", checked)}
              label="Показывать в «Ключевых услугах»"
              hint={
                !canFeature
                  ? "Чтобы показывать карточку, заполните текст карточки."
                  : values.featured
                    ? "Карточка на странице «Услуги». Её место в блоке — на странице «Услуги» в админке. Если выключить, карточка исчезнет, а тексты сохранятся."
                    : "Карточки на сайте нет. Тексты сохраняются; при включении карточка встанет в конец блока."
              }
            />
            {values.featured && !values.isActive && (
              <p className="text-sm opacity-70">Услуга не предлагается в форме заявки — карточка будет показываться без цены.</p>
            )}
          </Group>
        </fieldset>

        {/* Сохранение — внизу экрана, чтобы не листать форму */}
        <div ref={saveBar} className="sticky bottom-0 z-10 -mx-1 rounded-2xl bg-card/95 backdrop-blur shadow-md p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={locked || !changed || hasProblems} className={primaryButton}>
              {pending === "save" ? "Сохраняем…" : "Сохранить"}
            </button>
            {changed && (
              <button
                type="button"
                onClick={() => {
                  setValues(toForm(service));
                  setMessage(null);
                }}
                disabled={locked}
                className={secondaryButton}
              >
                Отменить изменения
              </button>
            )}
            {hasProblems && <span className="text-sm text-red-600">Исправьте отмеченные поля</span>}
          </div>
          <div aria-live="polite">
            {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
          </div>
        </div>
      </form>

      <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3" aria-label="Удаление">
        <h2 className="text-lg font-semibold">Удаление</h2>
        {service.usedInBookings || service.inDeveloperBlocks ? (
          <div className="flex flex-col gap-2 text-sm max-w-3xl">
            <p>{service.usedInBookings ? HAS_HISTORY_TEXT : IN_DEVELOPER_BLOCKS_TEXT}</p>
            <p className="opacity-70">
              {service.isActive
                ? "Если услуга больше не нужна гостям, выключите «Предлагать гостям в форме заявки» и сохраните."
                : "Услуга уже не предлагается гостям."}
            </p>
          </div>
        ) : confirmDelete ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium">Удалить услугу «{service.name}» насовсем? Вернуть её будет нельзя.</p>
            <div className="flex gap-2">
              <button type="button" ref={(el) => el?.focus()} onClick={() => setConfirmDelete(false)} disabled={locked} className={secondaryButton}>
                Нет
              </button>
              <button type="button" onClick={remove} disabled={locked} className={dangerButton}>
                {pending === "delete" ? "Удаляем…" : "Да, удалить"}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm opacity-70 max-w-2xl">
              Услуги нет ни в одной заявке — её можно удалить. Если нужно лишь временно не предлагать, выключите «Предлагать
              гостям в форме заявки».
            </p>
            <button type="button" onClick={() => setConfirmDelete(true)} disabled={locked} className={`${secondaryButton} text-red-700`}>
              Удалить услугу
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function Group({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {intro && <p className="mt-1 text-sm opacity-60 max-w-3xl">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function Field({ id, label, hint, problem, children }: { id: string; label: string; hint?: ReactNode; problem?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0 scroll-mt-6">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {/* Есть всегда: на него ссылается aria-describedby поля */}
      <p id={`${id}-hint`} className={problem ? "text-xs text-red-600" : hint ? "text-xs opacity-60" : "sr-only"}>
        {problem ?? hint}
      </p>
    </div>
  );
}

function Toggle({
  id,
  checked,
  disabled,
  onChange,
  label,
  hint,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="inline-flex items-center gap-2 text-sm font-medium w-fit">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={`${id}-hint`}
          className="h-4 w-4 accent-[var(--accent)]"
        />
        {label}
      </label>
      <p id={`${id}-hint`} className="text-xs opacity-60">
        {hint}
      </p>
    </div>
  );
}
