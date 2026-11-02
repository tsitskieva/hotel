"use client";

import { MediaListField } from "@/components/admin/media/MediaListField";
import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { useEditor } from "@/components/admin/services/editor/context";
import { ExpandedPanel } from "@/components/admin/services/editor/ExpandedPanel";
import { cardTeaserHint, OptionCards, Panel, selectClass, Toggle } from "@/components/admin/services/editor/FormBits";
import { Field } from "@/components/admin/services/serviceAdmin";
import { DEFAULT_FACT_SET, ServiceFactsEditor } from "@/components/admin/services/ServiceFactsEditor";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import {
  CARD_STATUSES,
  CARD_STATUS_LABELS,
  SERVICE_LIMITS,
  SERVICE_POPUP_ACTIONS,
  SERVICE_POPUP_ACTION_LABELS,
  SERVICE_PUBLIC_LIMITS,
  SERVICE_REPRESENTATION_LABELS,
  type ServicePopupAction,
  type ServiceRepresentation,
} from "@/lib/serviceFields";
import { SERVICE_MEDIA_ALT_MAX, SERVICE_MEDIA_MAX } from "@/lib/serviceMedia";
import { resolveTitle } from "@/lib/serviceExpanded";
import type { ServiceStatus } from "@/types";

const REPRESENTATION_TEXT: Record<ServiceRepresentation, string> = {
  ordinary: "Строка в списке «Ещё для вашего комфорта». Подробности — по желанию.",
  key: "Карточка с фото в блоке «Ключевые услуги». Ничего не открывает.",
  expanded: "Карточка со ссылкой на отдельную страницу услуги.",
};

/**
 * «На сайте»: показ, представление и только те поля, которые выбранное представление действительно
 * читает на сайте (lib/showcase.ts, lib/expandedServices.ts). Поля, которых представление не использует,
 * не показываются, но их данные в черновике и в базе сохраняются: вернув представление, владелец найдёт их.
 * Настройки доступны и у скрытой услуги — так готовится черновик.
 */
export function SiteTab() {
  const { values, set, result, counts, uploading } = useEditor();
  const representation = values.representation;

  const visibleHint = !values.visible
    ? `Черновик: на сайте не показывается.${
        representation === "" ? "" : result.gaps.length > 0 ? ` Для показа не хватает: ${result.gaps.join(", ")}.` : " Всё необходимое для показа заполнено."
      }`
    : "Услуга показывается на странице «Услуги» в выбранном представлении.";

  return (
    <>
      <Panel>
        <Toggle
          id="field-visible"
          checked={values.visible}
          onChange={(checked) => set("visible", checked)}
          label="Показывать на сайте"
          hint={visibleHint}
          problem={result.problems.composition}
        />
        <OptionCards<ServiceRepresentation>
          id="field-representation"
          legend="Как показать услугу"
          name="field-representation"
          value={representation}
          disabled={uploading}
          onChange={(value) => set("representation", value)}
          problem={result.problems.representation}
          options={(["ordinary", "key", "expanded"] as const).map((value) => ({
            value,
            title: SERVICE_REPRESENTATION_LABELS[value],
            text: REPRESENTATION_TEXT[value],
          }))}
        />
        {uploading && <p className="-mt-2 text-xs opacity-70">Идёт загрузка фото — выбор представления доступен после неё.</p>}
        {representation === "key" && (
          <p className="-mt-2 text-xs opacity-60">
            Ключевых на сайте — 0 или от {SERVICE_PUBLIC_LIMITS.keyMin} до {SERVICE_PUBLIC_LIMITS.keyMax} (сейчас {counts.key}). Состав и порядок блока — на странице «Услуги».
          </p>
        )}
        {representation === "expanded" && <p className="-mt-2 text-xs opacity-60">Расширенных на сайте — до {SERVICE_PUBLIC_LIMITS.expandedMax} (сейчас {counts.expanded}).</p>}
        {representation !== "" && <DisplayName />}
      </Panel>

      {representation === "ordinary" && <OrdinaryPanel />}
      {representation === "key" && <KeyPanel />}
      {representation === "expanded" && <ExpandedPanel />}
    </>
  );
}

