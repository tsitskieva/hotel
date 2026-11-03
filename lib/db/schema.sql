-- Статус не ограничен CHECK намеренно: набор статусов живёт в lib/bookingLifecycle.ts и
-- проверяется zod на входе. Иначе каждое расширение жизненного цикла требовало бы пересборки
-- таблицы (SQLite не умеет менять CHECK на месте). Старые базы пересобирает lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS bookings (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id           TEXT NOT NULL,
  check_in          TEXT NOT NULL,
  check_out         TEXT NOT NULL,
  guests            INTEGER NOT NULL,
  upsell_ids        TEXT NOT NULL DEFAULT '[]',
  guest_name        TEXT NOT NULL,
  -- Телефон гостя в едином виде: приводит его lib/phone.ts на входе (zod), поэтому одно
  -- и то же написание с сайта и из админки попадает в базу одинаковым. Канал связи гостя
  -- больше не выбирается: контакт — только телефон, колонка contact_type убрана миграцией.
  contact           TEXT NOT NULL,
  -- Необязательная почта гостя (раздел 9). NULL — гость её не оставил, писем по заявке нет.
  contact_email     TEXT,
  total_price       INTEGER NOT NULL,
  status            TEXT NOT NULL,
  source            TEXT NOT NULL DEFAULT 'guest' CHECK (source IN ('guest','admin')),
  -- Видна только персоналу
  internal_note     TEXT NOT NULL DEFAULT '',
  -- Карточка гостя появится в фазе D; до тех пор NULL
  guest_id          INTEGER,
  -- Уведомление администратору в Telegram выключено 21 сентября 2026: канал один — почта.
  -- Колонка остаётся, чтобы по старым заявкам было видно, что сообщение уходило.
  notified_telegram INTEGER NOT NULL DEFAULT 0,
  notified_email    INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  -- Токен страницы заявки для гостя (раздел 9). Уникальность держит индекс из
  -- lib/db/migrate.ts, а не UNIQUE в колонке: на старой базе колонку добавляет ALTER TABLE,
  -- а добавить ALTER'ом колонку с UNIQUE SQLite не умеет — и объявление здесь разошлось бы
  -- с тем, что реально получается у мигрировавшей базы.
  guest_token       TEXT,
  -- До какого момента заявка держит номер (раздел 9.1). Формат как у created_at — UTC
  -- "ГГГГ-ММ-ДД ЧЧ:ММ:СС", поэтому сравнение сроков в SQL обычное строковое. Пусто у
  -- остальных статусов: они держат номер, пока не закроются. Правило — lib/roomHold.ts.
  hold_until        TEXT,
  -- Продления удержания администратором (задача 6): JSON-список {at, from, to} в том же
  -- формате моментов, по порядку. Колонкой, а не отдельной таблицей, намеренно: откат на
  -- версию до задачи 6 её просто не замечает, а её db:clear и db:seed -- --reset удаляют
  -- историю вместе с заявкой. Отдельная таблица со ссылкой на bookings уронила бы старый сид
  -- на внешнем ключе, а старая очистка оставила бы строки, которые прилипли бы к новым
  -- заявкам с теми же номерами.
  hold_extensions   TEXT NOT NULL DEFAULT '[]',
  updated_at        TEXT,
  -- Когда запись стала бронью: подтверждение заявки или создание сразу подтверждённой
  -- (задача 10). Только для истории: у подтверждённых до задачи 10 пусто — момент неизвестен.
  confirmed_at      TEXT,
  checked_in_at     TEXT,
  checked_out_at    TEXT,
  -- Когда запись закрыли отказом, отменой или неявкой (CLOSING_STATUSES,
  -- lib/bookingLifecycle.ts). Пусто у открытых записей и у закрытых до задачи 10.
  closed_at         TEXT,
  -- Из какого статуса закрыли (задача 10): отменённая из 'pending' — заявка, от которой
  -- отказался гость, а не бронь. Записанный факт, а не вывод из моментов: у броней,
  -- подтверждённых до задачи 10, confirmed_at пуст. Пусто у закрытых до задачи 10.
  closed_from       TEXT,
  -- Номер заявки (задача 11): id первой строки заявки — «якоря». Строка по-прежнему один номер,
  -- заявка — группа строк с общим request_id. Поля заявки (даты, статус, срок и история
  -- удержания, гость, контакты, заметка, источник, моменты) пишутся во все строки сразу и
  -- читаются из якоря. Пустым не бывает: бэкфилл при каждом запуске и триггер на вставку
  -- (lib/db/migrate.ts) — строки старого кода после отката становятся заявками из одного номера.
  -- Индекс и триггер — в миграции: на старой базе schema.sql выполняется до появления колонки.
  request_id        INTEGER,
  -- Сколько из guests дети (задача 11). NULL — не записано: все записи до задачи 11 и заявки,
  -- пришедшие прежним телом запроса, где есть только общее число гостей.
  children          INTEGER,
  -- С какими редакциями документов согласился гость (задание docs/footer-docs, п. 7): JSON-список {role, editionId, fieldValues},
  -- только в первой строке заявки — один раз на заявку, в отличие от полей выше; первая строка не удаляется. NULL — записи нет: заявка
  -- до учёта редакций, заявка администратора. Колонкой, а не таблицей, по той же причине, что hold_extensions: прежняя очистка
  -- (foreign_keys выключены, счётчик обнуляется) оставила бы строки таблицы, и они прилипли бы к новым заявкам с теми же номерами.
  -- Формат и разбор — lib/documentAcceptance.ts, значения считает lib/siteDocuments.ts.
  document_acceptance TEXT
);

