"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FocusEvent } from "react";
import { MediaListField } from "@/components/admin/media/MediaListField";
import {
  buildExpandedPatch,
  ExpandedServiceEditor,
  toExpandedForm,
  withCurrentMedia,
  type ExpandedBase,
  type ExpandedForm,
} from "@/components/admin/services/ExpandedServiceEditor";
import { dangerButton, fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { ServiceFactsEditor, type ServiceFactForm } from "@/components/admin/services/ServiceFactsEditor";
import {
  Field,
  Group,
  HAS_HISTORY_TEXT,
  IN_DEVELOPER_BLOCKS_TEXT,
  KEY_COMPOSITION_TEXT,
  ServiceBadges,
  serviceErrorText,
} from "@/components/admin/services/serviceAdmin";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import { serviceFactType, type ServiceFactKey } from "@/lib/serviceFacts";
import {
  CARD_STATUSES,
  CARD_STATUS_LABELS,
  SERVICE_LIMITS,
  SERVICE_POPUP_ACTIONS,
  SERVICE_POPUP_ACTION_LABELS,
  SERVICE_PUBLIC_LIMITS,
  SERVICE_REPRESENTATIONS,
  SERVICE_REPRESENTATION_LABELS,
  SERVICE_UNITS,
  UNIT_LABELS,
  type ServicePopupAction,
  type ServiceRepresentation,
  type ServiceShowcaseFields,
} from "@/lib/serviceFields";
import {
  keyCountAllowed,
  serviceCostMode,
  serviceFactsProblem,
  type ServiceCostMode,
  type ServiceFactChoice,
  type ServicePublicState,
} from "@/lib/servicePublicRules";
import { buildMediaPatch, SERVICE_MEDIA_ALT_MAX, SERVICE_MEDIA_MAX, toPhotoForms, type PhotoForm, type ServiceMediaImage } from "@/lib/serviceMedia";
import type { ExpandedConflictState, ServiceExpandedAdmin } from "@/lib/db/services";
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
  public: ServicePublicState;
  facts: ServiceFactChoice[];
  images: ServiceMediaImage[];
  /** Страница и промо расширенной услуги (C8) */
  expanded: ServiceExpandedAdmin;
  usedInBookings: boolean;
  inDeveloperBlocks: boolean;
}

interface FormValues {
  name: string;
  description: string;
  /** Бесплатно или платно; "" — не выбрано (непредлагаемая услуга с ценой 0, см. serviceCostMode) */
  costMode: ServiceCostMode | "";
  /** Цена платной услуги; у бесплатной не вводится */
  price: string;
  unit: ServiceUnit;
  isActive: boolean;
  visible: boolean;
  representation: ServiceRepresentation | "";
  category: ServiceCategoryKey | "";
  cardStatus: ServiceStatus | "";
  displayName: string;
  detailDescription: string;
  facts: ServiceFactForm[];
  popupEnabled: boolean;
  popupDescription: string;
  popupAction: ServicePopupAction;
  /** Фото по порядку: первое — главное. Правятся в форме, пишутся по «Сохранить» */
  photos: PhotoForm[];
  /** Страница и промо расширенной услуги (C8) */
  expanded: ExpandedForm;
}

function toForm(service: EditableService): FormValues {
  return {
    name: service.name,
    description: service.description,
    costMode: serviceCostMode(service.isActive, service.price) ?? "",
    price: service.price > 0 ? String(service.price) : "",
    unit: service.unit,
    isActive: service.isActive,
    visible: service.public.visible,
    representation: service.public.representation ?? "",
    category: service.public.category ?? "",
    cardStatus: service.showcase.cardStatus ?? "",
    displayName: service.showcase.displayName ?? "",
    detailDescription: service.showcase.detailDescription ?? "",
    facts: service.facts.map((fact) => ({ key: fact.key, value: fact.value ?? "" })),
    popupEnabled: service.public.popupEnabled,
    popupDescription: service.public.popupDescription ?? "",
    popupAction: service.public.popupAction,
    photos: toPhotoForms(service.images),
    expanded: toExpandedForm(service.expanded),
  };
}