/** Заголовок на сайте нужен всем трём представлениям: ключевой карточке, строке обычной, странице и промо расширенной */
function DisplayName() {
  const { service, values, set } = useEditor();
  return (
    <Field id="field-displayName" label="Заголовок на сайте" hint={`Необязательно. Пусто — «${values.name.trim() || service.name}».`}>
      <input
        id="field-displayName"
        value={values.displayName}
        maxLength={SERVICE_LIMITS.displayName}
        onChange={(e) => set("displayName", e.target.value)}
        aria-describedby="field-displayName-hint"
        className={fieldClass}
      />
    </Field>
  );
}

function StatusSelect() {
  const { values, set } = useEditor();
  return (
    <Field id="field-cardStatus" label="Статус услуги" hint="Метка для гостя; с ценой не сверяется.">
      <select
        id="field-cardStatus"
        value={values.cardStatus}
        onChange={(e) => set("cardStatus", e.target.value as ServiceStatus | "")}
        aria-describedby="field-cardStatus-hint"
        className={`${selectClass} sm:max-w-xs`}
      >
        <option value="">Без статуса</option>
        {CARD_STATUSES.map((value) => (
          <option key={value} value={value}>
            {CARD_STATUS_LABELS[value]}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Фото услуги: общий список C7 — первое главное (обложка карточки), остальные — галерея окна подробностей */
function ServicePhotos({ hint, problem }: { hint: string; problem?: string }) {
  const { values, update, busyFor } = useEditor();
  const title = resolveTitle(null, values.displayName.trim() || null, values.name.trim() || "Услуга");
  return (
    <MediaListField
      id="field-photos"
      label="Фото"
      hint={hint}
      items={values.photos}
      onChange={(apply) => update((draft) => ({ ...draft, photos: apply(draft.photos) }))}
      fallbackAlt={title}
      max={SERVICE_MEDIA_MAX}
      altMax={SERVICE_MEDIA_ALT_MAX}
      problem={problem}
      onBusyChange={busyFor("photos")}
    />
  );
}

function FactsBlock({ note, max }: { note?: string; max?: number }) {
  const { values, set, result } = useEditor();
  return (
    <ServiceFactsEditor
      note={note}
      set={max === undefined ? DEFAULT_FACT_SET : { ...DEFAULT_FACT_SET, max }}
      facts={values.facts}
      onChange={(facts) => set("facts", facts)}
      isActive={values.isActive}
      price={result.price}
      unit={values.unit}
      problems={result.factProblems}
    />
  );
}

function PopupAction() {
  const { values, set } = useEditor();
  return (
    <Field id="field-popupAction" label="Кнопка под подробностями" hint="«Связаться с отелем» ведёт на страницу контактов отеля.">
      <select
        id="field-popupAction"
        value={values.popupAction}
        onChange={(e) => set("popupAction", e.target.value as ServicePopupAction)}
        aria-describedby="field-popupAction-hint"
        className={`${selectClass} sm:max-w-xs`}
      >
        {SERVICE_POPUP_ACTIONS.map((value) => (
          <option key={value} value={value}>
            {SERVICE_POPUP_ACTION_LABELS[value]}
          </option>
        ))}
      </select>
    </Field>
  );
}

function PopupDescription() {
  const { values, set, result } = useEditor();
  return (
    <Field id="field-popupDescription" label="Текст подробностей" required hint="Обычный текст без оформления." problem={result.problems.popupDescription}>
      <textarea
        id="field-popupDescription"
        rows={4}
        maxLength={SERVICE_LIMITS.popupDescription}
        value={values.popupDescription}
        onChange={(e) => set("popupDescription", e.target.value)}
        aria-invalid={result.problems.popupDescription ? true : undefined}
        aria-describedby="field-popupDescription-hint"
        className={fieldClass}
      />
    </Field>
  );
}

function DetailsToggle({ hint }: { hint: string }) {
  const { values, set, uploading } = useEditor();
  // Пока в подробностях грузится фото, их не сворачиваем: загрузка оборвалась бы
  return (
    <Toggle
      id="field-popupEnabled"
      checked={values.popupEnabled}
      disabled={uploading}
      onChange={(checked) => set("popupEnabled", checked)}
      label="Показывать подробности"
      hint={uploading ? "Идёт загрузка фото — переключатель доступен после неё." : hint}
    />
  );
}

/**
 * Обычная услуга: на сайте это строка списка — видны только заголовок и категория. Всё остальное (текст,
 * фото, статус, факты, кнопка) читает окно подробностей, поэтому лежит внутри его переключателя.
 */
function OrdinaryPanel() {
  const { values, set, result, categories, detailsRevealed } = useEditor();
  const chosen = categories.find((category) => category.key === values.category);
  const open = values.popupEnabled || detailsRevealed;

  return (
    <Panel>
      <Field
        id="field-category"
        label="Категория"
        required
        problem={result.problems.category}
        hint={
          chosen && !chosen.enabled
            ? "Категория сейчас скрыта на сайте: услуга появится, когда её включат."
            : "Названия, порядок и показ категорий — на странице «Услуги». В другой категории услуга встаёт в конец. При смене типа услуги категория сохраняется: её могли выбрать на вкладке „В заявке“."
        }
      >
        <select
          id="field-category"
          value={values.category}
          onChange={(e) => set("category", e.target.value as ServiceCategoryKey | "")}
          aria-invalid={result.problems.category ? true : undefined}
          aria-describedby="field-category-hint"
          className={`${selectClass} sm:max-w-sm`}
        >
          <option value="">Не выбрана</option>
          {categories.map((category) => (
            <option key={category.key} value={category.key}>
              {category.enabled ? category.name : `${category.name} — скрыта на сайте`}
            </option>
          ))}
        </select>
      </Field>

      <fieldset className="flex min-w-0 flex-col gap-4 rounded-xl border border-black/10 p-4">
        <legend className="px-1 text-sm font-medium">Подробности</legend>
        <DetailsToggle hint={values.popupEnabled ? "Гость откроет окно по нажатию на строку списка." : "В списке только заголовок. Включите, чтобы строка открывала окно с текстом, фото и фактами."} />
        {open && (
          <>
            {!values.popupEnabled && <p className="text-xs text-amber-800">Подробности выключены: эти поля на сайте пока не используются.</p>}
            <PopupDescription />
            <StatusSelect />
            <ServicePhotos hint="Первое фото — главное в окне, остальные — галерея. До 10." />
            <FactsBlock note="Все факты показываются в окне подробностей." />
            <PopupAction />
          </>
        )}
      </fieldset>
    </Panel>
  );
}

/**
 * Ключевая услуга: карточка (фото, статус, заголовок, короткий текст, до трёх фактов) без окна подробностей.
 * Прежние подробности и фото сверх первого не удаляются — они нужны обычной услуге и вернутся, если её
 * представление снова станет «Обычная»; здесь их только показываем, чтобы владелец ничего не потерял из виду.
 */
function KeyPanel() {
  const { values, set, result } = useEditor();
  const spare = Math.max(0, values.photos.length - 1);
  const hasOldDetails = values.popupEnabled || values.popupDescription.trim() !== "";
  return (
    <Panel>
      <Field
        id="field-detailDescription"
        label="Текст карточки"
        required
        hint={cardTeaserHint(result.teaserLength, result.teaserLegacy)}
        problem={result.problems.detailDescription}
      >
        <textarea
          id="field-detailDescription"
          rows={3}
          value={values.detailDescription}
          onChange={(e) => set("detailDescription", e.target.value)}
          aria-invalid={result.problems.detailDescription ? true : undefined}
          aria-describedby="field-detailDescription-hint"
          className={fieldClass}
        />
      </Field>
      <StatusSelect />
      <ServicePhotos
        hint={`Обязательно хотя бы одно. На карточке показывается первое — обложка.${spare > 0 ? ` Ещё ${spare} сохранены и на сайте не видны.` : ""} До 10.`}
        problem={result.problems.image}
      />
      <FactsBlock
        max={SERVICE_PUBLIC_LIMITS.keyCardFacts}
        note={`До ${SERVICE_PUBLIC_LIMITS.keyCardFacts} фактов, все показываются на карточке.${
          result.keyFactsLegacy ? ` Сейчас их больше: на карточке видны первые ${SERVICE_PUBLIC_LIMITS.keyCardFacts}, лишние уберите.` : ""
        }`}
      />
      {result.problems.keyFacts && <p className="text-sm text-red-700">{result.problems.keyFacts}</p>}
      {hasOldDetails && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p>У ключевой карточки нет окна подробностей. Прежний текст подробностей сохранён и на сайте не показывается; он вернётся, если сделать услугу обычной.</p>
          {values.popupDescription.trim() !== "" && (
            <details className="mt-2">
              <summary className="cursor-pointer">Показать сохранённый текст</summary>
              <p className="mt-2 whitespace-pre-line break-words">{values.popupDescription}</p>
            </details>
          )}
        </div>
      )}
    </Panel>
  );
}
