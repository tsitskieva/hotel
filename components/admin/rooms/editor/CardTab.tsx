"use client";

import { CardSpecsEditor } from "@/components/admin/rooms/CardSpecsEditor";
import { FieldGroup, TextField } from "@/components/admin/rooms/editor/FormBits";
import { useRoomEditor } from "@/components/admin/rooms/editor/context";
import { MediaListField, type MediaListTexts } from "@/components/admin/media/MediaListField";
import { ROOM_MEDIA_ALT_MAX, ROOM_MEDIA_MAX } from "@/lib/roomCategoryFields";
import { ROOM_CARD_CAPSULE_EXAMPLES, ROOM_CARD_CAPSULE_MAX } from "@/lib/roomCardSpecs";
import { parsedValue } from "@/lib/roomEditorDraft";

/** Тексты списка фото для категории номера (общий компонент по умолчанию говорит про услугу) */
const ROOM_PHOTO_TEXTS: MediaListTexts = {
  limit: (max) => `можно не больше ${max} фото на категорию.`,
  altScope: "У второго и следующих фото пустое описание превратится в «название — вид N». Описание относится только к этой категории.",
  removeLabel: (position) => `Убрать фото ${position} из категории`,
  primaryNote: "Первое фото — главное: оно на карточке номера, в каталоге, на главной и первым на странице номера.",
};

/**
 * «Карточка и фото»: что видит гость в каталоге, на главной и при бронировании — капсула, краткое описание,
 * до четырёх характеристик, общий список фото (первое — cover, порядок один для всех потребителей) и
 * подпись номера в списке виджета бронирования.
 */
export function CardTab() {
  const { draft, evaluation, update, setUploadBusy, category, staleMedia } = useRoomEditor();
  const capacityValue = parsedValue("capacity", draft.values.capacity);
  const title = category.fields.name ?? "Без названия";

  return (
    <>
      <FieldGroup title="Карточка номера" hint="Карточка категории в каталоге, на главной, в «Других номерах» и при бронировании. Пустые необязательные поля на карточке не показываются.">
        <TextField
          k="contextLabel"
          max={ROOM_CARD_CAPSULE_MAX}
          hint={
            <>
              Необязательно. Короткая метка над названием, лучше до 30 символов. Например:{" "}
              {ROOM_CARD_CAPSULE_EXAMPLES.map((example) => `«${example}»`).join(", ")}. На странице бронирования её временно заменяет остаток номеров на выбранные даты.
            </>
          }
        />
        <TextField
          k="description"
          max={500}
          multiline={2}
          hint="Необязательно. Одна фраза под названием, например «Просторный номер с панорамным видом на город». Её же показывает карточка на главной."
        />
        <CardSpecsEditor
          specs={draft.specs}
          onChange={(next) => update((current) => ({ ...current, specs: next }))}
          capacity={typeof capacityValue === "number" && !evaluation.problems.capacity ? capacityValue : null}
          problems={evaluation.specProblems}
        />
      </FieldGroup>

      <FieldGroup title="Фото">
        <MediaListField
          id="field-photos"
          label="Фото номера"
          hint="Один список для всего сайта: карточка, каталог, главная, страница номера и бронирование показывают одни и те же фото в этом порядке. Описание нужно для незрячих посетителей и показывается там, где фото не загрузилось. Убранное фото остаётся в хранилище и удаляется автоматически, если нигде не используется. Фото блока «Главное в номере» (вкладка «Страница номера») от этого списка не зависит."
          items={draft.photos}
          onChange={(change) => update((current) => ({ ...current, photos: change(current.photos) }))}
          fallbackAlt={draft.values.name.trim() || title}
          max={ROOM_MEDIA_MAX}
          altMax={ROOM_MEDIA_ALT_MAX}
          onBusyChange={setUploadBusy}
          texts={ROOM_PHOTO_TEXTS}
          confirmRemove
        />
        {staleMedia && <p className="text-xs text-red-700">Фото изменили в другой вкладке — см. сообщение внизу экрана.</p>}
      </FieldGroup>

      <FieldGroup title="В списке номеров при бронировании">
        <TextField
          k="highlight"
          max={120}
          hint="Необязательно. Строка под названием номера в списке виджета бронирования на главной странице. Если номер не подходит под выбранных гостей, вместо неё показывается причина."
        />
      </FieldGroup>
    </>
  );
}
