"use client";

import { Field, FieldGroup, TextField } from "@/components/admin/rooms/editor/FormBits";
import { GroupField } from "@/components/admin/rooms/editor/GroupField";
import { useRoomEditor } from "@/components/admin/rooms/editor/context";
import { HAS_HISTORY_TEXT, dangerButton, fieldClass, primaryButton, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import {
  PUBLISH_RECOMMENDED_FIELDS,
  ROOM_FIELD_LABELS,
  missingForPublish,
  type RoomCategoryFieldKey,
} from "@/lib/roomCategoryFields";
import { FIELD_TAB, type TextKey } from "@/lib/roomEditorDraft";

/**
 * «Основное»: название, адрес, группа, цена, вместимость, число номеров, продажа и две отдельные зоны —
 * первая публикация черновика и удаление. Продажа опубликованной категории — поле общего черновика
 * (сохраняется вместе с остальным); публикация и удаление — отдельные подтверждаемые действия.
 */
export function BasicTab() {
  const { category, state, draft, evaluation, update } = useRoomEditor();
  const published = category.status === "published";
  const slugPreview = draft.values.slug;

  return (
    <>
      <FieldGroup title="Название и адрес">
        <TextField k="name" max={80} />
        {published ? (
          <Field id="field-slug" label={ROOM_FIELD_LABELS.slug} plain hint="Адрес закреплён после публикации, чтобы не ломались ссылки. Переименование его не меняет.">
            <p className="break-all py-1 text-sm">/rooms/{category.fields.slug}</p>
          </Field>
        ) : (
          <TextField
            k="slug"
            max={60}
            hint={
              <>
                Адрес страницы: /rooms/{(draft.slugEdited ? slugPreview : "") || "…"}.{" "}
                {draft.slugEdited
                  ? "Латиница, цифры и дефисы. Пустое поле — адрес снова по названию."
                  : "Подбирается по названию; можно исправить до публикации, после — закрепится."}
              </>
            }
          />
        )}
        <GroupField />
      </FieldGroup>

      <FieldGroup title="Размещение и цена">
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField k="pricePerNight" max={9} inputMode="numeric" label="Цена за ночь, ₽" hint="Целое число. Новая цена — для новых заявок; у созданных сумма не меняется." />
          <TextField k="capacity" max={3} inputMode="numeric" label="Вместимость, гостей" hint="Сколько гостей помещается в номер. Её же показывает характеристика «Вместимость» на карточке." />
          <TextField
            k="unitsCount"
            max={3}
            inputMode="numeric"
            hint="Сколько таких номеров в отеле. Чтобы временно не продавать, снимите категорию с продажи — не ставьте 0."
          />
        </div>
        <p className="max-w-3xl text-xs opacity-60">
          Площадь, спальные места, вид и другие параметры номера — характеристики на вкладке «Карточка и фото».
        </p>
      </FieldGroup>

      {published ? (
        <FieldGroup title="Продажа">
          <Field
            id="field-sale"
            label="Состояние продаж"
            hint={
              draft.isActive
                ? "Категория на сайте и в бронировании."
                : "Не будет на сайте, новые заявки на неё не принимаются. Существующие записи не меняются, в шахматке она видна."
            }
          >
            <select
              id="field-sale"
              value={draft.isActive ? "on" : "off"}
              onChange={(event) => update((current) => ({ ...current, isActive: event.target.value === "on" }))}
              aria-describedby="field-sale-hint"
              className={`${fieldClass} admin-select sm:max-w-xs`}
            >
              <option value="on">В продаже</option>
              <option value="off">Снята с продажи</option>
            </select>
          </Field>
          {evaluation.patch.isActive !== undefined && (
            <p className="text-xs text-amber-800">Изменится после нажатия «Сохранить» — как и остальные правки.</p>
          )}
        </FieldGroup>
      ) : (
        <PublishZone />
      )}

      <DeleteZone state={state} />
    </>
  );
}

function PublishZone() {
  const { category, evaluation, uploadBusy, locked, pending, publish, goTo } = useRoomEditor();
  const missing = missingForPublish(category.fields);
  const recommendedMissing = PUBLISH_RECOMMENDED_FIELDS.filter((key) => category.fields[key] === null);
  const changed = evaluation.changed;

  const link = (key: RoomCategoryFieldKey) => (
    <button type="button" onClick={() => goTo(key === "keyFeatures" ? "page" : FIELD_TAB[key as TextKey], `field-${key}`)} className="text-accent underline-offset-2 hover:underline">
      {ROOM_FIELD_LABELS[key]}
    </button>
  );

  return (
    <FieldGroup
      title="Публикация"
      hint="Черновик гостям не виден и в бронировании не участвует. Когда заполните обязательные поля, опубликуйте — категория сразу появится на сайте и станет доступна для заявок. Снять с продажи можно будет в любой момент."
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">Нужно для публикации</h3>
          {missing.length === 0 ? (
            <p className="mt-1 text-sm text-green-800">Всё заполнено — можно публиковать.</p>
          ) : (
            <ul className="mt-1 list-disc pl-5 text-sm">
              {missing.map((key) => (
                <li key={key}>{link(key)}</li>
              ))}
            </ul>
          )}
        </div>
        {(recommendedMissing.length > 0 || category.images.length === 0 || category.amenityIds.length === 0) && (
          <div>
            <h3 className="text-sm font-semibold">Рекомендуем заполнить</h3>
            <p className="text-xs opacity-60">Публикацию не блокирует, но без этого страница номера выглядит пустой.</p>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {recommendedMissing.map((key) => (
                <li key={key}>{link(key)}</li>
              ))}
              {category.amenityIds.length === 0 && (
                <li>
                  <button type="button" onClick={() => goTo("amenities", "field-amenities")} className="text-accent underline-offset-2 hover:underline">
                    Удобства
                  </button>{" "}
                  — не выбраны, блока удобств на странице не будет
                </li>
              )}
              {category.images.length === 0 && (
                <li>
                  <button type="button" onClick={() => goTo("card", "field-photos-label")} className="text-accent underline-offset-2 hover:underline">
                    Фото
                  </button>{" "}
                  — пока их нет, на сайте будет нейтральная заглушка
                </li>
              )}
            </ul>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={publish} disabled={locked || uploadBusy || missing.length > 0 || changed} className={primaryButton}>
          {pending === "publish" ? "Публикуем…" : "Опубликовать"}
        </button>
        {changed && <span className="text-sm opacity-70">Сначала сохраните изменения — чек-лист обновится.</span>}
        {!changed && missing.length > 0 && <span className="text-sm opacity-70">Сначала заполните обязательные поля и сохраните.</span>}
      </div>
    </FieldGroup>
  );
}

function DeleteZone({ state }: { state: "draft" | "on_sale" | "off_sale" }) {
  const { category, confirm, setConfirm, remove, locked, uploadBusy, pending } = useRoomEditor();
  const title = category.fields.name ?? "Без названия";
  return (
    <section aria-label="Удаление" className="flex flex-col gap-2 rounded-2xl border border-black/10 p-4">
      <h2 className="text-sm font-semibold">Удаление</h2>
      {category.hasHistory ? (
        <div className="flex flex-col gap-1.5">
          <p className="max-w-3xl text-sm">{HAS_HISTORY_TEXT}</p>
          {state === "on_sale" && <p className="text-sm opacity-70">Если она больше не нужна для новых гостей, снимите её с продажи в разделе «Продажа» выше.</p>}
          {state === "off_sale" && <p className="text-sm opacity-70">Категория уже снята с продажи — новым гостям она не видна.</p>}
        </div>
      ) : confirm === "delete" ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-medium">Удалить категорию «{title}» насовсем? Вернуть её будет нельзя.</p>
          <div className="flex gap-2">
            <button type="button" ref={(el) => el?.focus()} onClick={() => setConfirm(null)} disabled={locked} className={secondaryButton}>
              Нет
            </button>
            <button type="button" onClick={remove} disabled={locked} className={dangerButton}>
              {pending === "delete" ? "Удаляем…" : "Да, удалить"}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="max-w-2xl text-sm opacity-70">
            {state === "draft" ? "Черновик можно удалить." : "Записей по категории нет — её можно удалить. Если нужно лишь временно не продавать, снимите с продажи."}
          </p>
          <button type="button" onClick={() => setConfirm("delete")} disabled={locked || uploadBusy} className={`${secondaryButton} text-red-700`}>
            Удалить категорию
          </button>
        </div>
      )}
    </section>
  );
}
