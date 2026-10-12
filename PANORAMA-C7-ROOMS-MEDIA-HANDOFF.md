# C7 → фото категорий номеров: handoff для нового чата

Назначение: продолжить работу без повторного аудита. Пометки: **[факт]** — проверено по коду/БД на момент записи;
**[решение]** — принято владельцем; **[предложение]** — рекомендация, не принятая; **[нет данных]** — не проверялось.
Документ — снимок на момент записи: если код расходится с ним, прав код (как в `CLAUDE.md`).

> **Статус (актуализировано после приёмки):** этап «Фото категорий номеров» (§5) реализован и принят владельцем
> вручную. Принято: Q1 — подтверждение «Убрать? Да/Нет» только для номеров (опция `confirmRemove` общего
> `MediaListField`, у услуг прежнее поведение); Q2 — максимум 10 фото; Q3 — dev-сервер владельца был остановлен,
> перед этапом снят согласованный бэкап рабочей БД. Разделы §1, §4.2–4.3, §5–6 ниже описывают состояние
> **до** этапа (исторический контекст). Что сделано: колонка `room_category_media.alt`, переход
> `lib/db/roomPhotosHandoff.ts` (метка `room_photos`; часть `room_photos` команды `content:bootstrap` удалена),
> чтение фото из базы (`Room.photos`), запись `updateRoomCategory(media)` с `expected` (`media_conflict` → 409),
> редактор на `MediaListField`, оптимизатор у потребителей, проверка `npm run check:room-media`.
> Не сделано и остаётся открытым: 5 провалов `check:service-model` (§8), выбор из последних загруженных
> assets, production prerequisites (§8).

## 1. Состояние репозитория [факт на момент записи, до этапа «Фото категорий»]

- Worktree: `/Users/tsitskieva_lina/prototype_hotel-services`, ветка `task-services-page`.
- HEAD `1cbffc3fb350a4a2ca097ad2e834627fbb873498`; `git status` — чисто (до создания этого файла); относительно `origin/task-services-page`
  (локальная ссылка) — 0/0.
- Другие worktree (`prototype_hotel` — `task-11-booking`, `prototype_hotel-home` — `task-homepage-rework`) **не трогать**.
- Рабочий `next dev` владельца (pid 15083/15084, запущен им, работает в этом worktree и держит `data/hotel.db`) **не останавливать**.
- Рабочая `data/media` содержит загрузки владельца от его ручной приёмки M4 (5 строк `uploaded`): не чистить, не менять.

## 2. Принятые решения C7 [решение] и завершённые этапы [факт]

Решения: media-строка = физический файл (`media`), места показа — типизированные связи с порядком и alt (alt принадлежит связи);
«первое = главное»; хранится только нормализованный master ≤3200 px по длинной стороне, без upscale, оригинал не хранится; JPEG q90
(WebP с настоящей прозрачностью), EXIF/GPS/ICC убираются, цвет → sRGB; HEIC/HEIF отклоняется с подсказкой про JPEG; файлы
в `MEDIA_DIR` (по умолчанию `media` рядом с БД), имя = полный sha256 мастера; защита правок — `expected` под одной транзакцией
`BEGIN IMMEDIATE`, без общей системы версий сущности; удаление из места показа только снимает связь, физически удаляет уборка;
резервная копия = БД + файлы под непрерывной арендой.

| Этап | Коммит |
|---|---|
| M1 жизненный цикл в БД (корзина, аренда, реестр ссылок) | `1583339` |
| M2 загрузка, нормализация, хранение, выдача `/media/*` | `3468427` |
| M3 уборка и согласованный бэкап/восстановление | `fac72fb` |
| M4 фото в редакторе услуг + атомарный PATCH (это же исходный «M5») | `198312d` |
| Галерея фото в popup услуг | `1cbffc3` |
| Фото категорий номеров | `feat(rooms): connect category photos to shared media infrastructure` (следующий коммит после `1cbffc3`) |

## 3. Готовые модули (не переписывать) [факт]

- Схема/реестр/жизненный цикл: `lib/db/mediaReferences.ts` (реестр ссылок + триггеры; **`room_category_media.media_id` уже в реестре**),
  `lib/db/mediaLifecycle.ts`, `lib/db/mediaMaintenance.ts`.
- Загрузка и обработка: `lib/media/{upload,process,sharp,limits,mediaDir}.ts`, `POST /api/admin/media`, `GET /media/[file]`,
  `lib/media/uploadClient.ts`, `lib/auth/sameOrigin.ts`.