const expandedBaseOf = (service: EditableService): ExpandedBase => ({ pageMedia: service.expanded.pageMedia, features: service.expanded.features });

/** Текст, как его хранит база: обрезан по краям, пустой — null */
function textValue(raw: string): string | null {
  const value = raw.trim();
  return value === "" ? null : value;
}

/** Факты формы так, как их пишет запись: у «Стоимости» предлагаемой услуги значения нет */
function factChoices(facts: ServiceFactForm[], isActive: boolean): ServiceFactChoice[] {
  return facts.map((fact) => ({
    key: fact.key,
    value: isActive && serviceFactType(fact.key).source === "booking_price" ? null : textValue(fact.value),
  }));
}

/** Подсказка к выбранному представлению */
function representationHint(representation: ServiceRepresentation | "", keyCount: number): string {
  switch (representation) {
    case "ordinary":
      return "Строка в списке «Ещё для вашего комфорта» в выбранной категории: в списке видно только заголовок. Если включить подробности, строка откроет окно с текстом подробностей, фото, статусом и фактами.";
    case "key":
      return `Крупная карточка с фото в блоке «Ключевые услуги». ${KEY_COMPOSITION_TEXT} Сейчас показано: ${keyCount}. Состав и порядок блока — в разделе «Ключевые услуги» на странице «Услуги».`;
    case "expanded":
      return `Промо-блок на странице «Услуги» и отдельная страница услуги — заполните раздел «Страница и промо» ниже. Окно подробностей не используется. Показанных расширенных может быть до ${SERVICE_PUBLIC_LIMITS.expandedMax}.`;
    default:
      return "Как услуга выглядит на странице «Услуги». Нужно, чтобы показывать её на сайте.";
  }
}

/**
 * Где на сайте видны факты — по представлению и по тому, включены ли подробности. Без подробностей
 * не обещаем окно, которого нет
 */
function factsNote(representation: ServiceRepresentation | null, popupEnabled: boolean): string | undefined {
  const inPopup = popupEnabled ? "в окне подробностей — все." : "остальные видны в окне подробностей, если его включить.";
  if (representation === "key") return `На ключевой карточке — первые ${SERVICE_PUBLIC_LIMITS.keyCardFacts} факта по порядку; ${inPopup}`;
  if (representation === "ordinary")
    return popupEnabled ? "В строке списка факты не показываются — все они в окне подробностей." : "В строке списка факты не показываются; они видны в окне подробностей, если его включить.";
  if (representation === "expanded") return "У расширенной услуги — все в первом экране её страницы, по порядку.";
  return undefined;
}

type ProblemKey =
  | "name"
  | "cost"
  | "price"
  | "representation"
  | "category"
  | "detailDescription"
  | "image"
  | "popupDescription"
  | "composition"
  | "expanded"
  | "slug";

/**
 * Редактор услуги. Два независимых контекста (шаг C3): «Предложение в заявке» (is_active, цена,
 * способ расчёта, порядок — список) и «На сайте» (показ, представление, категория, статус,
 * заголовок, текст карточки, факты, подробности). Один не включает и не выключает другой;
 * выключенный показ ничего не стирает. Проверки на сервере (lib/db/services.ts) — основные: форма
 * только подсказывает.
 */
/** Категория для выбора: название на сайте и показ, в порядке сайта */
export interface CategoryOption {
  key: ServiceCategoryKey;
  name: string;
  enabled: boolean;
}