-- Индексы только по колонкам, которые были и в старой таблице: schema.sql выполняется
-- до миграции, когда на старой базе новых колонок ещё нет.
CREATE INDEX IF NOT EXISTS idx_bookings_room ON bookings(room_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings(check_in, check_out);

-- История писем гостю по заявке (раздел 9): строка на каждую попытку отправки, включая
-- неудачную и пропущенную. Нужна администратору в карточке: он должен видеть, дошло ли до
-- гостя письмо, а не гадать. Отдельной таблицей, а не колонками в bookings: писем по одной
-- заявке несколько, и статус может меняться не один раз.
-- Адрес пишется тот, на который отправляли: гость мог позже его исправить.
CREATE TABLE IF NOT EXISTS guest_emails (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  kind       TEXT NOT NULL CHECK (kind IN ('received','confirmed','closed')),
  outcome    TEXT NOT NULL CHECK (outcome IN ('sent','failed','unconfigured','demo')),
  address    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_guest_emails_booking ON guest_emails(booking_id, id);

-- Правки цены, описания и продажи категории в формате кода до задачи 20, этап 5. Сайт её больше
-- не читает: источник — room_categories. Новый код пишет сюда те же три поля конкретными
-- значениями (зеркало), чтобы откат на старый код показал то же, что новый, а правки, которые
-- старый код сделает до перезапуска или после отката, при следующем открытии базы переносятся
-- в room_categories (lib/db/roomCategoriesHandoff.ts). Удаляется на этапе 12.
-- В старом коде: нет строки или NULL в колонке — значение из конфига.
CREATE TABLE IF NOT EXISTS room_overrides (
  room_id         TEXT PRIMARY KEY,
  price_per_night INTEGER,
  description     TEXT,
  is_active       INTEGER NOT NULL DEFAULT 1,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Услуги, в отличие от номеров, полностью живут в БД: их нужно добавлять и убирать из админки,
-- а оверлеем поверх конфига добавить новую услугу нельзя. config.services — начальное наполнение
-- при первом запуске (lib/db/services.ts), дальше источник истины — эта таблица.
-- is_active — «предлагается гостям в форме заявки». Удалить насовсем можно только услугу, которой
-- нет ни в одной записи bookings.upsell_ids (внешнего ключа нет: целостность держит
-- lib/db/services.ts, deleteService); иначе — is_active = 0.
--
-- Колонки от display_name и ниже — витрина услуги (задача 20, этап 3): карточка «Ключевых услуг» на
-- странице «Услуги». С этапа 9 их читает сайт (lib/showcase.ts) и пишет админка (lib/db/services.ts);
-- из конфига их один раз переносит открытие базы (lib/db/serviceShowcaseHandoff.ts, метка
-- service_showcase). Код до задачи 20 их не выбирает и не пишет.
-- На старой базе их добавляет lib/db/migrate.ts (COLUMN_MIGRATIONS) в том же порядке и с теми же
-- определениями. Все допускают NULL или имеют умолчание: код до задачи 20 вставляет услугу без
-- них и после отката должен продолжать это делать.
-- На services ссылаются service_media и showcase_placements (ниже). Если таблицу когда-нибудь
-- придётся пересобирать (recreateTable), это делается при выключенных внешних ключах, как
-- пересборка bookings, иначе RENAME уведёт их ссылки на services_legacy.
CREATE TABLE IF NOT EXISTS services (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL,
  unit        TEXT NOT NULL CHECK (unit IN ('once','per_night','per_person','per_person_per_night')),
  photo       TEXT NOT NULL DEFAULT '',
  is_active   INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT,
  -- Название на витрине. NULL — витрина показывает name. Бронирование, письма и админка брони
  -- всегда показывают name: это одна услуга, а не её копия.
  display_name       TEXT,
  -- Полный текст для карточки и будущего подробного показа (формат не выбран). Короткий
  -- текст — description.
  detail_description TEXT,
  -- Бейдж карточки: included / paid / on_request. Хранится, а не выводится из цены: трансфер
  -- платный и при этом «по запросу». Набор проверяется в коде, не CHECK.
  card_status        TEXT,
  -- Время работы: «Ежедневно 7:30–11:00»
  schedule           TEXT,
  -- Короткие факты карточки: JSON-список строк
  details            TEXT NOT NULL DEFAULT '[]',
  -- Мелкая строка под фактами
  note               TEXT,
  -- Публичная модель услуги (задача «Страница услуг», шаг C1): одна услуга — независимые
  -- контексты заявки (is_active, цена, порядок выше) и сайта (ниже). Пока никто не читает и не
  -- пишет: наполнение и переключение сайта и админки — следующие шаги. Наборы значений — в
  -- lib/serviceFields.ts, lib/serviceCategories.ts, без CHECK (как у card_status). Статус услуги —
  -- card_status выше; заголовок карточки ключевой — display_name, тизер — detail_description,
  -- основное фото — первое в service_media. Добавляет на старой базе lib/db/migrate.ts в том же
  -- порядке; умолчания нужны коду до этого шага, который вставляет услугу без этих колонок.
  -- Показывать на сайте. Выключено — услуги на сайте нет, остальное ниже сохраняется
  public_visible      INTEGER NOT NULL DEFAULT 0,
  -- ordinary / key / expanded; NULL — не выбрано. Обязательно только у показанной на сайте
  representation      TEXT,
  -- Категория обычной услуги (ключ lib/serviceCategories.ts) и место в ней. У услуги ровно одна
  -- категория; хранится и у скрытой и при другом представлении — смена не теряет выбор
  category_key        TEXT,
  category_sort_order INTEGER,
  -- Место в блоке «Ключевые услуги»; хранится и у скрытой, чтобы при возврате она встала на место
  key_sort_order      INTEGER,
  -- Подробности в pop-up: показ, текст, действие после просмотра (none / contact). Фото и факты —
  -- общие у услуги (service_media, service_facts). Выключенный показ текст не стирает
  popup_enabled       INTEGER NOT NULL DEFAULT 0,
  popup_description   TEXT,
  popup_action        TEXT NOT NULL DEFAULT 'none',
  -- Расширенная услуга (C8): своя страница /services/<slug> и промо на странице «Услуги» — это
  -- представления этой же услуги. Правила — lib/serviceExpanded.ts, пишет только lib/db/services.ts.
  -- Всё хранится и у скрытой, и при другом представлении: смена не теряет заполненное.
  -- slug — адрес страницы. Назначается при первом выборе «Расширенная», до первой публикации его
  -- можно поправить, после — закреплён; переименование и смена представления его не меняют.
  -- Уникальный частичный индекс — lib/db/migrate.ts (на старой базе колонки ещё нет, когда
  -- выполняется этот файл)
  slug                   TEXT,
  -- Место в промо-блоке; есть только у показанной расширенной (0..N−1), как key_sort_order
  expanded_sort_order    INTEGER,
  -- Когда расширенная впервые показана на сайте (UTC). Есть — адрес закреплён
  expanded_published_at  TEXT,
  -- Первый экран: надзаголовок, H1 (NULL — заголовок на сайте или название), вводный текст
  page_label             TEXT,
  page_title             TEXT,
  page_intro             TEXT,
  about_heading          TEXT,
  about_text             TEXT,
  features_heading       TEXT,
  -- Заголовок «Полезно знать» (факты — service_info_facts)
  info_heading           TEXT,
  -- Финальная кнопка: none / contact (набор — SERVICE_POPUP_ACTIONS)
  page_cta               TEXT NOT NULL DEFAULT 'none',
  -- Промо на странице «Услуги»: надзаголовок, заголовок (NULL — заголовок на сайте или название),
  -- собственный текст (не вводный текст страницы и не текст карточки)
  promo_label            TEXT,
  promo_title            TEXT,
  promo_teaser           TEXT,
  -- Услуга в заявке из нескольких номеров: 'room' — выбирается для номера, 'request' — один раз на всю
  -- заявку. NULL — явного выбора нет, действует правило lib/serviceFields.ts (effectiveBookingScope).
  -- Связи с unit в схеме нет: код до этого шага меняет unit, не зная о колонке, и не должен падать
  booking_scope          TEXT
);

-- Гость узнаётся по нормализованному телефону (lib/phone.ts): цифры E.164 без «+».
-- Имя и контакт — как в последней записанной брони. Связь bookings.guest_id
-- проставляет lib/db/bookings.ts; индекс по ней и заполнение для старых броней — lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS guests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name    TEXT NOT NULL,
  contact      TEXT NOT NULL,
  contact_key  TEXT NOT NULL,
  -- Заметка о госте, видна только персоналу
  notes        TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT,
  UNIQUE (contact_key)
);

-- Единственный админ-аккаунт сегодня; role закладывает будущие роли (ресепшен и т.д.),
-- сами роли пока не реализуются.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','reception')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── Задача 20, этап 3: хранилище управляемого содержимого ────────────────────────────────
-- С этапа 5 сайт, админка и бронирование читают ядро категорий из room_categories; её строки
-- при открытии базы создаёт и переключает lib/db/roomCategoriesHandoff.ts; удобства (этап 7) и
-- «Главное в номере» (этап 8, колонки feature_* и строки media его фото) так же переносятся
-- из конфига один раз при открытии базы; так же с этапа 9 — витрина услуг, их фото
-- (service_media), возможности отеля и «Ключевые услуги» (showcase_placements, блок
-- services_featured). Остальное ниже пока никто не читает: фото категорий идут из конфига до
-- этапа 11, размещения списка и главной — до этапа 10; наполняет их только явный перенос
-- (этап 4, npm run content:bootstrap). Здесь нет внешних ключей на bookings и из bookings: старый код,
-- сиды и задача 11 пишут брони, не зная этих таблиц.
--
-- Наборы значений (status, source, ключи групп, блоков, бейджей) не ограничены CHECK по той же
-- причине, что bookings.status: набор живёт в коде, расширение не должно требовать пересборки.
-- CHECK стоят только на числа, контракт которых не меняется, и на «ровно одну ссылку» в
-- showcase_placements. NULL проверку чисел проходит: так черновик категории оставляет поле
-- незаполненным, а не заполняет выдуманным значением.

-- Изображение. source: 'static_demo' — файл из /public репозитория (демо-контент), 'uploaded' —
-- загрузка владельца. Путь уникален внутри источника: повторное наполнение не плодит дублей.
-- Удалить изображение, на которое кто-то ссылается, не даёт сама база (внешние ключи ниже).
CREATE TABLE IF NOT EXISTS media (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT NOT NULL,
  path       TEXT NOT NULL,
  -- NULL — подпись берётся из названия того, что изображено
  alt        TEXT,
  -- CSS object-position, напр. "50% 35%"; NULL — центр
  focal      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Жизненный цикл загрузки владельца (C7, M1; только source = 'uploaded', демо не очищается;
  -- операции — lib/db/mediaLifecycle.ts). orphaned_at — с какого момента изображение никто не
  -- использует: пауза перед выводом из оборота; привязку снимает защитный триггер места показа
  -- (lib/db/mediaReferences.ts). trashed_at — выведено из оборота: привязать нельзя (тот же
  -- триггер), файл ещё может лежать на диске до физического удаления; повторная загрузка того же
  -- содержимого возвращает строку в оборот. Обе — момент UTC, как created_at. На старой базе их
  -- добавляет lib/db/migrate.ts в том же порядке; код до C7 их не знает, NULL — «в обороте».
  orphaned_at TEXT,
  trashed_at  TEXT,
  -- Сохранённый мастер загрузки (C7, M2; lib/media/upload.ts): размеры в пикселях, размер файла
  -- в байтах и тип содержимого. Описывают файл, лежащий в MEDIA_DIR, а не исходник владельца. NULL —
  -- у демо-изображений и у строк, созданных до M2: их файлы не переписываются. На старой базе
  -- колонки добавляет lib/db/migrate.ts в том же порядке.
  width       INTEGER,
  height      INTEGER,
  bytes       INTEGER,
  mime        TEXT,
  UNIQUE (source, path)
);

-- Аренда резервной копии (C7, M1; lib/db/mediaLifecycle.ts): пока строка живая (expires_at в
-- будущем), файлы изображений с диска не удаляются. Одна копия за раз — ключ 'backup'. Продлевает
-- и снимает только holder (случайный токен запуска); истёкшая аренда не продлевается — копия,
-- потерявшая её, недействительна. Момент — UTC, как created_at. В снимке базы строки быть не
-- должно: снимок её стирает, иначе восстановленная база держала бы очистку до истечения срока.
CREATE TABLE IF NOT EXISTS media_lease (
  key        TEXT PRIMARY KEY,
  holder     TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Категория номера. id — стабильный ключ, тот же, что bookings.room_id: у нынешних категорий
-- он сохранится, новым выдаётся непрозрачный room_<…>. slug — адрес страницы, отдельно от id;
-- пустой у черновика. status: 'draft' → 'published' (навсегда); после публикации продажу
-- включает и выключает is_active. Черновик хранится частично заполненным: всё, что нужно
-- публикации (name, slug, capacity, units_count, price_per_night), допускает NULL, а полноту
-- проверяет публикация. area, layout_detail, layout_label, signature_value, signature_label — с
-- задачи 11 legacy: не обязательны, админка их не пишет, сайт не читает (их заменили
-- характеристики карточки, room_category_specs); колонки остаются ради отката.
CREATE TABLE IF NOT EXISTS room_categories (
  id               TEXT PRIMARY KEY,
  slug             TEXT,
  status           TEXT NOT NULL DEFAULT 'draft',
  is_active        INTEGER NOT NULL DEFAULT 0,
  published_at     TEXT,
  name             TEXT,
  -- Короткое описание для карточек
  description      TEXT,
  long_description TEXT,
  additional_note  TEXT,
  tagline          TEXT,
  story_heading    TEXT,
  capacity         INTEGER CHECK (capacity >= 1),
  -- м²; дробная площадь допустима
  area             REAL CHECK (area > 0),
  layout_detail    TEXT,
  layout_label     TEXT,
  highlight        TEXT,
  signature_value  TEXT,
  signature_label  TEXT,
  context_label    TEXT,
  -- Чипы отличий в каталоге: JSON-список строк
  key_features     TEXT NOT NULL DEFAULT '[]',
  -- Тип размещения для вкладок каталога («Номера», «Люксы»)
  catalog_group    TEXT,
  sort_priority    INTEGER,
  -- Цена 0 допустима, отрицательная — нет
  price_per_night  INTEGER CHECK (price_per_night >= 0),
  -- Физических номеров категории. 0 не означает «снят с продажи» — для этого is_active
  units_count      INTEGER CHECK (units_count >= 1),
  -- Необязательный блок «Главное в номере» (этап 8): feature_enabled — показ на сайте, тексты
  -- хранятся и при выключенном показе; показ требует заголовок и текст (проверяет запись,
  -- lib/db/rooms.ts). Фото необязательно; до этапа 11 его ставит только перенос из конфига
  feature_enabled  INTEGER NOT NULL DEFAULT 0,
  feature_eyebrow  TEXT,
  feature_heading  TEXT,
  feature_text     TEXT,
  feature_media_id INTEGER REFERENCES media(id),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT,
  -- Порядок категорий в админке, шахматке, форме брони и везде, где нет своей сортировки
  -- (этап 5; у категорий из конфига — их порядок в конфиге). «Рекомендуемые» на сайте —
  -- sort_priority, а без него — этот порядок. Последней колонкой: на старой базе её добавляет
  -- lib/db/migrate.ts, и порядок колонок новой и обновлённой базы должен совпасть.
  sort_order       INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_room_categories_slug ON room_categories(slug) WHERE slug IS NOT NULL;

-- Фото категории по порядку. Первое — главное (обложка карточки, каталога, главной и страницы
-- номера); отдельного «главного» нет — его переставляют в начало. Нет строк — заглушка.
-- alt — подпись фото в этой категории (C7, фото категорий): подпись относится к месту показа, а не к
-- файлу (одно и то же фото может стоять в другой категории или в «Главном в номере» с другой
-- подписью). NULL — подпись не задана: сайт подставляет название номера. Последней колонкой: на
-- старой базе её добавляет lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS room_category_media (
  category_id TEXT NOT NULL REFERENCES room_categories(id) ON DELETE CASCADE,
  media_id    INTEGER NOT NULL REFERENCES media(id),
  sort_order  INTEGER NOT NULL,
  alt         TEXT,
  PRIMARY KEY (category_id, media_id)
);

-- Общий каталог удобств номера: удобство заводится один раз и назначается многим категориям.
-- group_key — одна из фиксированных групп (comfort, bathroom, tech, service); названия, порядок
-- групп и их иконки — в lib/roomAmenityGroups.ts. icon не используется (этап 7: иконка — у группы,
-- поштучных иконок нет). sort_order — порядок внутри группы, один для всех категорий. Название
-- уникально и без учёта регистра и пробелов по краям: это держит запись (lib/db/amenities.ts,
-- BEGIN IMMEDIATE), UNIQUE(name) здесь — страховка от точного повтора.
CREATE TABLE IF NOT EXISTS amenities (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  group_key  TEXT NOT NULL,
  icon       TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);

-- sort_order — порядок удобства в этой категории (карточка номера, полный список, порядок внутри
-- групп на странице номера). NULL — порядок не задан: такие связи идут после упорядоченных, в
-- порядке каталога (группа → amenities.sort_order). NULL бывает у связей, созданных до этой колонки,
-- переходом этапа 7 и кодом до неё после отката; редактор категории пишет весь набор с позициями.
-- Последней колонкой: на старой базе её добавляет lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS room_category_amenities (
  category_id TEXT NOT NULL REFERENCES room_categories(id) ON DELETE CASCADE,
  amenity_id  INTEGER NOT NULL REFERENCES amenities(id) ON DELETE CASCADE,
  sort_order  INTEGER,
  PRIMARY KEY (category_id, amenity_id)
);

-- Характеристики первого уровня на карточке категории: 0–4 типа из фиксированной библиотеки
-- (lib/roomCardSpecs.ts) в выбранном порядке. value — значение ручного типа; у автоматического
-- (capacity) NULL: значение строится из системной вместимости при чтении. Лимит 4 и непустое
-- ручное значение держит запись (lib/db/rooms.ts). Существующие категории получают Площадь
-- (значение из поля площади, один раз), Вместимость и кровать / планировку по стандартной подписи —
-- lib/db/roomCardSpecsHandoff.ts, метки 'room_card_specs' и 'room_card_layout'. Колонки
-- room_categories area, layout_*, signature_* с тех пор не читаются и не пишутся админкой.
CREATE TABLE IF NOT EXISTS room_category_specs (
  category_id TEXT NOT NULL REFERENCES room_categories(id) ON DELETE CASCADE,
  spec_key    TEXT NOT NULL,
  value       TEXT,
  sort_order  INTEGER NOT NULL,
  PRIMARY KEY (category_id, spec_key)
);

-- Фото услуги по порядку; первое — обложка карточки, остальные — для подробного показа.
-- Устроено как room_category_media.
-- alt — подпись фото в карточке услуги (этап 9): подпись относится к месту показа, а не к файлу,
-- поэтому живёт на связи, а не в media.alt — одна строка media может стоять и в карточке, и в
-- блоке «Главное в номере», и в галерее с разными подписями. NULL — подпись не задана, карточка
-- берёт свой заголовок. Последней колонкой: на старой базе её добавляет lib/db/migrate.ts.
CREATE TABLE IF NOT EXISTS service_media (
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  media_id   INTEGER NOT NULL REFERENCES media(id),
  sort_order INTEGER NOT NULL,
  alt        TEXT,
  PRIMARY KEY (service_id, media_id)
);

-- Типизированные факты публичной услуги (шаг C1): 0–4 типа из фиксированного справочника
-- (lib/serviceFacts.ts) в выбранном порядке, тип у услуги не повторяется. Устроено как
-- room_category_specs. value — ручное значение; у «Стоимости» услуги, предлагаемой в заявке, NULL:
-- значение строится из цены и способа расчёта при чтении. Лимит 4 и правила значения держит запись.
-- Удаление услуги снимает её факты. Пока никто не читает и не пишет.
CREATE TABLE IF NOT EXISTS service_facts (
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  fact_key   TEXT NOT NULL,
  value      TEXT,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (service_id, fact_key)
);

-- Фото страницы и промо расширенной услуги (C8) по местам: hero (первый экран, одно, обязательно
-- для показа), about (одно), promo (одно, необязательно — без него промо берёт фото первого экрана),
-- gallery (0 или 3–8 по порядку). Устроено как service_media: строка media общая, подпись — у места
-- показа (NULL — заголовок страницы). Замена меняет связь только этого места, «убрать» снимает
-- связь, файл остаётся (его уберёт уборка, если он больше нигде не нужен). Лимиты держит запись.
CREATE TABLE IF NOT EXISTS service_page_media (
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  slot       TEXT NOT NULL,
  media_id   INTEGER NOT NULL REFERENCES media(id),
  sort_order INTEGER NOT NULL,
  alt        TEXT,
  PRIMARY KEY (service_id, slot, media_id)
);

-- Пункты «Что входит» расширенной услуги (C8): 2–6 для показа, порядок — sort_order. Название и
-- описание обязательны для показа (черновик хранит пустые), fact — один короткий текст без иконки,
-- фото необязательно, подпись — у пункта (NULL — название пункта). Весь список пишется целиком.
CREATE TABLE IF NOT EXISTS service_features (
  service_id  TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  sort_order  INTEGER NOT NULL,
  title       TEXT,
  description TEXT,
  fact        TEXT,
  media_id    INTEGER REFERENCES media(id),
  alt         TEXT,
  PRIMARY KEY (service_id, sort_order)
);

-- Факты «Полезно знать» расширенной услуги (C8): 1–6 типов из того же справочника, что
-- service_facts (lib/serviceFacts.ts), свой набор и порядок — с фактами первого экрана не
-- синхронизируется. Правила значения — как у service_facts. Нет строк — раздела нет.
CREATE TABLE IF NOT EXISTS service_info_facts (
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  fact_key   TEXT NOT NULL,
  value      TEXT,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (service_id, fact_key)
);

-- Тексты сайта, которые владелец задаёт в одном месте (C8: общий заголовок промо-блока
-- расширенных услуг, ключ 'services.expanded_intro'). value — JSON. Строки нет — умолчание из кода.
CREATE TABLE IF NOT EXISTS site_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Настройки владельца для системных категорий обычных услуг (шаг C1). Сами категории, их
-- названия по умолчанию и иконки — справочник разработчика lib/serviceCategories.ts: свою
-- категорию завести нельзя, иконку не меняют. Строки нет — категория включена, название по
-- умолчанию, порядок справочника. display_name NULL — название по умолчанию. Пока никто не
-- читает и не пишет.
CREATE TABLE IF NOT EXISTS service_categories (
  key          TEXT PRIMARY KEY,
  display_name TEXT,
  is_enabled   INTEGER NOT NULL DEFAULT 1,
  sort_order   INTEGER NOT NULL,
  updated_at   TEXT
);

-- Возможность отеля, которую не бронируют: стойка 24/7, хранение багажа, парковка по запросу.
-- Не услуга с ценой 0: цены и участия в заявке у неё нет. Название одно, текста два: короткий
-- (главная, списки) и полный (карточка). Поля карточки — как у витрины услуги.
CREATE TABLE IF NOT EXISTS hotel_amenities (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  name               TEXT NOT NULL,
  description        TEXT,
  detail_description TEXT,
  media_id           INTEGER REFERENCES media(id),
  card_status        TEXT,
  schedule           TEXT,
  details            TEXT NOT NULL DEFAULT '[]',
  note               TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT
);

-- Где на витрине показывается услуга или возможность отеля и в каком порядке. Строка — это
-- показ, а не копия: одна запись может стоять в нескольких блоках. Блоки бывают смешанными
-- («Ключевые услуги», «Сервис и забота»), поэтому порядок — общий список блока, а не поля
-- в двух таблицах. block: services_featured, services_catalog, home_care; group_key — группа
-- в списке «Ещё для вашего комфорта», в остальных блоках пустая строка. Ровно одна ссылка.
CREATE TABLE IF NOT EXISTS showcase_placements (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  block            TEXT NOT NULL,
  group_key        TEXT NOT NULL DEFAULT '',
  service_id       TEXT REFERENCES services(id) ON DELETE CASCADE,
  hotel_amenity_id INTEGER REFERENCES hotel_amenities(id) ON DELETE CASCADE,
  sort_order       INTEGER NOT NULL,
  -- Свой короткий текст этого места показа (сейчас — «Сервис и забота» на главной, block home_care):
  -- как подпись фото на связи, он относится к месту, а не к услуге. NULL — своего текста нет.
  -- Последней колонкой: на старой базе её добавляет lib/db/migrate.ts
  teaser           TEXT,
  -- Временно скрыто с главной (block home_care): размещение, свой текст и порядок сохраняются, место в лимите
  -- занято, сайт карточку не рисует. 0 — показывается. Читает lib/db/homeCare.ts; после teaser, как её ALTER на старой базе
  hidden           INTEGER NOT NULL DEFAULT 0,
  CHECK ((service_id IS NULL) <> (hotel_amenity_id IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_showcase_service
  ON showcase_placements(block, group_key, service_id) WHERE service_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_showcase_hotel_amenity
  ON showcase_placements(block, group_key, hotel_amenity_id) WHERE hotel_amenity_id IS NOT NULL;

-- «Сервис и забота» на главной — настройки блока, одна строка (id = 1). Состав, порядок и свой текст
-- пунктов — строки showcase_placements (block = 'home_care', только service_id, teaser); здесь —
-- остальное: показ, тексты и одно общее фото блока. Заполняет её один раз переход из конфига
-- (lib/db/homeCareHandoff.ts, метка 'home_care' в legacy_handoff), дальше ведёт админка
-- «Услуги → На главной» (lib/db/homeCare.ts), одной записью на весь черновик. Показ, тексты и фото —
-- независимые состояния: enabled управляет только показом, неполный черновик хранится как есть;
-- сайт показывает блок, только когда есть заголовок, фото и минимум две доступные гостю услуги
-- (lib/homeCare.ts). media_id — место показа фото в реестре C7 (lib/db/mediaReferences.ts);
-- подпись фото — media_alt (NULL — на сайте заголовок блока), строки media она не меняет.
-- revision — версия блока: растёт на единицу при каждой записи (время с миллисекундами двух записей
-- подряд могло бы совпасть); форма присылает её обратно, запись сверяет.
CREATE TABLE IF NOT EXISTS home_care_block (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  enabled    INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  eyebrow    TEXT,
  heading    TEXT,
  intro      TEXT,
  media_id   INTEGER REFERENCES media(id),
  media_alt  TEXT,
  revision   INTEGER NOT NULL DEFAULT 0
);

-- Передача данных от кода до переключения (задача 20, этап 5; lib/db/roomCategoriesHandoff.ts).
-- Строка 'room_overrides' — снимок room_overrides, каким его в последний раз оставил новый код;
-- отличие от снимка значит правку старого кода (сборка, пока работает старый релиз, или откат),
-- и она переносится в room_categories. Есть строка — база переключена, конфиг ядро категорий
-- больше не задаёт. Строка 'room_baseline' — исходные цена и описание категорий на момент
-- переключения: к ним возвращает «Вернуть исходные»; после записи не меняется. value — JSON.
-- Удаляется на этапе 12 вместе с room_overrides.
CREATE TABLE IF NOT EXISTS legacy_handoff (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Контакты и расположение отеля — одна строка на сайт (id = 1). Единственный источник для всего
-- публичного сайта, писем и документов: читает только lib/hotelContacts.ts
-- (getHotelContacts), до появления этой таблицы те же данные лежали в config/site.config.ts.
-- Заполняет её один раз перенос из конфига (lib/db/hotelContactsHandoff.ts, метка 'hotel_contacts'
-- в legacy_handoff); дальше конфиг на неё не влияет. Здесь только публичные данные отеля:
-- юридические реквизиты (в том числе юридический адрес), почтовый транспорт и ключи карты сюда
-- не входят. Пустой необязательный канал — NULL («канала нет»), не пустая строка.
-- telegram — имя без «@» (ссылка https://t.me/<имя> строится в коде); whatsapp — номер в E.164
-- («+79000000000», ссылка wa.me строится в коде). География — latitude/longitude (WGS 84);
-- yandex_place_url — необязательная ссылка на карточку объекта в Яндекс Картах, ссылка на точку
-- без неё строится из координат.
CREATE TABLE IF NOT EXISTS hotel_contacts (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  phone               TEXT NOT NULL CHECK (trim(phone) <> ''),
  email               TEXT NOT NULL CHECK (trim(email) <> ''),
  telegram            TEXT CHECK (telegram IS NULL OR trim(telegram) <> ''),
  whatsapp            TEXT CHECK (whatsapp IS NULL OR trim(whatsapp) <> ''),
  vk_url              TEXT CHECK (vk_url IS NULL OR trim(vk_url) <> ''),
  address_postal_code TEXT CHECK (address_postal_code IS NULL OR trim(address_postal_code) <> ''),
  address_city        TEXT CHECK (address_city IS NULL OR trim(address_city) <> ''),
  address_street      TEXT NOT NULL CHECK (trim(address_street) <> ''),
  address_district    TEXT CHECK (address_district IS NULL OR trim(address_district) <> ''),
  latitude            REAL CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude           REAL CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  yandex_place_url    TEXT CHECK (yandex_place_url IS NULL OR trim(yandex_place_url) <> ''),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);

-- Страницы отеля в соцсетях — упорядоченный список «Мы в соцсетях» (общие данные отеля, не настройка одной страницы).
-- Единственный источник для подвала и страницы контактов: читает только lib/hotelSocialLinks.ts, пишет только
-- lib/db/hotelSocialLinks.ts. Платформа — системная (lib/socialPlatforms.ts: ВКонтакте, Telegram, MAX, Одноклассники,
-- YouTube, Rutube), одна запись каждой; название и иконку задаёт система, владелец — ссылку и порядок. Допустимые
-- платформы и форму ссылки держит код (lib/socialLinkFields.ts), в схеме — только уникальность платформы и порядка:
-- набор платформ можно расширить без миграции. Весь список пишется целиком одной транзакцией (черновик в админке
-- сохраняется явно), версия списка — hotel_social_links_state.revision: устаревшая вкладка получает `stale`.
-- Прежнее поле hotel_contacts.vk_url больше ничего не читает: его однократно переносит
-- lib/db/hotelSocialLinksHandoff.ts (метка 'social_links' в legacy_handoff), после чего удаление соцсети владельцем
-- не восстанавливается; колонку не удаляют и не обнуляют.
CREATE TABLE IF NOT EXISTS hotel_social_links (
  platform   TEXT PRIMARY KEY CHECK (trim(platform) <> ''),
  url        TEXT NOT NULL CHECK (trim(url) <> ''),
  sort_order INTEGER NOT NULL UNIQUE,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS hotel_social_links_state (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0
);

-- Контакты подразделений («Отдел бронирования», «Ресторан», …) — до 5 записей, ведёт владелец в админке
-- «Контакты и расположение». Читает сайт (страница контактов) через lib/hotelDepartmentContacts.ts,
-- пишет только lib/db/hotelDepartmentContacts.ts. id — AUTOINCREMENT: стабильный и не переиспользуется
-- даже после удаления последней записи, поэтому другие разделы ссылаются на подразделение по id, а не
-- по названию (название владелец меняет свободно). Хотя бы один канал — телефон или почта. Часы работы —
-- свободный текст ≤ 80 символов только для показа; расписанием (ресторана, завтрака) они не служат.
-- Предел 5 и порядок держит запись (BEGIN IMMEDIATE), в схеме — только неповторимость порядкового номера.
-- Пустой необязательный канал — NULL. Новая таблица: существующие данные не трогает, колонок в старых
-- таблицах не добавляет.
CREATE TABLE IF NOT EXISTS hotel_department_contacts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL CHECK (trim(name) <> ''),
  phone      TEXT CHECK (phone IS NULL OR trim(phone) <> ''),
  email      TEXT CHECK (email IS NULL OR trim(email) <> ''),
  hours      TEXT CHECK (hours IS NULL OR trim(hours) <> ''),
  sort_order INTEGER NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);

-- Версия списка контактов подразделений: растёт на единицу при каждой записи (создание, правка,
-- удаление, порядок). Редактор присылает версию, с которой открыт, — устаревшая вкладка получает
-- `stale` и ничего не затирает. Одна строка (id = 1), её создаёт первая запись или первое чтение.
CREATE TABLE IF NOT EXISTS hotel_department_contacts_state (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0
);

-- Реквизиты организации — одна строка на сайт (id = 1), строки может не быть (реквизиты не указаны
-- или владелец их очистил). Единственный источник для подвала и блока
-- «Реквизиты» на /guests и /contacts: читает только lib/legalDetails.ts (getLegalDetails); до этой таблицы те
-- же данные лежали в siteConfig.legal. Заполняет её один раз перенос из конфига
-- (lib/db/legalDetailsHandoff.ts, метка 'legal_details' в legacy_handoff). Метка остаётся и после
-- очистки реквизитов: конфиг их больше не восстановит. Здесь только сведения об организации:
-- фактический адрес, телефон и почта — контакты отеля (hotel_contacts), в эту таблицу не копируются.
-- Необязательное значение — NULL («не указано»). Поля, которых у формы нет (КПП у ИП, ОГРНИП у ООО),
-- пустые. Версия реквизитов — отдельная строка legal_details_version: растёт на единицу при каждой
-- записи, включая очистку, поэтому форма, открытая до очистки, не может затереть заново заведённые данные.
CREATE TABLE IF NOT EXISTS legal_details (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  form            TEXT NOT NULL CHECK (form IN ('company', 'entrepreneur')),
  form_short      TEXT NOT NULL CHECK (trim(form_short) <> ''),
  form_label      TEXT NOT NULL CHECK (trim(form_label) <> ''),
  name            TEXT NOT NULL CHECK (trim(name) <> ''),
  inn             TEXT NOT NULL CHECK (trim(inn) <> ''),
  kpp             TEXT CHECK (kpp IS NULL OR trim(kpp) <> ''),
  ogrn            TEXT CHECK (ogrn IS NULL OR trim(ogrn) <> ''),
  ogrnip          TEXT CHECK (ogrnip IS NULL OR trim(ogrnip) <> ''),
  legal_address   TEXT CHECK (legal_address IS NULL OR trim(legal_address) <> ''),
  registry_number TEXT CHECK (registry_number IS NULL OR trim(registry_number) <> ''),
  registry_href   TEXT CHECK (registry_href IS NULL OR trim(registry_href) <> ''),
  category        TEXT CHECK (category IS NULL OR trim(category) <> ''),
  -- Банковские реквизиты (необязательные; строки — ведущие нули не теряются). Дописаны позже: на уже
  -- созданной таблице их добавляет lib/db/migrate.ts, порядок и определения — как здесь (npm run check:schema)
  account         TEXT CHECK (account IS NULL OR trim(account) <> ''),
  bank_name       TEXT CHECK (bank_name IS NULL OR trim(bank_name) <> ''),
  bik             TEXT CHECK (bik IS NULL OR trim(bik) <> ''),
  corr_account    TEXT CHECK (corr_account IS NULL OR trim(corr_account) <> ''),
  CHECK (registry_href IS NULL OR registry_number IS NOT NULL)
);

-- Версия состояния реквизитов (есть они или нет, и какие). Строки нет — версия 0. Форма в админке
-- присылает версию, с которой открыта; запись сверяет её с этой строкой (lib/db/legalDetails.ts).
CREATE TABLE IF NOT EXISTS legal_details_version (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision >= 0)
);

-- PDF-документы страницы «Гостям» (условия, правила, политики). Файл лежит в самой строке (content):
-- замена и удаление — один оператор, файлов-сирот нет, а резервная копия базы (media:backup — снимок
-- через онлайн-API SQLite) увозит документы сама. Это не изображения C7: sharp и таблица media не
-- участвуют. Обычные списки читают только метаданные — колонку content выбирает лишь выдача файла
-- (lib/documents.ts). id — случайный токен: публичный адрес /documents/<id>.pdf не меняется при
-- замене файла, всегда отдаёт актуальную версию, старые версии не хранятся. is_published = 0 —
-- документ скрыт: публичного адреса, ссылок и места в списке нет (404). purpose — назначение;
-- единственное значение 'stay_rules' («Правила проживания», на него ссылается «Полные правила
-- проживания →») уникально среди всех документов, включая скрытые. revision — версия строки
-- (растёт при любой её правке и замене файла; порядок её не меняет). Число документов ограничивает
-- запись (lib/db/documents.ts, MAX_DOCUMENTS) под блокировкой записи.
CREATE TABLE IF NOT EXISTS documents (
  id           TEXT PRIMARY KEY CHECK (length(id) = 24),
  title        TEXT NOT NULL CHECK (trim(title) <> '' AND length(title) <= 120),
  content      BLOB NOT NULL CHECK (length(content) > 0),
  bytes        INTEGER NOT NULL CHECK (bytes > 0),
  sha256       TEXT NOT NULL CHECK (length(sha256) = 64),
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
  sort_order   INTEGER NOT NULL,
  purpose      TEXT CHECK (purpose IS NULL OR purpose IN ('stay_rules')),
  revision     INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_purpose ON documents(purpose) WHERE purpose IS NOT NULL;

-- Документы сайта: текст в базе, страница и PDF собираются из него (задание docs/footer-docs, этап 1). Пишет только
-- lib/db/siteDocuments.ts, читает lib/siteDocuments.ts; один раз наполняет lib/db/documentsHandoff.ts (метка 'site_documents').
-- Таблица documents выше заморожена: новый код её только читает (старые PDF, откат на прежний код).
--
-- site_documents — документ и его черновик. role — системный документ (всегда есть, название и адрес закреплены кодом,
-- lib/documentPaths.ts), NULL — свой документ отеля. slug своего назначается при первой публикации и больше не меняется.
-- draft_* не видны на сайте. current_edition_id — действующая редакция; NULL — не опубликован, на сайте 404.
-- revision растёт при каждой записи: устаревшая вкладка получает stale.
CREATE TABLE IF NOT EXISTS site_documents (
  id                 TEXT PRIMARY KEY,
  role               TEXT UNIQUE CHECK (role IS NULL OR role IN ('privacy', 'consent', 'booking_terms', 'stay_rules', 'cookies')),
  slug               TEXT UNIQUE,
  sort_order         INTEGER NOT NULL,
  is_hidden          INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0, 1)),
  draft_title        TEXT,
  draft_summary      TEXT NOT NULL DEFAULT '',
  draft_body         TEXT NOT NULL,
  current_edition_id INTEGER REFERENCES document_editions(id),
  revision           INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  CHECK (role IS NULL OR is_hidden = 0),
  CHECK (role IS NULL OR slug IS NOT NULL),
  CHECK (role IS NOT NULL OR (draft_title IS NOT NULL AND trim(draft_title) <> ''))
);

-- document_editions — опубликованные редакции, неизменяемые снимки. AUTOINCREMENT: номер не переиспользуется, на него
-- ссылается заявка (bookings.document_acceptance). field_values — значения использованных полей на момент публикации: старая редакция показывается
-- по ним, действующая — по текущим. effective_date — дата отеля, «Редакция от …». origin: seed — демо-текст переноса,
-- published — публикация, restored — возврат (restored_from), legacy_pdf — текст из прежнего PDF, только в истории.
CREATE TABLE IF NOT EXISTS document_editions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id    TEXT NOT NULL REFERENCES site_documents(id),
  title          TEXT NOT NULL,
  summary        TEXT NOT NULL DEFAULT '',
  body           TEXT NOT NULL,
  field_values   TEXT NOT NULL DEFAULT '{}',
  effective_date TEXT NOT NULL,
  published_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  origin         TEXT NOT NULL CHECK (origin IN ('seed', 'published', 'restored', 'legacy_pdf')),
  restored_from  INTEGER REFERENCES document_editions(id)
);

CREATE INDEX IF NOT EXISTS idx_document_editions_document ON document_editions(document_id, id);

CREATE TRIGGER IF NOT EXISTS trg_document_editions_no_update
BEFORE UPDATE ON document_editions
BEGIN
  SELECT RAISE(ABORT, 'document_editions: редакция неизменяема');
END;

CREATE TRIGGER IF NOT EXISTS trg_document_editions_no_delete
BEFORE DELETE ON document_editions
WHEN (SELECT role FROM site_documents WHERE id = OLD.document_id) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'document_editions: редакцию системного документа удалить нельзя');
END;

CREATE TRIGGER IF NOT EXISTS trg_site_documents_no_delete_system
BEFORE DELETE ON site_documents
WHEN OLD.role IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'site_documents: системный документ удалить нельзя');
END;

-- document_legacy_files — куда перенесён PDF из documents. Строка остаётся и после удаления своего документа (document_id NULL):
-- удалённое владельцем не возвращается. Внешнего ключа на documents нет: прежний код после отката может удалить файл.
-- legacy_sha256 другой — файл заменили во время отката, текст переносится заново. was_published — файл был на сайте: это видно в админке.
-- status: pending — ещё не разобран (разбор асинхронный, при заходе в админку), extracted — текст в истории редакций, no_text — текста нет
-- (скан), failed — файл не прочитан (пароль, сбой; повторяется при следующем запуске сайта), too_large — слишком большой для автоматического
-- переноса. Во всех случаях исходный файл остаётся в documents.
CREATE TABLE IF NOT EXISTS document_legacy_files (
  legacy_document_id TEXT PRIMARY KEY,
  legacy_sha256      TEXT NOT NULL,
  document_id        TEXT REFERENCES site_documents(id) ON DELETE SET NULL,
  was_published      INTEGER NOT NULL DEFAULT 0 CHECK (was_published IN (0, 1)),
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'extracted', 'no_text', 'failed', 'too_large'))
);

-- Адреса удалённых своих документов: не назначаются снова, иначе старая ссылка начала бы вести на другой текст
CREATE TABLE IF NOT EXISTS document_retired_slugs (
  slug TEXT PRIMARY KEY
);

-- «Городские места рядом» на главной: выбор владельца из студийных мест досуга (экран «Чем заняться» в
-- админке). Сами места — студийный контент в config/things-to-do.config.ts (id места — явный и
-- стабильный), в базе только состав и порядок выбора. home_leisure_places — места блока: place_id —
-- id места из конфига (внешнего ключа нет: контент в коде; место, убранное студией из конфига, сайт
-- не показывает, а строка исчезает при ближайшем сохранении владельца), sort_order — порядок 0..N−1.
-- Не больше трёх мест проверяет запись (lib/db/homeLeisure.ts). home_leisure_block — одна строка
-- (id = 1) с версией: revision растёт на единицу при каждой записи, форма присылает её обратно, запись
-- сверяет под BEGIN IMMEDIATE. Монотонный счётчик, а не отпечаток состава: список мог измениться и
-- вернуться к прежнему виду (A → B → A), и устаревшая вкладка не должна сойти за актуальную.
-- Заполняет таблицы один раз переход (lib/db/homeLeisureHandoff.ts, метка 'home_leisure' в
-- legacy_handoff), дальше пишет только saveHomeLeisure.
CREATE TABLE IF NOT EXISTS home_leisure_block (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE TABLE IF NOT EXISTS home_leisure_places (
  place_id   TEXT PRIMARY KEY CHECK (length(place_id) BETWEEN 1 AND 64),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0)
);

-- ── «Чем заняться»: каталог объектов (ведёт владелец в админке; прежде был студийным конфигом) ──────────────────
-- leisure_places — объект каталога. id стабильный и непрозрачный у созданных владельцем (`leisure_<hex>`) и читаемый у
-- студийных (`sulak-canyon`): адресов страниц у объектов нет, id хранится только в выборе главной и ссылках. kind: 'external'
-- — внешнее место (может стоять на карте), 'hotel' — активность отеля (на карте никогда). origin: 'studio' — объект
-- презентационного набора, 'legacy' — прежний демо-объект, сохранённый скрытым при переходе на каталог в базе, 'owner' —
-- создан владельцем; метка нужна только админке (понятная пометка происхождения), сайт её не читает. Черновик хранится
-- частично заполненным (пустые тексты допустимы): полноту проверяет публикация (lib/leisureFields.ts, leisureMissing).
-- is_published = 0 — гостю объект не виден, но остаётся в выборе главной с предупреждением. revision растёт на единицу при
-- каждой записи строки: форма присылает её обратно, запись сверяет под BEGIN IMMEDIATE (монотонный счётчик — устаревшая вкладка
-- не примет прежний состав за актуальный). card_link_* — связанная страница из разрешённых сущностей проекта вместо окна
-- подробностей ('section' — ключ раздела сайта, 'service' — id услуги с расширенной страницей); cta_kind — кнопка окна.
CREATE TABLE IF NOT EXISTS leisure_places (
  id               TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  kind             TEXT NOT NULL CHECK (kind IN ('external', 'hotel')),
  origin           TEXT NOT NULL DEFAULT 'owner' CHECK (origin IN ('studio', 'legacy', 'owner')),
  title            TEXT NOT NULL DEFAULT '',
  summary          TEXT NOT NULL DEFAULT '',
  description      TEXT NOT NULL DEFAULT '',
  note             TEXT NOT NULL DEFAULT '',
  primary_category TEXT NOT NULL,
  lat              REAL,
  lng              REAL,
  card_link_kind   TEXT CHECK (card_link_kind IS NULL OR card_link_kind IN ('section', 'service')),
  card_link_ref    TEXT,
  cta_kind         TEXT NOT NULL DEFAULT 'none' CHECK (cta_kind IN ('none', 'route', 'guide', 'hotel')),
  is_published     INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
  sort_order       INTEGER NOT NULL CHECK (sort_order >= 0),
  revision         INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((lat IS NULL) = (lng IS NULL)),
  CHECK (lat IS NULL OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180)),
  CHECK ((card_link_kind IS NULL) = (card_link_ref IS NULL))
);

-- Дополнительные категории объекта (основная — колонка primary_category). Набор значений фиксирован в коде.
CREATE TABLE IF NOT EXISTS leisure_place_categories (
  place_id     TEXT NOT NULL REFERENCES leisure_places(id) ON DELETE CASCADE,
  category_key TEXT NOT NULL,
  PRIMARY KEY (place_id, category_key)
);

-- Факты объекта по порядку. type — системный тип (подпись и значок задаёт код), placement: 'card' | 'popup' | 'both'.
-- Дорога (type = 'travel') — minutes (+ minutes_max для диапазона), mode, approx («около»); остальные — text.
CREATE TABLE IF NOT EXISTS leisure_place_facts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  place_id    TEXT NOT NULL REFERENCES leisure_places(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL CHECK (position >= 0),
  type        TEXT NOT NULL,
  placement   TEXT NOT NULL CHECK (placement IN ('card', 'popup', 'both')),
  text        TEXT NOT NULL DEFAULT '',
  minutes     INTEGER CHECK (minutes IS NULL OR minutes > 0),
  minutes_max INTEGER CHECK (minutes_max IS NULL OR minutes_max > 0),
  mode        TEXT CHECK (mode IS NULL OR mode IN ('walk', 'car', 'transit')),
  approx      INTEGER NOT NULL DEFAULT 0 CHECK (approx IN (0, 1)),
  UNIQUE (place_id, position)
);

-- Фото объекта по порядку: первое — главное (карточка, окно, главная — одни и те же связи). Подпись alt — у места показа
-- (NULL — на сайте название объекта). Место показа внесено в реестр медиа (lib/db/mediaReferences.ts, key leisure_place):
-- защита корзины, очистка и резервная копия.
CREATE TABLE IF NOT EXISTS leisure_place_media (
  place_id TEXT NOT NULL REFERENCES leisure_places(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  alt      TEXT,
  PRIMARY KEY (place_id, media_id),
  UNIQUE (place_id, position)
);

-- Авторство и лицензия файла — свойство файла, а не места показа (как focal): лицензированный снимок требует подписи везде,
-- где он показан, в том числе загруженный владельцем. Внешнего ключа на media нет намеренно: проверка медиа считает каждый
-- такой ключ местом показа (он удерживал бы файл от очистки); строку убирает триггер ниже вместе с файлом.
CREATE TABLE IF NOT EXISTS media_credits (
  media_id    INTEGER PRIMARY KEY,
  author      TEXT NOT NULL,
  license     TEXT NOT NULL,
  license_url TEXT NOT NULL DEFAULT '',
  source_url  TEXT NOT NULL DEFAULT '',
  changes     TEXT NOT NULL DEFAULT ''
);

CREATE TRIGGER IF NOT EXISTS trg_media_credits_cleanup
AFTER DELETE ON media
BEGIN
  DELETE FROM media_credits WHERE media_id = OLD.id;
END;

-- Версия каталога, одна строка (id = 1): растёт на единицу при создании и удалении объекта и при перестановке. Строки
-- объектов несут свою версию (правка), состав и порядок — эту. Заполняет её переход (lib/db/leisureCatalogHandoff.ts,
-- метка 'leisure_catalog' в legacy_handoff); дальше пишет только lib/db/leisurePlaces.ts.
CREATE TABLE IF NOT EXISTS leisure_catalog (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

-- Ресторан (страница /restaurant): три таблицы владельца; тексты, фото и структуру страницы ведёт студия
-- (config/restaurant.config.ts). Только добавление: старый код новых таблиц не читает, откат безопасен; переходов из
-- конфига нет — пустое значение значит «не указано», а не «закрыто».
--
-- ПРЕЖНЕЕ ХРАНЕНИЕ (структурные расписания). Больше НЕ читается как источник сайта и админки: единственный источник — текстовые часы
-- в restaurant_hours (ниже); данные из этих таблиц один раз переносятся туда при открытии базы (lib/db/restaurantHoursHandoff.ts). Таблицы
-- остаются как есть и ничем не удаляются: откат на прежний код продолжает их читать.
-- Расписания ресторана и завтрака (lib/db/restaurantSchedule.ts). Одна неделя на расписание: строка на день (1 — понедельник).
-- НЕТ СТРОКИ = «не указано» (на сайте день не выводится). state: 'hours' — работает с opens до closes (HH:MM; closes <= opens
-- значит «закрытие на следующие сутки», интервал принадлежит дню открытия; opens = closes запрещено), 'closed' — выходной,
-- 'all_day' — круглосуточно. Контракт строки: у hours оба времени заданы и корректны, у closed/all_day оба времени NULL —
-- «только opens» или «только closes» не пройдёт ни у одного состояния. restaurant_schedule_state — одна строка версии на ОБА
-- расписания (один черновик, одно явное сохранение): монотонный счётчик, а не отпечаток состава (A → B → A — другая версия).
CREATE TABLE IF NOT EXISTS restaurant_schedule_state (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE TABLE IF NOT EXISTS restaurant_schedule_days (
  schedule TEXT    NOT NULL CHECK (schedule IN ('restaurant', 'breakfast')),
  day      INTEGER NOT NULL CHECK (day BETWEEN 1 AND 7),
  state    TEXT    NOT NULL CHECK (state IN ('hours', 'closed', 'all_day')),
  opens    TEXT,
  closes   TEXT,
  PRIMARY KEY (schedule, day),
  CHECK (
    (
      state = 'hours'
      AND opens IS NOT NULL AND closes IS NOT NULL
      AND opens <> closes
      AND opens GLOB '[0-2][0-9]:[0-5][0-9]' AND CAST(substr(opens, 1, 2) AS INTEGER) <= 23
      AND closes GLOB '[0-2][0-9]:[0-5][0-9]' AND CAST(substr(closes, 1, 2) AS INTEGER) <= 23
    )
    OR (state IN ('closed', 'all_day') AND opens IS NULL AND closes IS NULL)
  )
);

-- PDF-меню ресторана: три фиксированные позиции (main — основное меню, breakfast — завтраки, bar — барная карта). Файл лежит
-- в строке (BLOB), как у documents, но ЭТО ДРУГАЯ ТАБЛИЦА: меню не попадает в «Документы» страницы «Гостям», в админку
-- реквизитов и в лимит юридических документов (lib/db/restaurantMenu.ts; общая только инфраструктура файла). Позиция без
-- файла — content IS NULL; публикации отдельным флагом нет: позиция с файлом показывается, без файла — нет.
-- revision — монотонный счётчик позиции: растёт при загрузке, замене и удалении и НЕ откатывается после удаления (иначе
-- вкладка, открытая до «удалил и загрузил другой файл», сошла бы за актуальную). Размер bytes равен фактической длине BLOB.
CREATE TABLE IF NOT EXISTS restaurant_menu_slots (
  slot       TEXT PRIMARY KEY CHECK (slot IN ('main', 'breakfast', 'bar')),
  revision   INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  content    BLOB,
  bytes      INTEGER,
  sha256     TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  CHECK (
    (content IS NULL AND bytes IS NULL AND sha256 IS NULL)
    OR (
      content IS NOT NULL AND bytes IS NOT NULL AND sha256 IS NOT NULL
      AND bytes > 0 AND bytes = length(content)
      AND length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'
    )
  )
);

-- Часы работы ресторана и завтрака (lib/db/restaurantHours.ts): ДВЕ СТРОКИ ТЕКСТА, которые владелец вводит так, как их должны видеть
-- гости («Ежедневно 07:30–23:00»). Текст не разбирается и не интерпретируется, на сайте показывается как есть; пустая строка —
-- «не указано». Лимит 80 символов держит код (клиент и сервер), а не схема: значения, перенесённые из прежних структурных расписаний, могут
-- быть длиннее — они сохраняются полностью, не обрезаются, и лимит применяется, только когда владелец их меняет. Строка одна (id = 1)
-- и создаётся первым сохранением или одноразовым переносом; пустая база её не получает. revision — монотонный счётчик ОБОИХ полей (один
-- черновик, одно явное сохранение): растёт при каждой изменившей записи, в том числе при очистке, и не откатывается — устаревшая вкладка
-- получает `stale`, а очищенное поле перенос заново не восстанавливает. Однострочность держит ограничение: переводов строки нет.
CREATE TABLE IF NOT EXISTS restaurant_hours (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  restaurant TEXT NOT NULL DEFAULT '',
  breakfast  TEXT NOT NULL DEFAULT '',
  revision   INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  CHECK (instr(restaurant, char(10)) = 0 AND instr(restaurant, char(13)) = 0 AND instr(breakfast, char(10)) = 0 AND instr(breakfast, char(13)) = 0)
);