- Уборка/бэкап: `lib/media/{cleanup,backup,restore,verify}.ts`, `npm run media:{cleanup,backup,verify,restore}`, `deploy/MEDIA-BACKUP.md`.
- Общий контракт правки фото: `lib/serviceMedia.ts` (`MediaStateEntry`, `sameMediaState`, `buildMediaPatch`, `toPhotoForms`, лимиты).
  Название служебное, модуль общий. Серверный образец — `updateService` в `lib/db/services.ts`
  (сверка `expected` первой, проверки по итоговому состоянию, запись связей); клиентский — `components/admin/media/MediaListField.tsx`
  и интеграция в `components/admin/services/ServiceEditor.tsx` (`mediaBase`, `staleMedia`, «Показать актуальные фото»).
- Витрина услуг: `lib/showcase.ts` (`photosOf`, `ServicePopup.images`).

## 4. Новый scope: фото категорий номеров

### 4.1 Продуктовый контракт [решение]
Упорядоченный список фото принадлежит категории (не брони/физическому номеру); первое = cover, переключателя главного нет, при удалении
первого cover — следующее; один список — источник для всех public cover/gallery/details, без копий; replace сохраняет позицию и меняет
только usage категории; delete снимает связь; порядок кнопками (drag-and-drop не нужен); защита правок по принятому контракту (порядок + alt);
alt — на usage; используется `MediaListField` и lifecycle C7, отдельного uploader/asset-system нет; responsive/Retina через существующую
отдачу; **новое правило публикации при отсутствии фото не вводить** (сохранить «Рекомендуем заполнить: фото»).
Не объединять автоматически с независимыми фото homepage и «Главное в номере» (`feature_media_id`).

### 4.2 Текущая модель [факт]
- Сущность: `room_categories` (`lib/db/rooms.ts`); админка «Номера и цены»: `components/admin/rooms/RoomCategoryEditor.tsx`,
  страница `app/admin/(protected)/rooms/[id]/page.tsx`, API `app/api/admin/rooms/[id]/route.ts` (PATCH → `updateRoomCategory`).
- Таблица `room_category_media(category_id, media_id, sort_order, PK(category_id, media_id))` — **без колонки `alt`**.
  Писатели в production-коде только два: `content:bootstrap` (часть `room_photos`, `lib/contentBootstrap/sync.ts`) и
  `deleteRoomCategory` (`lib/db/rooms.ts`, удаляет связи). **Читателя нет.**
- Фото категорий берутся **из конфига**: `getRooms()` (`lib/rooms.ts`) → `photo`/`gallery` из `siteConfig.rooms[id]`
  (`config/site.config.ts`: standard, panoramic, suite; `photo` + `gallery[]` — строки без alt); у категории не из конфига —
  `ROOM_PHOTO_PLACEHOLDER` (`/images/rooms/placeholder.svg`), `hasPhotos:false`. alt вычисляется в потребителях.
- Админка показывает только число: `extras.photos` из конфига и `ExtrasNote` («Заданы при настройке сайта… менять нельзя»);
  `PublishChecklist` рекомендует фото, публикацию не блокирует.
- `updateRoomCategory`: одна транзакция `.immediate()`, **отказ возвращается значением и транзакция коммитится** → все проверки media
  обязаны стоять до первой записи. Защиты от устаревшей вкладки у категории нет (last-write-wins по полям) — как и у услуг.
- Рабочая БД (read-only): `room_category_media` — 0 строк; метки `room_photos` в `legacy_handoff` нет (есть: `room_amenities`,
  `room_baseline`, `room_card_layout`, `room_card_specs`, `room_feature`, `room_overrides`, `service_public_model`, `service_showcase`);
  3 опубликованные категории; `media`: 7 `static_demo` (3 из них — фото «Главного в номере», те же файлы, что в галереях конфига).

### 4.3 Public-потребители `photo`/`gallery`/`hasPhotos` [факт] и отдача
| Потребитель | Что берёт | Сейчас |
|---|---|---|
| `components/rooms/RoomGallery.tsx` (страница `/rooms/[slug]`) | `[photo,...gallery]`, alt: название / «название — вид N»; ветка `!hasPhotos` | `unoptimized`, `priority` на первом |
| `components/rooms/RoomLightbox.tsx` | `ImageAsset[]` | уже оптимизируется (`unoptimized` только для `.svg`) |
| `components/room-card/RoomCard.tsx` → `RoomCardGallery.tsx` (каталог) | `[photo,...gallery]` строками, alt «название — фото i из N» | `unoptimized`, есть `sizes` у одиночного |
| `components/landing/RoomCollectionCard.tsx` (главная) | `photo`, alt = название | `unoptimized`, без `sizes` |
| `components/booking/RoomOptionList.tsx`, `BookingSummaryCard.tsx` | `photo`, alt `""` | `unoptimized`, миниатюры 68–96 px / 64 px |
| `components/booking-flow/RoomParts.tsx` | `photo`, alt `""` | `unoptimized` |
| `app/(site)/booking/page.tsx` | передаёт `photo`, `gallery` клиенту | — |
| `RoomFeature.tsx` («Главное в номере») | `feature_media_id`, **не галерея** | `unoptimized`; вне scope |
Контракт задачи 11 требует сохранить поля `Room`: `photo`, `gallery`, `hasPhotos`.