export function ServiceEditor({
  service,
  counts,
  categories,
}: {
  service: EditableService;
  counts: { key: number; expanded: number };
  categories: CategoryOption[];
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(service);
  const [values, setValues] = useState(() => toForm(service));
  // Фото так, как их отдал сервер: от них считается, менял ли владелец фото, и они же уходят в
  // PATCH как expected. Обновляются приходом новой версии или явным «Показать актуальные фото»
  const [mediaBase, setMediaBase] = useState<ServiceMediaImage[]>(service.images);
  // Идёт загрузка фото: сохранять рано — файла ещё нет в списке
  const [uploadBusy, setUploadBusy] = useState(false);
  // Сервер ответил 409: фото изменили в другой вкладке; здесь — их актуальный список
  const [staleMedia, setStaleMedia] = useState<ServiceMediaImage[] | null>(null);
  // То же для фото мест и пунктов страницы расширенной (C8): база для expected и актуальное при 409
  const [expandedBase, setExpandedBase] = useState<ExpandedBase>(() => expandedBaseOf(service));
  const [staleExpanded, setStaleExpanded] = useState<ExpandedConflictState | null>(null);
  // Идущие загрузки в местах страницы: ключ — место или пункт
  const [expandedUploads, setExpandedUploads] = useState<ReadonlySet<string>>(() => new Set());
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
    setMediaBase(service.images);
    setStaleMedia(null);
    setExpandedBase(expandedBaseOf(service));
    setStaleExpanded(null);
  }

  // ── Что изменилось ────────────────────────────────────────────────────────────────────
  const problems: Partial<Record<ProblemKey, string>> = {};
  const factProblems: Partial<Record<ServiceFactKey, string>> = {};
  const patch: Record<string, unknown> = {};
  const showcasePatch: Partial<ServiceShowcaseFields> = {};
  const publicPatch: Partial<ServicePublicState> = {};

  const name = values.name.trim();
  if (name === "") problems.name = "Укажите название";
  if (name !== service.name) patch.name = name;
  const description = values.description.trim();
  if (description !== service.description) patch.description = description;
  // Стоимость в заявке — только у предлагаемой: «Бесплатно» пишет 0, «Платно» — цену больше 0.
  // Непредлагаемой цену не трогаем: она понадобится, только если снова предлагать
  let price: number | null = null;
  if (values.isActive) {
    const typed = values.price.trim();
    const typedPrice = Number(typed);
    if (values.costMode === "") problems.cost = "Выберите, бесплатная это услуга или платная";
    else if (values.costMode === "free") price = 0;
    else if (typed === "" || (Number.isInteger(typedPrice) && typedPrice <= 0)) problems.price = "Для платной услуги укажите цену больше 0 ₽";
    else if (!Number.isInteger(typedPrice)) problems.price = "Целое число рублей";
    else if (typedPrice > SERVICE_LIMITS.price) problems.price = "Слишком большая цена";
    else price = typedPrice;
    // Включение услуги с ценой 0 сервер принимает только с явной ценой в той же правке
    if (price !== null && (price !== service.price || (!service.isActive && price === 0))) patch.price = price;
    if (values.costMode === "paid" && values.unit !== service.unit) patch.unit = values.unit;
  }
  if (values.isActive !== service.isActive) patch.isActive = values.isActive;

  const showcaseText = {
    displayName: textValue(values.displayName),
    detailDescription: textValue(values.detailDescription),
  };
  for (const key of Object.keys(showcaseText) as (keyof typeof showcaseText)[]) {
    if (showcaseText[key] !== service.showcase[key]) showcasePatch[key] = showcaseText[key];
  }
  const cardStatus = values.cardStatus === "" ? null : values.cardStatus;
  if (cardStatus !== service.showcase.cardStatus) showcasePatch.cardStatus = cardStatus;
  if (Object.keys(showcasePatch).length > 0) patch.showcase = showcasePatch;

  const next: ServicePublicState = {
    visible: values.visible,
    representation: values.representation === "" ? null : values.representation,
    category: values.category === "" ? null : values.category,
    popupEnabled: values.popupEnabled,
    popupDescription: textValue(values.popupDescription),
    popupAction: values.popupAction,
  };
  for (const key of Object.keys(next) as (keyof ServicePublicState)[]) {
    if (next[key] !== service.public[key]) (publicPatch as Record<string, unknown>)[key] = next[key];
  }
  if (Object.keys(publicPatch).length > 0) patch.public = publicPatch;

  const facts = factChoices(values.facts, values.isActive);
  if (JSON.stringify(facts) !== JSON.stringify(service.facts)) patch.facts = facts;
  // Фото уходят в PATCH, только если владелец их менял; вместе с тем, на что он опирался
  const mediaPatch = buildMediaPatch(mediaBase, values.photos);
  if (mediaPatch) patch.media = mediaPatch;
  // Страница и промо расширенной: только изменённое; готовность — по форме (окончательно — сервер)
  const shownExpandedNext = values.visible && values.representation === "expanded";
  const expanded = buildExpandedPatch(service.expanded, expandedBase, values.expanded, values.isActive, values.representation === "expanded");
  Object.assign(patch, expanded.patch);

  // ── Подсказки до сохранения (окончательно проверяет сервер) ─────────────────────────────
  const shownKey = next.visible && next.representation === "key";
  if (next.visible && next.representation === null) problems.representation = "Выберите представление, чтобы показывать услугу на сайте";
  if (next.visible && next.representation === "ordinary" && next.category === null) problems.category = "Выберите категорию для обычной услуги";
  const teaserLength = showcaseText.detailDescription?.length ?? 0;
  if (shownKey && showcaseText.detailDescription === null) problems.detailDescription = "Нужен ключевой услуге на сайте";
  else if (shownKey && teaserLength > SERVICE_PUBLIC_LIMITS.keyTeaserMax) {
    problems.detailDescription = `Для ключевой карточки — не больше ${SERVICE_PUBLIC_LIMITS.keyTeaserMax} символов, сейчас ${teaserLength}. Сократите текст.`;
  }
  if (shownKey && values.photos.length === 0) problems.image = "Ключевой услуге нужно фото. Добавьте его ниже или не показывайте услугу ключевой.";
  if (next.popupEnabled && next.popupDescription === null) problems.popupDescription = "Нужен, пока подробности включены";
  const wasKey = service.public.visible && service.public.representation === "key";
  const wasExpanded = service.public.visible && service.public.representation === "expanded";
  const shownExpanded = next.visible && next.representation === "expanded";
  if (wasKey !== shownKey && !keyCountAllowed(counts.key + (shownKey ? 1 : -1))) {
    problems.composition = `${KEY_COMPOSITION_TEXT} После сохранения их стало бы ${counts.key + (shownKey ? 1 : -1)}. Состав блока целиком меняется в разделе «Ключевые услуги» на странице «Услуги».`;
  }
  if (!wasExpanded && shownExpanded && counts.expanded + 1 > SERVICE_PUBLIC_LIMITS.expandedMax) {
    problems.composition = `Расширенных услуг на сайте может быть не больше ${SERVICE_PUBLIC_LIMITS.expandedMax} — сейчас их уже ${counts.expanded}.`;
  }
  const factsProblem = patch.facts !== undefined || patch.isActive !== undefined ? serviceFactsProblem(facts, values.isActive) : null;
  if (factsProblem?.code === "price_value_required") {
    factProblems.price = "Услуга больше не предлагается в заявке — укажите стоимость для сайта сами или уберите этот факт";
  } else if (factsProblem && "key" in factsProblem) {
    factProblems[factsProblem.key] = factsProblem.code === "duplicate" ? "Выбран дважды" : "Заполните значение или уберите факт";
  }

  if (shownExpandedNext && expanded.readiness.length > 0) problems.expanded = "Заполните обязательное в разделе «Страница и промо»";
  if (expanded.slugProblem) problems.slug = expanded.slugProblem;

  const changed = Object.keys(patch).length > 0;
  const hasProblems = Object.keys(problems).length > 0 || Object.keys(factProblems).length > 0 || Object.keys(expanded.infoProblems).length > 0;
  // Загрузки в местах страницы: только живых мест (убранный пункт уносит свою загрузку)
  const liveUploadKeys = new Set(["hero", "about", "promo", "gallery", ...values.expanded.features.map((feature) => `feature-${feature.key}`)]);
  const busyUploads = uploadBusy || [...expandedUploads].some((key) => liveUploadKeys.has(key));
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
      if (res.status === 409 && res.data.error === "expanded_conflict") {
        // Форма остаётся как есть; «Показать актуальные» возьмёт фото мест и пункты с сервера
        setStaleExpanded(res.data.current as ExpandedConflictState);
        setMessage({ kind: "error", text: serviceErrorText(res.data) });
        return false;
      }
      if (res.status === 409 && res.data.error === "media_conflict") {
        // Форму не трогаем: набранный текст и свои правки фото остаются на месте, ничего не записано
        setStaleMedia(Array.isArray(res.data.current) ? (res.data.current as ServiceMediaImage[]) : []);
        setMessage({ kind: "error", text: serviceErrorText(res.data) });
        return false;
      }
      if (res.status !== 200) {
        setMessage({ kind: "error", text: serviceErrorText(res.data) });
        return false;
      }
      setStaleMedia(null);
      setStaleExpanded(null);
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

  /** Взять фото мест и пункты страницы, какими они сейчас на сервере; тексты формы остаются */
  function takeCurrentExpanded() {
    if (!staleExpanded) return;
    setExpandedBase(staleExpanded);
    setValues((current) => ({ ...current, expanded: withCurrentMedia(current.expanded, staleExpanded) }));
    setStaleExpanded(null);
    setMessage(null);
  }

  function markUpload(key: string, busy: boolean) {
    setExpandedUploads((current) => {
      if (current.has(key) === busy) return current;
      const next = new Set(current);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  /** Взять фото, какими они сейчас на сервере; набранный текст и остальные поля не трогаются */
  function takeCurrentPhotos() {
    if (!staleMedia) return;
    setMediaBase(staleMedia);
    setValues((current) => ({ ...current, photos: toPhotoForms(staleMedia) }));
    setStaleMedia(null);
    setMessage(null);
  }

  // ── Разметка ──────────────────────────────────────────────────────────────────────────
  const input = (key: "name" | "price" | "displayName", max: number, props: { inputMode?: "numeric" } = {}) => (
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
  const cardTitle = showcaseText.displayName ?? (name || service.name);
  // Состав блока ломает переключатель показа — ошибка под ним; иначе — под представлением
  const compositionAtToggle = problems.composition !== undefined && values.representation === (service.public.representation ?? "");
  const teaserHint =
    next.representation === "key"
      ? `Короткий текст ключевой карточки, до ${SERVICE_PUBLIC_LIMITS.keyTeaserMax} символов: сейчас ${teaserLength}. На карточке видны не больше двух строк. Нужен, чтобы показывать её на сайте.`
      : next.representation === "ordinary"
        ? "У обычной услуги в списке на сайте не показывается — пригодится, если сменить представление."
        : "Короткий текст карточки. Ключевой услуге он обязателен.";

  const chosenCategory = categories.find((category) => category.key === values.category);
  const categoryHint =
    chosenCategory && !chosenCategory.enabled
      ? "Эта категория сейчас скрыта на сайте: услуга появится в списке, когда категорию снова включат."
      : "Категории готовые; их названия, порядок и показ — в разделе «Ещё для вашего комфорта» на странице «Услуги». В другой категории услуга встаёт в конец.";

  return (
    <div className="flex flex-col gap-6 pb-24" onFocus={keepAboveSaveBar}>
      <div>
        <Link href="/admin/services" className="text-sm text-accent hover:underline">
          ← Услуги
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold break-words">{service.name}</h1>
          <ServiceBadges
            isActive={service.isActive}
            publicState={service.public}
            category={categories.find((category) => category.key === service.public.category)}
          />
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed || hasProblems || locked || busyUploads) return;
          void save();
        }}
        className="flex flex-col gap-6"
        noValidate
      >
        <fieldset disabled={locked} aria-busy={locked} className="flex flex-col gap-6 min-w-0">
          <Group title="Предложение в заявке" intro="Как гость выбирает услугу в заявке и как она считается в стоимости.">
            <Toggle
              id="field-active"
              checked={values.isActive}
              onChange={(checked) => set("isActive", checked)}
              label="Предлагать гостям в форме заявки"
              hint={
                values.isActive
                  ? "Гость может добавить услугу к заявке на сайте, а вы — к брони в админке. Место в форме — в списке «Порядок в форме заявки»."
                  : "Гостю не предлагается. Заявки и бронирования, где она уже выбрана, не меняются. Показ на сайте от этого не зависит."
              }
            />
            {values.isActive ? (
              <fieldset className="flex flex-col gap-3 min-w-0" aria-describedby="field-cost-hint">
                <legend className="text-sm font-medium mb-1.5">Стоимость услуги</legend>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["free", "Бесплатно"],
                      ["paid", "Платно"],
                    ] as const
                  ).map(([mode, label]) => (
                    <label
                      key={mode}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-black/10 px-4 text-sm cursor-pointer transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/50"
                    >
                      <input
                        type="radio"
                        name="field-cost-mode"
                        value={mode}
                        checked={values.costMode === mode}
                        onChange={() => set("costMode", mode)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <p id="field-cost-hint" className={problems.cost ? "text-xs text-red-600" : "text-xs opacity-60"}>
                  {problems.cost ??
                    (values.costMode === "free"
                      ? "Гость сможет добавить услугу без доплаты."
                      : "Цена и способ расчёта попадут в заявку; новая цена — для новых заявок, у созданных сумма не меняется.")}
                </p>
                {values.costMode === "paid" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="field-price" label="Цена, ₽" hint="Целое число больше 0." problem={problems.price}>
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
                )}
              </fieldset>
            ) : (
              <p className="text-xs opacity-60">Стоимость и способ расчёта задаются, когда услуга предлагается в заявке.</p>
            )}
            <Field id="field-name" label="Название" hint="Так услугу видит гость в форме заявки и в письмах, а вы — в заявках и бронированиях." problem={problems.name}>
              {input("name", SERVICE_LIMITS.name)}
            </Field>
            {historyNote && (
              <p role="note" className="rounded-xl bg-amber-50 text-amber-900 px-4 py-3 text-sm max-w-3xl">
                Услуга уже есть в заявках. Прошлые заявки показывают её по текущему списку: новое название и способ расчёта
                будут видны и в них — в карточке заявки, на странице гостя и в следующих письмах. Сумма прошлых заявок не
                меняется.
              </p>
            )}
            <Field id="field-description" label="Короткое описание" hint="Видно только здесь, в админке.">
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
          </Group>

          <Group
            title="На сайте"
            intro="Как услуга показана на странице «Услуги». Не зависит от заявки: услугу можно показывать, не предлагая в заявке, и наоборот."
          >
            <Toggle
              id="field-visible"
              checked={values.visible}
              onChange={(checked) => set("visible", checked)}
              label="Показывать на сайте"
              hint={
                values.visible
                  ? "Услуга будет на странице «Услуги» в выбранном представлении."
                  : "Услуги нет на сайте. Представление, категория, факты и подробности сохраняются и вернутся при включении."
              }
              problem={compositionAtToggle ? problems.composition : undefined}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                id="field-representation"
                label="Представление на сайте"
                hint={representationHint(values.representation, counts.key)}
                problem={problems.representation ?? (compositionAtToggle ? undefined : problems.composition)}
              >
                <select
                  id="field-representation"
                  value={values.representation}
                  onChange={(e) => set("representation", e.target.value as ServiceRepresentation | "")}
                  aria-invalid={problems.representation || (problems.composition && !compositionAtToggle) ? true : undefined}
                  aria-describedby="field-representation-hint"
                  className={fieldClass}
                >
                  <option value="">Не выбрано</option>
                  {SERVICE_REPRESENTATIONS.map((value) => (
                    <option key={value} value={value}>
                      {SERVICE_REPRESENTATION_LABELS[value]}
                    </option>
                  ))}
                </select>
              </Field>
              {values.representation === "ordinary" && (
                <Field id="field-category" label="Категория" hint={categoryHint} problem={problems.category}>
                  <select
                    id="field-category"
                    value={values.category}
                    onChange={(e) => set("category", e.target.value as ServiceCategoryKey | "")}
                    aria-invalid={problems.category ? true : undefined}
                    aria-describedby="field-category-hint"
                    className={fieldClass}
                  >
                    <option value="">Не выбрана</option>
                    {categories.map((category) => (
                      <option key={category.key} value={category.key}>
                        {category.enabled ? category.name : `${category.name} — скрыта на сайте`}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="field-cardStatus" label="Статус услуги" hint="Метка на карточке. С ценой не сверяется — выберите ту, что верна для гостя.">
                <select
                  id="field-cardStatus"
                  value={values.cardStatus}
                  onChange={(e) => set("cardStatus", e.target.value as ServiceStatus | "")}
                  aria-describedby="field-cardStatus-hint"
                  className={fieldClass}
                >
                  <option value="">Без статуса</option>
                  {CARD_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {CARD_STATUS_LABELS[value]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="field-displayName" label="Заголовок на сайте" hint={`Необязательно. Пусто — на сайте название услуги «${name || service.name}».`}>
                {input("displayName", SERVICE_LIMITS.displayName)}
              </Field>
            </div>
            <Field id="field-detailDescription" label="Текст карточки" hint={teaserHint} problem={problems.detailDescription}>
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
            <div className="flex flex-col gap-2">
              <MediaListField
                id="field-photos"
                label="Фото"
                hint={`${
                  values.representation === "expanded"
                    ? "Фото карточки и окна подробностей: у расширенной услуги на сайте не используются — у её страницы и промо свои фото ниже. "
                    : ""
                }Первое фото — главное. Описание нужно для незрячих посетителей и показывается там, где фото не загрузилось. Убранное фото остаётся в хранилище и удаляется автоматически, если нигде не используется.`}
                items={values.photos}
                onChange={(update) => {
                  setValues((current) => ({ ...current, photos: update(current.photos) }));
                  setMessage(null);
                }}
                fallbackAlt={cardTitle}
                max={SERVICE_MEDIA_MAX}
                altMax={SERVICE_MEDIA_ALT_MAX}
                problem={problems.image}
                onBusyChange={setUploadBusy}
              />
              {mediaPatch && !staleMedia && <p className="text-xs text-amber-800">Изменения фото ещё не сохранены — нажмите «Сохранить».</p>}
              {staleMedia && (
                <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
                  <p>Фото этой услуги изменили в другой вкладке. Ничего не сохранено; набранный текст и ваши правки остались в форме.</p>
                  <button type="button" onClick={takeCurrentPhotos} disabled={locked} className={secondaryButton}>
                    Показать актуальные фото
                  </button>
                </div>
              )}
            </div>

            <ServiceFactsEditor
              note={factsNote(next.representation, next.popupEnabled)}
              facts={values.facts}
              onChange={(facts) => set("facts", facts)}
              isActive={values.isActive}
              price={price}
              unit={values.unit}
              problems={factProblems}
            />

            <fieldset className="flex flex-col gap-3 rounded-xl border border-black/10 p-4">
              <legend className="px-1 text-sm font-medium">Подробности</legend>
              <p className="text-xs opacity-60 max-w-3xl">
                Окно, которое гость откроет на странице «Услуги», нажав на ключевую карточку или строку обычной
                услуги. В окне — заголовок, фото, статус и факты услуги (те же, что выше) и этот текст; текст
                карточки в окне не повторяется. У расширенной услуги окно не используется.
              </p>
              <Toggle
                id="field-popupEnabled"
                checked={values.popupEnabled}
                onChange={(checked) => set("popupEnabled", checked)}
                label="Показывать подробности"
                hint={values.popupEnabled ? "Нужен текст подробностей." : "Выключено. Текст и действие сохраняются."}
              />
              <Field id="field-popupDescription" label="Текст подробностей" hint="Обычный текст без оформления." problem={problems.popupDescription}>
                <textarea
                  id="field-popupDescription"
                  rows={4}
                  maxLength={SERVICE_LIMITS.popupDescription}
                  value={values.popupDescription}
                  onChange={(e) => set("popupDescription", e.target.value)}
                  aria-invalid={problems.popupDescription ? true : undefined}
                  aria-describedby="field-popupDescription-hint"
                  className={fieldClass}
                />
              </Field>
              <Field id="field-popupAction" label="Действие после просмотра" hint="Кнопка под подробностями. «Связаться с отелем» ведёт на страницу контактов отеля.">
                <select
                  id="field-popupAction"
                  value={values.popupAction}
                  onChange={(e) => set("popupAction", e.target.value as ServicePopupAction)}
                  aria-describedby="field-popupAction-hint"
                  className={`${fieldClass} sm:max-w-xs`}
                >
                  {SERVICE_POPUP_ACTIONS.map((value) => (
                    <option key={value} value={value}>
                      {SERVICE_POPUP_ACTION_LABELS[value]}
                    </option>
                  ))}
                </select>
              </Field>
            </fieldset>
          </Group>

          {(values.representation === "expanded" || service.public.representation === "expanded") && (
            <ExpandedServiceEditor
              form={values.expanded}
              onChange={(update) => {
                setValues((current) => ({ ...current, expanded: update(current.expanded) }));
                setMessage(null);
              }}
              saved={service.expanded}
              stale={staleExpanded !== null}
              onTakeCurrent={takeCurrentExpanded}
              locked={locked}
              shown={shownExpandedNext}
              result={expanded}
              titles={{ displayName: showcaseText.displayName, name: name || service.name }}
              isActive={values.isActive}
              price={price}
              unit={values.unit}
              onBusyChange={markUpload}
            />
          )}
        </fieldset>

        {/* Сохранение — внизу экрана, чтобы не листать форму */}
        <div ref={saveBar} className="sticky bottom-0 z-10 -mx-1 rounded-2xl bg-card/95 backdrop-blur shadow-md p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={locked || busyUploads || !changed || hasProblems} className={primaryButton}>
              {pending === "save" ? "Сохраняем…" : busyUploads ? "Идёт загрузка фото…" : "Сохранить"}
            </button>
            {changed && (
              <button
                type="button"
                onClick={() => {
                  setValues({ ...toForm(service), photos: toPhotoForms(mediaBase), expanded: withCurrentMedia(toExpandedForm(service.expanded), expandedBase) });
                  setStaleMedia(null);
                  setStaleExpanded(null);
                  setMessage(null);
                }}
                disabled={locked}
                className={secondaryButton}
              >
                Отменить изменения
              </button>
            )}
            {hasProblems && (
              <span className="text-sm text-red-600">
                {problems.expanded && Object.keys(problems).length === 1 ? problems.expanded : "Исправьте отмеченные поля"}
              </span>
            )}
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

function Toggle({
  id,
  checked,
  disabled,
  onChange,
  label,
  hint,
  problem,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint: string;
  problem?: string;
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
          aria-invalid={problem ? true : undefined}
          className="h-4 w-4 accent-[var(--accent)]"
        />
        {label}
      </label>
      <p id={`${id}-hint`} className={problem ? "text-xs text-red-600 max-w-3xl" : "text-xs opacity-60"}>
        {problem ?? hint}
      </p>
    </div>
  );
}