## 5. Предложение: один этап «Фото категорий номеров» [предложение]

1. **Схема:** `ALTER TABLE room_category_media ADD COLUMN alt TEXT` (последней колонкой; `schema.sql` + `COLUMN_MIGRATIONS`) — минимально
   необходимо, чтобы alt принадлежал usage, как `service_media.alt` (этап 9). NULL → прежний вычисляемый alt. `room_gallery`
   в реестре и триггеры привязки уже есть.
2. **Сохранение нынешних фото:** одноразовый переход при открытии БД `lib/db/roomPhotosHandoff.ts` (образец —
   `roomFeatureHandoff.ts`/`serviceShowcaseHandoff.ts`), метка `room_photos` в `legacy_handoff`: метка есть — конфиг не читается никогда
   (удалённое владельцем не возвращается); нет — под `BEGIN IMMEDIATE` для каждой категории из конфига, **у которой ещё нет связей**,
   строки `media` по ключу `('static_demo', путь)` (get-or-create; общая с «Главным» строка допустима) и связи `[photo,...gallery]`
   по порядку, `alt NULL`; затем метка. Вывод — тот же `deriveModel` (отказ при повторе пути). Часть `room_photos` перевести из
   `PARTS` в `HANDOFF_PARTS` (`lib/contentBootstrap/types.ts`) и удалить её код в `sync.ts` в том же коммите — как для витрины услуг
   (правило `CLAUDE.md`); `placements_home` остаётся. Постоянной параллельной модели нет: после метки конфиг фото не читается.
3. **Чтение:** `getRooms()` читает связи одним запросом (`category_id, path, focal, alt` по `sort_order, media_id`);
   `photo` = первое или заглушка, `gallery` = остальные, `hasPhotos` = есть фото; добавить `photos` (src, alt|null, focal) для потребителей с alt.
   Вычисляемые alt оставить как значение по умолчанию в одном месте. `legacy`/`extras` в `rooms/[id]/page.tsx` убрать.
4. **Запись:** `RoomCategoryPatch.media?: ServiceMediaPatch`, схема в `roomCategoryPatchSchema`, проверки **до первой записи**
   (`media_conflict` с `current`, `media_missing`, `media_trashed`, `media_duplicate`, `media_too_many`), запись связей, `updated_at`;
   `route.ts`: `media_conflict` → 409 (остальное по текущей схеме статусов). Тексты ошибок — `roomErrorText`. Лимит фото — вопрос Q2.
5. **Редактор:** `EditableCategory.images`, `MediaListField` вместо `ExtrasNote`, `mediaBase`/`staleMedia` как в `ServiceEditor`,
   «Сохранить» заблокирована на время загрузки, рекомендация «Фото» в `PublishChecklist` берётся из `images.length`.
6. **Отдача:** убрать `unoptimized` и добавить `sizes` по слотам в потребителях таблицы 4.3 (кроме `RoomFeature`); для `.svg`-заглушки
   `unoptimized` оставить (как в `CoverImage`). `images.localPatterns`/`deviceSizes` в `next.config.ts` уже допускают `/images/**` и `/media/**`.
7. **Проверка-спутник:** `scripts/room-media-check.ts` (`npm run check:room-media`) по образцу `service-media-check.ts`/`service-gallery-check.ts`.

Зависимости/риски: `schema.sql`, `migrate.ts`, новый переход, `config/site.config.ts` входят в граф инициализации БД — **ваш dev-сервер
применит их к рабочей БД автоматически** при горячей перезагрузке (см. Q3). `lib/db/rooms.ts`, `lib/rooms.ts`, `lib/validation.ts`, компоненты — вне графа.
`scripts/services-check.ts:163` делает `SELECT * FROM room_category_media` — после нового столбца сравнение «прежнее не изменилось»
сломается, как было с `media`; нужны явные колонки (так же в `schema-check`/`rooms-handoff-check` — списки добавленных колонок).

## 6. Вопросы владельцу (закрыты: Q1 — да, для номеров; Q2 — 10; Q3 — сервер остановлен, бэкап снят)
- **Q1. Защита удаления фото.** В `MediaListField` «Убрать» сейчас убирает фото только из формы; в базу попадает по «Сохранить», есть «Отменить
  изменения». Достаточно или нужна явная inline-подтверждающая кнопка «Убрать? Да/Нет»? Рекомендация: добавить необязательное
  подтверждение в общий компонент (включать для номеров); услуги не менять без вашего слова. Блокирует UI-часть.
- **Q2. Максимум фото у категории.** Рекомендация: 10 (как у услуг; в конфиге сейчас до 5). Блокирует схему PATCH.
- **Q3. Рабочая БД и ваш dev-сервер.** Этап добавляет колонку и переход, которые ваш `next dev` применит сам. Рекомендация: перед началом —
  согласованный снимок рабочей БД (`better-sqlite3 backup()` с read-only соединения → `~/prototype_hotel-backups/`, вне git) и ваше «да»;
  либо вы сами остановите свой dev-сервер. Блокирует начало реализации.

## 7. Проверки

Обязательные для этапа [предложение], все на временных `DATABASE_PATH`/`MEDIA_DIR` (задавать **до** импорта модулей БД; `scripts/requireScratchDb.ts`):
`check:room-media` (новая); `check:rooms`, `check:schema`, `check:content`, `check:room-card`, `check:services`, `check:first-run -- --prod`,
`check:race` (затронуты `lib/rooms.ts`, `components/rooms/**`, `app/api/admin/rooms/**`); `tsc`, `eslint` затронутых файлов, `git diff --check`;
`next build` — только изолированно (`PANORAMA_CHECK_DIST_DIR`, временная БД). Зафиксировать «до/после» на чистой выгрузке чекпойнта
(`git archive <hash> | tar -x`, не `rsync` — он блокируется хуком).
Ручной чек-лист владельца: (1) категория без фото → «Добавить фото», 2–3 файла: превью, «Главное» на первом, «не сохранено»;
(2) сохранить → страница номера, каталог, карточка на главной, шаг бронирования показывают тот же порядок и cover;
(3) порядок/подпись → видны на сайте, подпись одного номера не меняет другой; (4) заменить фото — позиция та же; (5) убрать первое — cover стал вторым,
файл остался (до уборки); (6) две вкладки: правка порядка в одной, в другой «Сохранить» → 409, набранный текст на месте, «Показать актуальные фото»;
(7) HEIC и не-картинка → понятный отказ; (8) существующие три категории после перехода показывают прежние фото в прежнем порядке,
удалённое вами не возвращается после перезапуска.

## 8. Известные провалы, пропущенное, prerequisites
- **`check:service-model`: 5 провалов при 88 ✓** — набор сравнивает `SELECT * FROM media`, новые nullable-колонки считает изменением. Идентично
  на чекпойнте `fac72fb` до M4; после галереи **не запускался и не исправлен** (отдельная задача перед закрытием C7).
- «Выбор из последних загруженных assets» — **не реализован** (исключён из M1–M4 и сейчас); reuse только на уровне данных.
- Мутационные эксперименты не проводились (копирование деревьев через `rsync` блокирует хук проекта; хук не обходить).
- `CLAUDE.md`, `PANORAMA-PROJECT-STATE.md`, `PANORAMA-FEEDBACK-PLAN.md` про C7 не обновлялись [факт: упоминаний нет].
- **Production prerequisites не выполнены/не подтверждены:** замеры на сервере (пик памяти на 50 Мп, ядра → `SHARP_THREADS`, холодный оптимизатор);
  `client_max_body_size` ≥ 26 МБ и таймауты прокси; Origin/Host/X-Forwarded-Host за прокси; `MEDIA_DIR` на постоянном диске вне `releases/` и
  реальные `ReadWritePaths`; `npm ci` с прямой зависимостью `sharp@0.34.5` (lock — npm 10.9.8); внешнее хранение, расписание и
  retention резервных копий (скрипты только ручные, копия на том же диске — не защита); решение по HEIC (follow-up).

## 9. Безопасность и правила работы
Рабочую БД открывать только read-only; в проверках и сценариях — временные `DATABASE_PATH`/`MEDIA_DIR`; не импортировать `@/lib/db` в скриптах
обслуживания; не запускать мутации/эксперименты в исходниках, которые подхватит живой dev-сервер (изолированная копия кода и БД);
серверные команды (`ssh`, `deploy`, `scripts/*.sh`) не выполнять; чужие процессы и общий браузер Playwright не завершать; блокировки хуков не обходить.

## 10. Что уже прошло и не требует повторения
M1–M4 и галерея приняты и проверены (`check:media-lifecycle` 52, `check:media-upload` 129/130, `check:media-maintenance` 100–102,
`check:service-media` 75/76, `check:service-gallery` 25/26 ✓; соседние `service-admin` 75, `key-services` 51, `ordinary-services` 50,
`service-popup` 24, `services` 54, `schema` 103, `rooms` 183, `content` 108, `first-run --prod` 36, `check:race` — без перебронирований). Повторять только затронутые этапом.

## 11. Остановка
После implementation-отчёта остановиться. Commit/push — только по отдельной команде владельца после его ручной приёмки; сообщение коммита —
по образцу `feat(<область>): …`, обычный push без force, перед push `fetch` и остановка при расхождении.
