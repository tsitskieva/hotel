import type { CountryCode } from "libphonenumber-js";
import type { RoomCardSpec } from "@/lib/roomCardSpecs";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";

export type RoomAmenityIcon = "comfort" | "bathroom" | "tech" | "service";

export interface RoomAmenityCategory {
  icon: RoomAmenityIcon;
  title: string;
  items: string[];
}

/**
 * «Главное в номере». На сайте — из базы (задача 20, этап 8: колонки feature_* категории, фото —
 * feature_media_id); в конфиге — только исходные данные, которые один раз переносит
 * lib/db/roomFeatureHandoff.ts.
 */
export interface RoomFeature {
  /** Пустая строка — строки надзаголовка нет */
  eyebrow: string;
  heading: string;
  text: string;
  /** Обычно одно из фото room.gallery. Нет — блок выводится без фото, только текстом */
  image?: string;
}

export interface Room {
  /**
   * Стабильный ключ категории, он же bookings.room_id — не менять после запуска на реальном сайте.
   * Адрес страницы — отдельный slug (ResolvedRoom.slug); у категорий из конфига он равен id
   */
  id: string;
  name: string;
  /** Короткое описание для карточки на главной */
  description: string;
  /** Полное описание для страницы номера — основной абзац блока "истории" номера */
  longDescription: string;
  /** Короткий второй абзац после longDescription на странице номера */
  additionalNote: string;
  /** Короткий подзаголовок intro-блока страницы номера — не то же самое, что description */
  tagline: string;
  /** H2 блока "истории" номера на странице номера, напр. "Просыпаться вместе с городом" */
  storyHeading: string;
  capacity: number;
  /** Площадь, м² */
  area: number;
  /** Тип кровати или количество комнат — вторая строка мета-информации в карточке */
  layoutDetail: string;
  /** Подпись к layoutDetail в строке характеристик страницы номера: "Кровать" | "Планировка" */
  layoutLabel: string;
  /** Одно главное преимущество для карточки на главной */
  highlight: string;
  /** 4-я характеристика в intro-строке страницы номера — отдельная от layoutDetail фича */
  signature: { value: string; label: string };
  /**
   * Смысловой ярлык над названием в каталоге /rooms: «Для короткой поездки», а не «PREMIUM».
   * Называет сценарий поездки, под который подходит номер.
   */
  contextLabel: string;
  /**
   * 3–4 отличия категории от соседних — НЕ полный список удобств (он живёт в amenityCategories).
   * Данные владельца (редактор категории), но сайт их сейчас не показывает: на карточке —
   * удобства, а фильтр «Особенности» каталога заменён фильтром «Удобства» (lib/roomsCatalog.ts).
   */
  keyFeatures: string[];
  /**
   * Крупный тип размещения («Номера» / «Люксы» / «Апартаменты») — значения фильтра «Категория» в
   * каталоге /rooms. Раздел появляется, только если выбор группы способен изменить выдачу
   * (lib/roomsCatalog.ts). Без группы категория видна в общем каталоге, но не проходит фильтр
   * по конкретной группе.
   */
  group?: string;
  /** Порядок в сортировке «Рекомендуемые». Без него — общий порядок категорий (sort_order в базе) */
  sortPriority?: number;
  /**
   * Удобства по группам для страницы номера: группы в фиксированном порядке
   * (lib/roomAmenityGroups.ts), только непустые; иконка — иконка группы. Пусто — блока нет
   */
  amenityCategories: RoomAmenityCategory[];
  /**
   * Эмоциональный feature-блок страницы номера. Необязательный: на сайте он есть, только если
   * владелец включил показ и заполнил заголовок и текст (редактор категории, этап 8 задачи 20)
   */
  feature?: RoomFeature;
  /** Цена за ночь, целые рубли */
  pricePerNight: number;
  /**
   * Количество физических номеров этого типа в отеле. Используется дашбордом
   * ("свободно номеров сейчас") и шахматкой (число дорожек) — и является реальным лимитом
   * ёмкости при проверке доступности на бронирование, а не только отображаемым числом.
   */
  unitsCount: number;
  /** Фото для карточки на главной */
  photo: string;
  /** Доп. фото для галереи на странице номера */
  gallery: string[];
}

/**
 * Старые поля категории, которые сайт больше не читает (задача 11, карточка номера): площадь,
 * кровать / планировка с подписью и «особенность» шапки. Их заменили характеристики первого уровня
 * (`cardSpecs`). В конфиге они остаются исходными данными, в базе — колонками (не удаляются ради
 * отката), но публичный интерфейс и админка от них не зависят.
 */
export type LegacyRoomField = "area" | "layoutDetail" | "layoutLabel" | "signature";

/**
 * Номер, каким его видят сайт и админка: категория из базы (room_categories), удобства — из
 * каталога в базе (этап 7), «Главное в номере» — из базы (этап 8), фото категории — тоже из базы
 * (room_category_media, C7; lib/rooms.ts). У категории без фото — заглушка.
 */
export interface ResolvedRoom extends Omit<Room, LegacyRoomField> {
  /** Адрес страницы номера: /rooms/<slug>. Внутри сайта и в бронях категорию называет id */
  slug: string;
  /** Снят с продажи в админке — на сайте не показывается и забронировать нельзя */
  isActive: boolean;
  /** false — своих фото нет: `photo` — заглушка, `gallery` и `photos` пусты */
  hasPhotos: boolean;
  /**
   * Фото категории по порядку владельца, с подписями связи; первое — главное. Тот же список, что
   * `photo` + `gallery` (они остались для потребителей, которым нужны только адреса). Пусто — своих
   * фото нет
   */
  photos: RoomPhoto[];
  /**
   * Характеристики первого уровня на карточке: 0–4, в выбранном владельцем порядке, значения
   * готовы к показу (lib/roomCardSpecs.ts). Пусто — блока на карточке нет
   */
  cardSpecs: RoomCardSpec[];
  /**
   * Выбранные удобства плоским списком в порядке категории — карточка и полный список «Удобства
   * номера». Тот же выбор, что `amenityCategories` страницы номера
   */
  amenities: string[];
}

/** Фото категории номера: адрес и подпись связи (room_category_media.alt); null — подпись не задана */
export interface RoomPhoto {
  src: string;
  alt: string | null;
}

export type ServiceUnit = "once" | "per_night" | "per_person" | "per_person_per_night";

/** Услуга выбирается для каждого номера или один раз на всю заявку (правило — lib/serviceFields.ts) */
export type BookingScope = "room" | "request";

export interface Service {
  id: string;
  name: string;
  description: string;
  price: number;
  unit: ServiceUnit;
  photo: string;
}

/** Услуга из БД: в отличие от Service в конфиге, её можно снять с предложения */
export interface ServiceRecord extends Service {
  isActive: boolean;
  /** Действующий признак: у услуг «с человека» всегда "room", что бы ни лежало в базе */
  bookingScope: BookingScope;
  /** Категория (services.category_key); null — не выбрана, форма заявки показывает её в группе по умолчанию */
  category: ServiceCategoryKey | null;
}

export interface CareItem {
  title: string;
  description: string;
}

export interface AboutFact {
  /** Крупная часть: «24», «5 минут», «с 2019» */
  value: string;
  /** Мелкая подпись под цифрой */
  label: string;
}

export interface AboutSection {
  /** Надзаголовок над заголовком секции */
  eyebrow: string;
  heading: string;
  /** Количество абзацев не фиксировано: у другого отеля их может быть один или три */
  paragraphs: string[];
  button: { label: string; href: string };
  /**
   * Короткая строка фактов под кнопкой: 2–4 пункта. Цифра и подпись — отдельные поля,
   * потому что формат у разных отелей разный: «24», «5 минут», «с 2019 года».
   * Поля нет или список пуст — блока нет совсем.
   */
  facts?: AboutFact[];
  /**
   * Мозаика секции. Порядок задаёт раскладку: первый кадр — главный, он же крупнейший.
   * Меньше 3 кадров — вместо мозаики один крупный кадр, 0 — секции нет совсем.
   */
  photos: ImageAsset[];
  /** Декоративная подпись под мозаикой; нет значения — не выводится */
  caption?: string;
}

/**
 * Карточка «Больше, чем проживание». Ссылка задаётся ключом раздела: адрес берётся из `siteConfig.sections`
 * (системное определение раздела, редактируемых URL нет), а показывается ссылка, только пока раздел
 * доступен (`getAvailableSections()`: включён студией и выполнено условие по данным). Есть ли страница
 * раздела в коде, не проверяется — до её появления переход даёт 404. Нет `link` — карточка без кнопки.
 */
export interface AboutPageOwnExtra {
  title: string;
  teaser: string;
  /** Нет — карточка без фото */
  image?: ImageAsset;
  link?: { sectionKey: SiteSectionKey; label: string };
}

/**
 * Карточка «Больше, чем проживание»: своя (слова задаёт конфиг страницы) или карточка раздела «Ресторан». Карточка ресторана
 * не хранит ни слов, ни фото, ни адреса — она читает их у ресторана (`getRestaurantSummary`, lib/restaurant.ts): единый
 * источник для страницы ресторана и этой карточки. Раздел «Ресторан» выключен студией — карточка исчезает целиком.
 */
export type AboutPageExtra = AboutPageOwnExtra | { source: "restaurant" };

/**
 * Какие факты показывать в полосе фактов /about (до четырёх). Где факт уже живёт в общем источнике, здесь только
 * ссылка на него, поэтому значения разойтись не могут; источник не нашёлся — факт пропускается.
 * - `about` — факт из `about.facts` главной по подписи (`label`): значение и подпись берутся оттуда, значок задаётся здесь;
 * - `distance` — ориентир из `location.distances` по названию (`label`). Время всегда берётся из ориентира: по умолчанию
 *   оно и есть значение, а подпись — название и способ. `value` заменяет заголовок факта словом («В центре»), `caption`
 *   — подпись, где `{time}` подставляется временем ориентира словами («7 минут»). Копии расстояния в конфиге страницы нет.
 *   Название ориентира не подменяется: «Главная площадь» остаётся площадью, а не «центром». Значок задаётся здесь;
 * - `fixed` — значение, у которого общего источника нет (утверждено владельцем для демо), живёт только здесь.
 */
export type AboutPageFactRef =
  | { from: "about"; label: string; icon: "calendar" | "bed"; caption?: string }
  | { from: "distance"; label: string; icon: "pin"; value?: string; caption?: string }
  | { from: "fixed"; value: string; caption: string; icon: "bell" };

/**
 * Страница /about — фиксированная студийная страница без админки. Порядок секций задан кодом,
 * здесь только содержимое. Адрес, точка карты, рейтинг и ориентиры сюда НЕ копируются: они
 * читаются из контактов отеля (hotel_contacts), `reviewsShowcase` и `location.distances`.
 * Любая секция, которой нечего показать, не выводится вместе со своим заголовком и отступами
 * (lib/aboutPage.ts).
 */
export interface AboutPageSection {
  meta: { title: string; description: string };
  hero: {
    /** Системный label над H1 («ОБ ОТЕЛЕ») */
    eyebrow: string;
    heading: string;
    intro: string;
    image: ImageAsset;
  };
  /** «О Панораме»: текст и фото. Ссылка ведёт якорем на секцию расположения этой же страницы */
  intro: {
    heading: string;
    paragraphs: string[];
    /** Подпись контурной кнопки-якоря к расположению; секции расположения нет — кнопки нет */
    locationLinkLabel: string;
    image: ImageAsset;
  };
  /** Полоса фактов: до четырёх; пустой результат — полосы нет */
  facts: AboutPageFactRef[];
  /** Короткий блок про номера: фото и ссылка на каталог */
  rooms: {
    heading: string;
    text: string;
    link: { label: string; href: string };
    image: ImageAsset;
  };
  /**
   * Полный набор галереи для просмотра. На странице видны первые пять кадров (первый — главный),
   * «Смотреть все фото» и любая плитка открывают просмотр всего набора. Меньше четырёх кадров —
   * секции нет, больше тридцати — лишние не показываются.
   */
  gallery: { heading: string; allLabel: string; images: ImageAsset[] };
  extras: { heading: string; items: AboutPageExtra[] };
  /**
   * `contactsLinkLabel` — спокойная ссылка на страницу «Контакты» под кнопкой маршрута; нет подписи или страницы
   * контактов (раздел выключен) — ссылки нет
   */
  /** `ctaLabel` — кнопка на секцию отзывов главной; секции отзывов на главной нет — кнопки нет */
  socialProof: { heading: string; ctaLabel: string };
}

export interface CareSection {
  eyebrow: string;
  heading: string;
  intro: string;
  image: string;
  items: CareItem[];
  linkLabel: string;
  linkHref: string;
}

export interface Review {
  text: string;
  name: string;
  /** Город или контекст поездки: «Москва», «деловая поездка, 3 ночи». Необязательно. */
  context?: string;
  /**
   * Оценка по пятизвёздочной шкале, целое 1–5. Нет поля или значение вне шкалы — звёзды не рисуются:
   * шкалы площадок не смешиваются, оценку «9 из 10» сюда не переводят.
   */
  rating?: number;
  /** Площадка, где оставлен отзыв: «Яндекс Карты». Выводится под именем автора. */
  source: string;
  /** Дата отзыва: «3 октября 2026» или «октябрь 2026». Относительная давность («3 месяца назад») запрещена: в статичных данных она со временем становится ложью. */
  date: string;
  /**
   * Адрес аватара автора (маленький круг). Нет поля или файл не загрузился — круг с инициалом.
   * Фото отеля вместо аватара не подставляется.
   */
  avatar?: string;
  /**
   * Прямая ссылка на этот отзыв на площадке. Сейчас блок её не выводит: полный источник —
   * внешняя ссылка `allReviews`. Поле оставлено для будущего использования.
   */
  url?: string;
}

/**
 * Агрегированная оценка площадки. Либо объект целиком, либо его нет и блок рейтинга
 * не выводится. Площадка и дата обязательны: «4,8 на Яндекс Картах, по данным на
 * октябрь 2026» — проверяемое утверждение, «4,8» в одиночку — нет. Это отдельное значение
 * площадки, а не среднее по показанным отзывам: оно не вычисляется из `reviews`.
 */
export interface AggregateRating {
  /** «4,8» */
  value: string;
  /** С предлогом, как в остальном конфиге: «на Яндекс Картах» */
  source: string;
  /** «по данным на октябрь 2026» — единая дата актуальности: её читают и главная, и /about */
  asOf: string;
  /** «126 отзывов». Необязательно. */
  count?: string;
}

/** Ключ значка темы отзывов — закрытый набор системных значков (`components/landing/ReviewIcons.tsx`) */
export type ReviewHighlightIcon = "quiet" | "location" | "staff" | "view" | "clean" | "checkin";

export interface ReviewHighlight {
  label: string;
  /** Нет значка — тема выводится без него */
  icon?: ReviewHighlightIcon;
}

export interface ReviewsShowcase {
  /** Надзаголовок секции */
  eyebrow: string;
  /** H2 секции отзывов */
  heading: string;
  /** Вводный текст: называет площадку и отсылает к карточке отеля на ней */
  intro: string;
  aggregateRating?: AggregateRating;
  highlightsLabel: string;
  /** Пустой массив — блок тем не выводится вместе с подписью. Выводятся первые четыре. */
  highlights: ReviewHighlight[];
  /**
   * Дополнительные темы только для главной: выводятся после `highlights` (повторы по названию отбрасываются), всего не больше
   * `REVIEW_HOME_HIGHLIGHTS_MAX`. /about читает один `highlights` и этих тем не показывает. Необязательно.
   */
  homeExtraHighlights?: ReviewHighlight[];
  /** От свежих к старым. Выводятся первые шесть; меньше шести — фактическое число, без добивки. */
  reviews: Review[];
  /**
   * Ссылка «Все отзывы на …» под рейтингом. `url` — страница ЭТОГО отеля на площадке со всеми отзывами; нет `url` или адрес не
   * http(s) — ссылки нет (пустой href не выводится), остальные подписи источника остаются. Маршрут, координаты, поиск, адрес
   * здания и карточка другого отеля сюда не годятся: ссылка обещает отзывы именно этого отеля.
   */
  allReviews?: { label: string; url?: string; source: string };
}

export interface GalleryItem {
  id: string;
  image: string;
  caption: string;
}

export interface DirectBookingHighlight {
  /** Порядковый номер строкой ("01"), рисуется крупным serif */
  number: string;
  title: string;
  description: string;
}

export interface BookingConsent {
  /** Текст рядом с чекбоксом. Подстрока {link} заменяется названием системного документа «Согласие» со ссылкой (lib/documentPaths.ts). */
  text: string;
}

export interface DirectBookingSection {
  eyebrow: string;
  /** Перенос на две строки делает вёрстка (text-balance), а не \n в данных */
  heading: string;
  subheading: string;
  /** Подпись кнопки в полосе проверки дат */
  submitLabel: string;
  /** Пояснение под каждой публичной формой выбора дат (`BookingFormNote`, выводит `DateCheckPanel`): единый текст на всех страницах */
  formNote: string;
  /**
   * Строка под кнопкой бронирования. Обещание «без скрытых комиссий» верно только
   * пока отель не берёт сборов сверх тарифа — поэтому текст в конфиге, а не в коде:
   * при реskin под клиента с сервисным сбором его меняют, а не удаляют из вёрстки.
   */
  assuranceNote: string;
  /** Согласие на обработку персональных данных на шаге контактов */
  consent: BookingConsent;
  /** Подписи свёрнутого блока доп. услуг в правой колонке виджета */
  servicesAccordion: {
    /** Заголовок, пока ничего не выбрано */
    closedLabel: string;
    /** Пояснение под заголовком — называет типичные услуги этого отеля */
    hint: string;
    /** Заголовок, когда услуги выбраны; к нему добавляется « · N выбрано» */
    selectedLabel: string;
  };
  highlights: DirectBookingHighlight[];
  /**
   * Компактный вариант блока на внутренних страницах (DirectBookingCompact): тексты свои, фото, форма дат и подпись
   * кнопки (`submitLabel`) — те же, что у полного блока главной. Трёх карточек преимуществ у компактного варианта нет.
   */
  compact: { eyebrow: string; heading: string; subheading: string };
}

export interface RoomsPageTrustItem {
  /** Совпадает с ключом в roomsPageTrustIcons; неизвестный ключ отрисуется без иконки */
  icon: "direct" | "availability" | "price";
  title: string;
}

/** Тексты фильтров и сортировки в каталоге /rooms */
export interface RoomsCatalogTexts {
  /** Заголовок списка — один и тот же при любом состоянии поиска, фильтров и сортировки */
  heading: string;
  filtersButton: string;
  panelTitle: string;
  closePanel: string;
  /** Названия разделов фильтра */
  sections: { category: string; guests: string; amenities: string };
  /** Значение счётчика «Количество гостей» без ограничения */
  guestsAny: string;
  guestsLess: string;
  guestsMore: string;
  /** «Показать 4 варианта»; `variantsLabel` уже просклонён */
  apply: (parts: { variantsLabel: string }) => string;
  resetAll: string;
  /** Будущая выдача пуста: кнопка применения неактивна */
  nothingFound: string;
  nothingFoundHint: string;
  /** Подпись кнопки «×» у применённого значения; `label` — само значение */
  removeFilter: (parts: { label: string }) => string;
  /** Применённые фильтры не оставили ни одной категории (снятие группы в «Категории» сужает выдачу) */
  emptyResult: string;
  /** Пустая выдача: открыть панель фильтров с применёнными значениями */
  editFilters: string;
  sortLabel: string;
  sortOptions: { recommended: string; "price-asc": string; "price-desc": string };
  /** Переключатель вида каталога (от lg): подпись группы и названия двух видов */
  viewLabel: string;
  viewList: string;
  viewGrid: string;
}

export interface RoomsPageSection {
  catalog: RoomsCatalogTexts;
  eyebrow: string;
  heading: string;
  intro: string;
  /** Фото первого экрана; нет — плашка на тёплой заливке. Задаёт студия, в админке не редактируется */
  image?: ImageAsset;
  /**
   * Короткие обещания справа в плашке первого экрана (иконка и название). Каждый пункт должен быть верен технически:
   * «номер будет ждать вас» неверно при BOOKING_MODE=pending, где бронь ждёт подтверждения
   * администратора, поэтому таких формулировок здесь нет.
   */
  trustItems: RoomsPageTrustItem[];
  /**
   * Подборка категорий (задача 11): «эти варианты мне интересны», не выбор номеров. Кнопка на
   * карточке — один переключатель, нижняя панель — счётчик и переход на `/booking`.
   */
  shortlist: {
    /**
     * Подпись кнопки, пока категории нет в подборке. Значки «+» и «✓» рисует код; скринридер
     * слышит подпись с названием категории и состояние aria-pressed
     */
    add: string;
    /** Подпись той же кнопки, когда категория в подборке; повторное нажатие убирает */
    added: string;
    /** Подсказка при наведении на выбранную кнопку */
    removeHint: string;
    /** «3 варианта в подборке»; `variantsLabel` уже просклонён */
    count: (parts: { variantsLabel: string }) => string;
    /** Для скринридера: убрана последняя категория и панель исчезла */
    empty: string;
    /** Кнопка панели */
    proceed: string;
    /** Раскрыть список подборки в панели и свернуть его обратно */
    view: string;
    hide: string;
    /** Заголовок раскрытого списка */
    heading: string;
    /** Убрать из подборки все категории — без подтверждения */
    clear: string;
    /** Доступное имя крестика у категории в списке */
    removeItem: (parts: { roomName: string }) => string;
    /** Доступное имя «×» листа подборки на телефоне */
    closeSheet: string;
    /** Подпись области панели для скринридера */
    regionLabel: string;
  };
  /** Сервисный блок перед футером — для нестандартных запросов (группы, семьи, несколько номеров) */
}

/** Тексты общего блока связи (ContactBlock) одной страницы: каналы берутся из контактов, не из конфига */
export interface ContactBlockTexts {
  heading: string;
  description: string;
}

/** Фото шаблонной страницы: alt живёт рядом с путём, focal — точка кадрирования для object-cover */
export interface ImageAsset {
  src: string;
  alt: string;
  /** CSS object-position, напр. "50% 35%". По умолчанию — центр */
  focal?: string;
}

export type ServiceStatus = "included" | "paid" | "on_request";

export interface FeaturedService {
  id: string;
  /** Нет — бейдж не рисуется */
  status?: ServiceStatus;
  title: string;
  description: string;
  /** Нет — карточка без фото, текст на всю ширину */
  image?: ImageAsset;
  /** Время работы: «Ежедневно 7:30–11:00» */
  schedule?: string;
  /**
   * id из siteConfig.services — единственный способ показать цену. Своего поля цены у карточки
   * нет намеренно: цена берётся из той же записи, по которой считает форма бронирования и сервер,
   * поэтому разойтись они не могут. Несуществующий id валит сборку.
   */
  serviceId?: string;
  /**
   * Короткие факты строкой через «·»: «Количество мест ограничено», «По предварительной заявке».
   * Цену и «включено / за доплату» здесь не пишут: их несут только status и serviceId, иначе
   * текст разойдётся с ценой при её правке в админке.
   */
  details?: string[];
  /** Мелкая дополнительная строка под деталями */
  note?: string;
}

/** Ключ иконки системной категории услуг (lib/serviceCategories.ts) */
export type ServiceCategoryIcon = "hotel" | "trip" | "work" | "request" | "wellness" | "family" | "food";

/**
 * Группа прежнего списка «Ещё для вашего комфорта» в конфиге. С шага C5 сайт её не читает: она
 * только источник одноразового переноса в единую модель (lib/db/servicePublicHandoff.ts) на базе,
 * где он ещё не прошёл. Список на сайте — категории и обычные услуги в базе.
 */
export interface ServiceCategory {
  id: string;
  title: string;
  icon?: ServiceCategoryIcon;
  items: string[];
}

/**
 * Страница /services. Каждая секция необязательна: нет ключа или пустой список — секции нет,
 * соседние смыкаются. Вёрстка под нового клиента не трогается, меняются только эти данные.
 */
export interface ServicesPageSection {
  meta: { title: string; description: string };
  /** Подписи бейджей статуса услуги */
  statusLabels: Record<ServiceStatus, string>;
  /**
   * Окно подробностей услуги (шаг C6): кнопка закрытия и действие «Связаться с отелем». Адрес —
   * страница контактов, единое место всех каналов связи отеля
   */
  popup: {
    closeLabel: string;
    contactLabel: string;
    contactHref: string;
    /**
     * Листание фото в окне (необязательно, по умолчанию — русские тексты компонента): подписи кнопок
     * и подпись положения для чтения с экрана, в `photoPositionLabel` подставляются {current} и {total}
     */
    previousPhotoLabel?: string;
    nextPhotoLabel?: string;
    photoPositionLabel?: string;
  };
  hero?: {
    eyebrow?: string;
    heading: string;
    text?: string;
    image?: ImageAsset;
    /** Короткие факты справа в плашке (иконка из семейства категорий услуг и название, без описания) */
    badges?: { icon: ServiceCategoryIcon; title: string }[];
  };
  featured?: {
    heading: string;
    /** Мелкая подпись справа от заголовка */
    caption?: string;
    items: FeaturedService[];
  };
  catalog?: {
    eyebrow?: string;
    heading: string;
    subheading?: string;
    /** Только источник переноса (см. ServiceCategory); на сайте список — из базы */
    categories: ServiceCategory[];
  };
  /**
   * Прежний фиксированный тизер SPA. С C8 сайт его не показывает: промо строится из расширенных
   * услуг в базе. Только источник одноразового переноса (lib/db/serviceExpandedHandoff.ts)
   */
  teaser?: {
    eyebrow?: string;
    heading: string;
    text?: string;
    /** Без href и без stub ссылка не выводится вовсе — вести некуда */
    link?: { label: string; href?: string; stub?: string };
    image?: ImageAsset;
  };
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface FaqSection {
  eyebrow: string;
  /** Перенос на две строки делает вёрстка, а не \n в данных */
  heading: string;
  description: string;
  /** Подпись ссылки на связь с отелем; сам канал — телефон отеля (HotelContacts.phone) */
  contactLabel: string;
  items: FaqItem[];
}

export interface FooterLink {
  label: string;
  /** Пустая строка означает «раздел не реализован» — см. resolveLinkHref в lib/links.ts */
  href: string;
  /** Куда вести на демо, пока href пуст: slug раздела из demoStubs.pages */
  stub?: string;
}

/**
 * Пункт навигации шапки. Ровно одно из двух: `path` — отдельная страница (у неё бывает активное
 * состояние, в том числе на вложенных адресах), `id` — секция главной (якорь, с других страниц
 * ведёт на главную к секции).
 */
/** Разделы сайта — постоянные ключи; адрес и подпись — в siteConfig.sections */
export type SiteSectionKey = "rooms" | "services" | "restaurant" | "thingsToDo" | "about" | "reviews" | "guests" | "contacts";

/**
 * Раздел сайта в конфигурации отеля (siteConfig.sections). Что раздел предусмотрен на этом сайте —
 * решение студии при настройке, не владельца и не наличие страницы в коде: включённый раздел
 * попадает в навигацию, даже если его страница ещё не сделана. Какие разделы видит гость —
 * getAvailableSections() (lib/siteSections.ts): там к включённости добавляются условия по данным.
 */
export interface SiteSectionConfig {
  key: SiteSectionKey;
  /** Адрес страницы раздела */
  path: string;
  /** Название раздела в навигации */
  label: string;
  /** Раздел предусмотрен на этом сайте */
  enabled: boolean;
}

export interface HeaderSection {
  /**
   * Название группы «Отель ⌄» в шапке и мобильном меню. Сама группа — не страница: в ней разделы
   * «Об отеле», «Отзывы», «Гостям» (состав — lib/siteNavigation.ts, HOTEL_GROUP)
   */
  hotelGroupLabel: string;
  /** Заголовок блока контактов в мобильном меню (Telegram, WhatsApp, телефон) */
  menuContactsHeading: string;
}

/** Ссылка на соцсеть в исходных значениях контактов (HotelContactsSeed.footerSocials) */
export interface FooterSocialLink {
  /** Telegram, WhatsApp или VK — другие сети перенос в базу не принимает */
  label: string;
  href: string;
}

export interface FooterSection {
  /** Заголовки двух групп навигации подвала — по порядку колонок `FOOTER_COLUMNS` (lib/siteNavigation.ts) */
  navGroupHeadings: readonly [string, string];
  /** Подписи блоков подвала: соцсети под логотипом, блок связи (звонок и личные мессенджеры) */
  socialsHeading: string;
  helpHeading: string;
  callLabel: string;
  messagesHeading: string;
  /** Подпись ссылки нижней строки на документы и реквизиты страницы «Гостям» */
  documentsLabel: string;
  /** Строка студии в самом низу подвала — см. FooterStudio */
  studio: FooterStudio;
}

/**
 * Строка «Сделано с ❤️ в NorthScript →» внизу подвала. Адрес студии — данные проекта (студия),
 * владелец отеля его не меняет.
 */
export interface FooterStudio {
  /** false — строки нет вовсе */
  enabled: boolean;
  /** Название студии — конец фразы ссылки */
  name: string;
  href: string;
  /** Видимое начало фразы, со знаком: «Сделано с ❤️ в» */
  lead: string;
  /** То же начало для скринридера, без эмодзи: «Сделано с любовью в» */
  leadSpoken: string;
}

export type LocationDistanceIcon = "walk" | "briefcase" | "train" | "plane";

export interface LocationDistance {
  label: string;
  time: string;
  mode: string;
  icon: LocationDistanceIcon;
}

/**
 * Адрес здания отеля — **один на весь сайт**. Секция «Расположение» и колонка контактов в
 * подвале показывают короткий вид (street + district), документы — полный почтовый
 * (formatPostalAddress в lib/legal.ts). Держать почтовый адрес отдельным полем нельзя: при
 * адаптации под клиента поправят одно, забудут другое, и на сайте окажутся два разных адреса.
 */
export interface PostalAddress {
  /** Индекс */
  postalCode: string;
  /** Населённый пункт в том виде, в каком он идёт в адресе: «г. Ставрополь» */
  city: string;
  /** Улица и дом — короткий вид, которым отель называет себя на главной */
  street: string;
  /** Район — подпись под улицей; в почтовый адрес не входит */
  district: string;
}

/**
 * Контакты и расположение отеля — то, что видит сайт. Источник один: строка таблицы
 * hotel_contacts, читает её getHotelContacts() (lib/hotelContacts.ts). Клиентские компоненты
 * получают этот же объект через HotelContactsProvider. Только публичные данные: всё, что здесь
 * есть, уходит в браузер. Страницы отеля в соцсетях — не здесь, а отдельным упорядоченным списком
 * (hotel_social_links, lib/hotelSocialLinks.ts): Telegram и WhatsApp выше — мессенджеры для связи.
 */
export interface HotelContacts {
  /** Основной телефон в виде lib/phone.ts: «+7 900 000 00 00» */
  phone: string;
  email: string;
  /** Имя в Telegram без «@»; null — канала нет */
  telegram: string | null;
  /** Номер WhatsApp в E.164: «+79000000000»; null — канала нет */
  whatsapp: string | null;
  /** Адрес здания отеля (не юридический адрес — тот в legal.legalAddress). Пустая часть — "" */
  address: PostalAddress;
  /** Точка отеля, градусы WGS 84; null — точки нет, карты и ссылки на точку тоже */
  coordinates: { lat: number; lng: number } | null;
  /** Необязательная ссылка на карточку объекта в Яндекс Картах; без неё ссылка строится из точки */
  yandexPlaceUrl: string | null;
}

/**
 * Исходные контакты и расположение из конфига — в той форме, в какой они лежали в siteConfig до
 * переноса в базу. Читает их только одноразовый перенос (lib/db/hotelContactsHandoff.ts); сайт —
 * никогда, у него HotelContacts из базы.
 */
export interface HotelContactsSeed {
  contact: {
    phone: string;
    /** «@имя» или ссылка t.me; должна совпадать с Telegram в footerSocials, если он там есть */
    telegram: string;
    email: string;
    /** Номер WhatsApp; должен совпадать с WhatsApp в footerSocials, если он там есть */
    whatsapp?: string;
  };
  /** Бывшие footer.socials: Telegram, WhatsApp, VK */
  footerSocials: FooterSocialLink[];
  location: {
    address: PostalAddress;
    coordinates: { lat: number; lng: number };
    /** Ссылка на карточку здания в Яндекс Картах → HotelContacts.yandexPlaceUrl */
    mapUrl: string;
  };
}

/**
 * Сведения об исполнителе для блока «Реквизиты» и строки в подвале.
 *
 * Форма разбирает набор полей: у ИП нет КПП, а вместо ОГРН — ОГРНИП. Поэтому это размеченный
 * union, а не общий объект с необязательными полями: ОГРНИП у ООО не получится указать даже
 * по ошибке, и странице не нужно гадать, что показывать.
 *
 * Фактического адреса, телефона и почты здесь нет намеренно — это контакты отеля (HotelContacts,
 * таблица hotel_contacts), страница берёт их оттуда.
 */
interface LegalDetailsBase {
  /** Форма сокращённо — для строки в подвале: «ООО», «ИП» */
  formShort: string;
  /** Форма полностью — для страницы: «Общество с ограниченной ответственностью» */
  formLabel: string;
  /** Наименование без формы: «Панорама» или ФИО предпринимателя */
  name: string;
  inn: string;
  /** Юридический адрес, если он отличается от адреса отеля. Нет поля — адрес один */
  legalAddress?: string;
  /** Запись в реестре средств размещения; href пуст — показывается только номер */
  registry?: { number: string; href?: string };
  /** Категория объекта («три звезды»); присвоена не всем — тогда поля нет */
  category?: string;
  /**
   * Банковские реквизиты — необязательные, строками (ведущие нули сохраняются, числом не хранить). Нет поля — нет
   * строки на сайте. В подвал не выводятся.
   */
  account?: string;
  bankName?: string;
  bik?: string;
  corrAccount?: string;
}

export type LegalDetails =
  | (LegalDetailsBase & { form: "company"; ogrn: string; kpp: string })
  | (LegalDetailsBase & { form: "entrepreneur"; ogrnip: string });

/** Раздел, который существует в структуре сайта, но на демо ещё без материалов клиента. */
export interface DemoStubPage {
  /** Адрес раздела: /info/<slug> */
  slug: string;
  /** Надзаголовок — категория раздела, чтобы гость понимал, куда попал */
  kind: string;
  /** Заголовок: совпадает с текстом ссылки, по которой пришли */
  title: string;
}

export interface DemoStubsSection {
  /**
   * false — раздела /info на сайте нет: страницы отдают 404, а ссылки без собственного
   * href не выводятся вовсе. Положение для реального клиента.
   */
  enabled: boolean;
  pages: DemoStubPage[];
}

export interface SiteConfig {
  business: {
    name: string;
    shortName: string;
    /** Домен для документов, только когда PUBLIC_SITE_URL пуст */
    domain: string;
    type: string;
    tagline: string;
    location: string;
    /**
     * Часовой пояс отеля — имя из базы IANA, например "Europe/Moscow".
     * По нему считается всё, что зависит от «сейчас»: прошедшие даты, дашборд, шахматка,
     * показ меток времени. Пояс сервера ни на что не влияет (lib/dates.ts).
     */
    timezone: string;
    /**
     * Телефон гостя. `country` — страна по умолчанию: номер, записанный без кода страны,
     * считается номером этой страны и по её правилам проверяется на возможную длину
     * (lib/phone.ts). Номер с кодом страны распознаётся по коду, поэтому иностранный
     * гость заявку оставить может. `example` показывается подсказкой в поле и в тексте
     * ошибки — при смене страны меняется вместе с ней.
     */
    guestPhone: { country: CountryCode; example: string };
  };
  theme: {
    accentColor: string;
    accentColorSoft: string;
    logo?: string;
  };
  hero: {
    image: string;
    locationBadge: string;
    headline: string;
    subheadline: string;
    trustItems: string[];
  };
  about: AboutSection;
  /** Страница /about */
  aboutPage: AboutPageSection;
  /** Страница /contacts */
  contactsPage: ContactsPageSection;
  rooms: Room[];
  services: Service[];
  /** Общая для всех номеров политика заезда/выезда — раздел "Условия проживания" на странице номера */
  stayPolicy: {
    checkIn: string;
    checkOut: string;
    extraBed: string;
  };
  care: CareSection;
  reviewsShowcase: ReviewsShowcase;
  gallery: GalleryItem[];
  location: {
    eyebrow: string;
    heading: string;
    body: string;
    distances: LocationDistance[];
    routeButtonLabel: string;
    /**
     * Начальный масштаб карты блока — вид блока, его настраивает студия. Адрес, точка и ссылка на
     * Яндекс Карты — данные отеля, они в базе (HotelContacts, getHotelContacts)
     */
    mapZoom: number;
    nearbyEyebrow: string;
    nearbyHeading: string;
    nearbyBody: string;
    nearbyLinkLabel: string;
  };
  directBooking: DirectBookingSection;
  /**
   * Тексты общего блока связи по страницам (components/layout/ContactBlock.tsx): один дизайн и поведение везде, меняются только
   * тексты и источник каналов. На главной, /things-to-do, /rooms, странице номера, /contacts и /booking блока нет.
   */
  contactBlocks: {
    about: ContactBlockTexts;
    services: ContactBlockTexts;
    rooms: ContactBlockTexts;
    restaurant: ContactBlockTexts;
    expandedService: ContactBlockTexts;
    guests: ContactBlockTexts;
  };
  /** Тексты страницы каталога /rooms */
  roomsPage: RoomsPageSection;
  /** Страницы 404 */
  notFound: NotFoundTexts;
  /** Страница услуг /services; нет ключа — страница показывает только крошки и футер */
  servicesPage?: ServicesPageSection;
  faq: FaqSection;
  /**
   * Разделы сайта: состав, порядок, адреса и подписи. Задаёт студия; навигация (шапка, меню,
   * подвал) берёт доступные разделы из getAvailableSections(), а не отсюда напрямую
   */
  sections: SiteSectionConfig[];
  header: HeaderSection;
  footer: FooterSection;
  /**
   * Сведения об исполнителе. Нет раздела — нет строки реквизитов в подвале и нет
   * блока «Реквизиты»: у демо без юрлица им нечего показывать.
   */
  legal?: LegalDetails;
  /** Разделы-заглушки демо и общий выключатель к ним */
  demoStubs: DemoStubsSection;
  booking: {
    /**
     * Приём и разбор заявок. Раздел 9.1 файла состояния: заявка держит номер не бессрочно,
     * а до конца окна обработки — момент считается при её создании и хранится.
     */
    requests: {
      /**
       * Часы, когда администратор разбирает заявки, — НЕ часы работы отеля. Стойка может
       * работать круглосуточно, заявки с сайта при этом разбираются днём. «ЧЧ:ММ» по времени
       * отеля; «24:00» как конец окна означает конец суток, то есть круглосуточный разбор.
       */
      processingWindow: { start: string; end: string };
      /**
       * За сколько отель обещает ответить на заявку. Он же — порог из пункта 1 правила:
       * если до конца окна остаётся меньше этого срока, заявка переносится на следующее окно.
       * Это одно и то же число по смыслу, поэтому и поле одно.
       */
      responseHours: number;
    };
    /**
     * Сколько номеров гость может взять одной заявкой с сайта (задача 11). Больше — связь с
     * отелем по телефону. У администратора этого предела нет: его предел — свободные номера.
     */
    maxRoomsPerRequest: number;
    /** Гости на странице /booking */
    guests: {
      /** Состав, пока гость его не указал */
      defaultParty: { adults: number; children: number };
      /** Подпись к детям («до 14 лет»); null — отель не принимает детей, строки детей нет */
      childrenAgeNote: string | null;
    };
    /**
     * Тексты общего календаря выбора дат (задача 11, этап 3): гостевые формы и форма заявки в
     * админке. Даты и ночи приходят уже просклонёнными (components/booking/formatting.ts).
     */
    calendar: {
      /** Заезда ещё нет */
      stageCheckIn: string;
      /** Заезд выбран, нужен выезд; `checkInLabel` — «12 ноября» */
      stageCheckOut: (parts: { checkInLabel: string }) => string;
      /** Заезд зафиксирован (гость уже заехал), нужен только выезд */
      stageCheckOutFixed: (parts: { checkInLabel: string }) => string;
      /** Оба края выбраны; `datesLabel` — «12–15 ноября 2026», `nightsLabel` — «3 ночи» */
      stageDone: (parts: { datesLabel: string; nightsLabel: string }) => string;
      /** Подписи двух этапов полосы прогресса */
      stepNames: { checkIn: string; checkOut: string };
      /** Выезд ограничен длиной проживания: `dateLabel` — «12 ноября 2027» */
      limitMaxNights: (parts: { dateLabel: string; nightsLabel: string }) => string;
      /** Выезд ограничен горизонтом бронирования */
      limitHorizon: (parts: { dateLabel: string }) => string;
      previousMonth: string;
      nextMonth: string;
      /** Подпись дня для скринридера: «Сегодня, …» и «…, выбрано» */
      todayPrefix: string;
      selectedSuffix: string;
    };
    /**
     * Тексты страницы заявки `/booking` (задача 11, этап 4а): выбор номеров и распределение гостей.
     * Числа и слова приходят уже просклонёнными; метка `{phone}` в тексте — ссылка на телефон
     * отеля (HotelContactText), нет телефона — фраза обрывается до метки.
     */
    flow: {
      eyebrow: string;
      steps: { placement: string; extras: string; review: string };
      stepOf: (parts: { current: number; total: number }) => string;
      /** Шаг 1 «Номера и гости» */
      placement: {
        heading: string;
        intro: (parts: { max: number }) => string;
        roomsHeading: (parts: { datesLabel: string }) => string;
        /** Заголовок, когда на эти даты заняты все категории */
        roomsHeadingNone: (parts: { datesLabel: string }) => string;
        roomsIntro: (parts: { nightsLabel: string }) => string;
        roomsHeadingNoDates: string;
        roomsIntroNoDates: string;
        view: { label: string; list: string; grid: string };
        details: string;
        continue: string;
        /** Номера снятой с продажи категории убраны из черновика */
        roomsWithdrawn: string;
        removedWithServices: string;
        priceNight: (parts: { priceLabel: string }) => string;
        priceStay: (parts: { priceLabel: string; nightsLabel: string }) => string;
        /** Почему пока нельзя продолжить: строка под главной кнопкой шага */
        blocked: {
          noDates: string;
          noGuests: string;
          noRooms: string;
          checking: string;
          checkFailed: string;
          datesRejected: string;
          overFree: string;
          tooManyRooms: string;
          capacityShort: (parts: { capacity: number; guestsLabel: string }) => string;
          /** Мест не хватает, а добавить номер нельзя */
          capacityStuck: (parts: { capacity: number; guestsLabel: string }) => string;
          unplaced: (parts: { partsLabel: string }) => string;
        };
      };
      /** Строка поиска и общая панель «Даты и гости» */
      search: {
        dates: string;
        datesPlaceholder: string;
        datesPlaceholderNote: string;
        guests: string;
        guestsNote: string;
        /** Подпись строки гостей у отеля без детей (`guests.childrenAgeNote: null`) */
        guestsNoteAdultsOnly: string;
        guestsManyRooms: string;
        pick: string;
        change: string;
        panelTitle: string;
        close: string;
        who: string;
        adults: string;
        children: string;
        groupHint: string;
        hintCheckIn: string;
        hintCheckOut: string;
        hintDone: (parts: { checkInLabel: string; checkOutLabel: string; nightsLabel: string }) => string;
        noDatesSummary: string;
        onlyCheckInSummary: string;
        showRooms: string;
        done: string;
      };
      /** Подбор варианта над списком */
      suggestion: {
        title: (parts: { guestsLabel: string }) => string;
        text: (parts: { variantLabel: string; priceLabel: string; nightsLabel: string }) => string;
        apply: string;
      };
      /** Плашка расселения */
      banner: {
        capacityTitle: string;
        capacityMany: (parts: { capacity: number; guestsLabel: string }) => string;
        capacityOne: (parts: { capacity: number; guestsLabel: string }) => string;
        capacityStuck: (parts: { capacity: number; guestsLabel: string }) => string;
        unplacedTitle: (parts: { partsLabel: string }) => string;
        unplacedText: (parts: { totalLabel: string }) => string;
        checkTitle: string;
        childrenOnly: (parts: { index: number }) => string;
        emptyRoom: (parts: { index: number }) => string;
        overCapacity: (parts: { index: number }) => string;
        tooManyRooms: (parts: { max: number }) => string;
        readyTitle: string;
        readyLine: (parts: { index: number; guestsLabel: string }) => string;
      };
      /** Блок «Кто будет жить» под карточкой номера */
      assign: {
        titleOne: string;
        titleMany: string;
        room: (parts: { index: number }) => string;
        occupancy: (parts: { taken: number; capacity: number }) => string;
        empty: string;
        noAdult: string;
        adults: string;
        children: string;
        remove: string;
        removeLabel: (parts: { index: number }) => string;
        increase: (parts: { kindLabel: string; index: number }) => string;
        decrease: (parts: { kindLabel: string; index: number }) => string;
        allPlaced: (parts: { kindLabel: string }) => string;
        roomFull: (parts: { guestsLabel: string }) => string;
        technicalLimit: string;
      };
      /** Шаг 2 «Услуги и контакты» */
      extras: {
        heading: string;
        headingContactsOnly: string;
        intro: string;
        servicesHeading: string;
        requestIntro: string;
        perRoomHeading: string;
        perRoomIntro: string;
        roomTitle: (parts: { index: number; name: string }) => string;
        guestsInRoom: (parts: { guestsLabel: string }) => string;
        add: string;
        added: string;
        /** `roomIndex: null` — услуга не привязана к номеру: один номер в заявке или услуга всей заявки */
        addLabel: (parts: { serviceName: string; roomIndex: number | null }) => string;
        removeLabel: (parts: { serviceName: string; roomIndex: number | null }) => string;
        addToAll: (parts: { count: number }) => string;
        addToAllLabel: (parts: { serviceName: string; count: number }) => string;
        more: string;
        less: string;
        /** «2 услуги · от 500 ₽»; `priceLabel: null` — все услуги группы бесплатные */
        groupSummary: (parts: { countLabel: string; priceLabel: string | null }) => string;
        selected: (parts: { namesLabel: string }) => string;
        selectedCount: (parts: { count: number }) => string;
        /** Единица рядом с ценой: «500 ₽ с человека в сутки». `perRoom` — разовая услуга с признаком «на номер» */
        unit: { perPerson: string; perPersonPerNight: string; perNight: string; perRoom: string };
        contactsHeading: string;
        contactsIntro: string;
        contactsIntroInstant: string;
        emailHintInstant: string;
        nameLabel: string;
        namePlaceholder: string;
        phoneLabel: string;
        nameError: string;
        optional: string;
        continue: string;
        back: string;
        /** Услуги, исчезшие из предложения после восстановления черновика */
        servicesDropped: (parts: { count: number }) => string;
      };
      /** Шаг 3 «Проверка» */
      review: {
        heading: string;
        intro: string;
        stay: string;
        extras: string;
        contacts: string;
        change: string;
        changeLabel: (parts: { section: string }) => string;
        noExtras: string;
        guestsInRoom: (parts: { guestsLabel: string }) => string;
        total: string;
        terms: string;
        termsInstant: string;
        /** «Принимаю {link}» */
        termsText: string;
        consentError: string;
        /** Строка под кнопкой отправки; только в режиме заявки */
        holdNote: (parts: { roomsCount: number; responseLabel: string; windowLabel: string }) => string;
        workingHours: (parts: { start: string; end: string }) => string;
        workingAllDay: string;
        submit: string;
        sending: string;
        resend: string;
        back: string;
        /** Результат отправки не подтверждён; метка `{phone}` — ссылка на телефон отеля */
        unknownResult: string;
        gotoSubmit: string;
        roomsGone: string;
        /** Сервер не принял номера заявки: например, предел номеров снизили, пока вкладка была открыта */
        roomsRejected: string;
        servicesGone: string;
        /** Отказ устаревшей вкладке: редакция документа сменилась, пока гость заполнял заявку */
        documentsChanged: (parts: { count: number }) => string;
        newTabHint: string;
      };
      /** Вместо формы, пока не опубликованы условия бронирования или согласие */
      closed: {
        heading: string;
        intro: string;
        contactHeading: string;
        contactDescription: string;
      };
      /** Боковая сводка «Ваше бронирование» и нижняя панель на телефоне */
      aside: {
        title: string;
        edit: string;
        noDates: string;
        total: string;
        totalNote: string;
        empty: string;
        noRoom: string;
        details: string;
        close: string;
        roomLine: (parts: { index: number; name: string }) => string;
        noGuestsInRoom: string;
        free: string;
        allRooms: string;
        someRooms: (parts: { numbersLabel: string }) => string;
        assurance: { noPayment: string; held: string; direct: string };
      };
      /** «Заявка отправлена» */
      done: {
        heading: (parts: { id: number }) => string;
        headingInstant: (parts: { id: number }) => string;
        nextHeading: string;
        next: string[];
        nextInstant: string[];
        emailSent: (parts: { email: string }) => string;
        linkHeading: string;
        linkHint: string;
        copyLink: string;
        openRequest: string;
        another: string;
      };
      /** Состояние наличия над списком */
      availability: {
        checking: string;
        failed: string;
        retry: string;
        noDates: string;
      };
      card: {
        select: string;
        more: string;
        noMoreFree: string;
        maxRooms: (parts: { max: number; roomsLabel: string }) => string;
        noFree: string;
        /** Подсказка над кнопкой: номер не вмещает всю компанию, а ничего ещё не выбрано */
        fitsFew: (parts: { guestsLabel: string }) => string;
        remove: string;
        removeLabel: (parts: { roomName: string }) => string;
        selectLabel: (parts: { roomName: string }) => string;
        moreLabel: (parts: { roomName: string }) => string;
        /** Системная капсула карточки: на даты осталось 1–2 номера категории (ответ наличия) */
        fewLeft: (params: { free: number }) => string;
        /** Системная капсула карточки: на даты номеров категории нет */
        noneLeft: string;
        /** Выбрано больше, чем свободно на новые даты */
        overFree: (parts: { selected: number; free: number }) => string;
      };
      /** Причина, по которой «+» заблокирован */
      addBlocked: {
        checking: string;
        checkFailed: string;
        datesRejected: string;
        unknownCategory: string;
        noGuests: string;
        /** Номеров столько же, сколько взрослых */
        adultsLimit: string;
      };
      /** Итог по вместимости и проблемы шага 1 */
      summary: {
        groupTooBig: (parts: { guestsLabel: string; max: number }) => string;
        /** Свободных номеров на даты не хватает на весь состав */
        cannotAddMore: string;
        /** Ни в одной категории нет свободных номеров на эти даты */
        /** В продаже нет ни одной категории */
        noCategories: string;
        allBusy: string;
        changeDates: string;
        contactHotel: string;
      };
      /** Подборка из каталога `/rooms`: идёт первой отдельной группой, счётчики не трогает */
      shortlist: {
        /** Подзаголовок группы подборки */
        heading: string;
        /** Подзаголовок остальных категорий — только когда есть обе группы */
        othersHeading: string;
        /** Категории подборки сняты с продажи: `namesLabel` — «„Люкс“» или «„Люкс“, „Стандарт“» */
        withdrawn: (parts: { namesLabel: string; count: number }) => string;
      };
    };
    /**
     * Подпись рядом с ценой в каталоге про обязательные сборы («включая налоги»,
     * «городской сбор при заселении»). У отеля без сборов сверх тарифа поля нет —
     * тогда подпись не рендерится. Расчёт в lib/pricing.ts налогов не знает,
     * поэтому появление этого текста означает договорённость с конкретным отелем.
     */
    priceNote?: string;
    /**
     * Подписи действий заявки. Одно действие — одна надпись на весь сайт: кнопка входа
     * в форму стоит в шапке, карточках номеров, отзывах и каталоге, и расходиться
     * по файлам она не должна.
     */
    cta: {
      /** Вход в форму, когда даты ещё не выбраны */
      checkDates: string;
      /** Подпись кнопки шапки и мобильного меню; действие то же, что у входа в форму */
      headerBook: string;
      /** Тот же вход, когда даты уже выбраны */
      changeDates: string;
      /** Тот же вход, когда не проходит число гостей */
      changeGuests: string;
      /** Переход от выбора варианта к контактам */
      proceed: string;
      /** Свёрнутая строка дат на шагах номера и контактов: раскрывает даты и гостей вместе */
      editSearch: string;
      /** Та же строка — сворачивает обратно */
      doneEditing: string;
    };
    /** Почта гостя: поле формы и письма по заявке — раздел 9 файла состояния */
    guestEmail: GuestEmailSettings;
    messages: {
      instant: (datesLabel: string) => string;
      /**
       * Заявка принята, и администратор возьмётся за неё в течение срока ответа: весь
       * ближайший срок ответа попадает в рабочее окно.
       *
       * `holdLabel` — момент, до которого номер придержан: «21:00», а если срок приходится
       * уже на другие сутки отеля, то «00:00, 23 сентября». Голое время без даты в таком
       * случае читалось бы как «сегодня» и обмануло бы гостя.
       */
      request: (parts: {
        id: number;
        responseLabel: string;
        holdLabel: string;
        /** Сколько номеров в заявке (задача 11): при нескольких — «номера придержаны» */
        roomsCount: number;
      }) => string;
      /**
       * Администратор не работает в ближайший срок ответа: называем дату и час, когда
       * он возьмётся за заявку. Даты абсолютные, без «сегодня» и «завтра».
       */
      requestDeferred: (parts: {
        id: number;
        replyDate: string;
        windowStart: string;
        holdTime: string;
        holdDate: string;
        roomsCount: number;
      }) => string;
      /**
       * Строка про отправленное письмо на экране после отправки. Показывается только тогда,
       * когда письмо действительно ушло: обещать письмо, которого не будет, нельзя.
       */
      emailSent: (address: string) => string;
      /**
       * Блок «Что будет дальше» на шаге контактов (BookingSummaryCard) — до отправки заявки,
       * поэтому точный срок удержания номера здесь не называется (он вычисляется только в
       * момент приёма заявки), только срок ответа и время открытия приёма.
       */
      whatsNext: {
        /** Заявка попадёт в рабочее окно администратора в пределах срока ответа */
        callWithin: (responseLabel: string) => string;
        /** Администратор не работает в ближайший срок ответа — называем дату и час приёма */
        callFrom: (date: string, time: string) => string;
        roomHeld: string;
        noOnlinePayment: string;
        /** Режим instant: подтверждение сразу, без звонка администратора и без удержания */
        instantConfirm: string;
      };
      /**
       * Подпись у телефона отеля в карточке «Ваша заявка» на экране успеха. `{phone}` —
       * подстановка компонентом, тем же способом, что `{link}` в согласии на обработку
       * персональных данных (directBooking.consent.text): число должно остаться ссылкой
       * `tel:`, а не текстом внутри строки.
       */
      contactHint: string;
    };
    /** Страница заявки для гостя — раздел 9 файла состояния */
    guestPage: GuestRequestPage;
    /**
     * Текст системного меню «Поделиться» на экране успеха («Отправить себе»). Название отеля
     * не склоняется — оно приходит из данных клиента в любом падеже и без окончаний.
     */
    shareRequest: (parts: { id: number; hotelName: string }) => { title: string; text: string };
    /** Номер занят, мал для гостей или снят с продажи — причина и следующий шаг для гостя */
    unavailable: UnavailableTexts;
    /**
     * Поиск ближайших свободных дат, когда категория или весь отель заняты на выбранные даты.
     * Даты той же длины ищутся по обе стороны от запрошенного заезда, но не раньше «сегодня»
     * отеля; из найденных показываются ближайшие по сдвигу, по порядку дат.
     */
    nearestDates: {
      /** Сколько дней искать в каждую сторону от заезда */
      searchDays: number;
      /** Сколько вариантов показывать */
      maxOptions: number;
    };
  };
}

/**
 * Тексты для случаев, когда номер нельзя выбрать: занят на даты, не вмещает гостей, снят с
 * продажи, или гостей больше, чем помещается в любой номер. Правило: сайт не говорит «нельзя»
 * без причины и без следующего шага.
 *
 * Функции получают уже готовые подписи — числа со склонениями, даты словами, цену с валютой.
 * Склоняет и форматирует компонент (components/booking/formatting.ts), здесь только фраза:
 * иначе у каждого текста было бы своё склонение, и они разошлись бы.
 *
 * Метки `{phone}` и `{email}` подставляет компонент: контакт отеля должен остаться ссылкой
 * (`tel:`, `mailto:`), а не текстом внутри строки — тот же приём, что у `messages.contactHint`.
 *
 * Подписи параметров:
 *  guestsLabel   — «3 гостей», «1 гостя» (родительный падеж: «для 3 гостей», «до 3 гостей»)
 *  datesLabel    — «10–13 ноября»
 *  nightLabel    — «с 6 на 7 декабря»
 *  dateLabel     — «6 декабря»
 *  nightsLabel   — «3 ночи»
 *  priceLabel    — «26 700 ₽»
 */
export interface UnavailableTexts {
  /** Под календарём — только там, где календарь знает категорию */
  calendar: {
    /** Заезд выбран, впереди занятая ночь: до какой даты можно выехать */
    checkOutLimit: (parts: { nightLabel: string; dateLabel: string }) => string;
    /** Готовый диапазон (из ссылки или с другой формы) задевает занятую ночь */
    rangeBlocked: (parts: { nightLabel: string }) => string;
    /** Пометка под календарём рядом с образцом зачёркнутого дня — только если в месяце есть занятые */
    bookedLegend: string;
    /** Подпись занятого дня для скринридера: к дате из календаря добавляется причина */
    bookedDayLabel: (parts: { dayLabel: string }) => string;
  };
  /** Заголовки и общие сообщения над списком категорий (главная, каталог) */
  list: {
    /** Есть что выбрать */
    available: string;
    /** Заняты все категории */
    allBusyHeading: string;
    allBusyTitle: (parts: { datesLabel: string }) => string;
    allBusyText: string;
    /** Подходящие по вместимости заняты, остальные малы */
    noneForGuestsHeading: (parts: { guestsLabel: string }) => string;
    noneForGuestsText: (parts: { guestsLabel: string; datesLabel: string; smallCapacityLabel: string }) => string;
    /** Кнопка звонка у общих сообщений */
    contactAction: string;
    /**
     * Над неактивной кнопкой «Перейти к заявке», на месте стоимости: называет только то, чего
     * не хватает
     */
    missing: { dates: string; room: string; datesAndRoom: string };
  };
  /** Короткая причина у отдельной категории — строка списка на главной, карточка каталога */
  roomStatus: {
    busy: string;
    capacity: (parts: { guestsLabel: string }) => string;
    withdrawn: string;
  };
  /** Выбранный номер нельзя взять — страница номера, выдвижная панель, форма на главной */
  room: {
    busyHeading: string;
    busyText: (parts: { datesLabel: string; roomName: string }) => string;
    capacityHeading: (parts: { guestsLabel: string }) => string;
    withdrawnHeading: string;
    withdrawnText: string;
    /** Заголовок списка свободных категорий */
    freeOnDates: string;
    freeForGuests: (parts: { guestsLabel: string }) => string;
    /** Строка списка: «от 26 700 ₽ за 3 ночи» */
    optionPrice: (parts: { priceLabel: string; nightsLabel: string }) => string;
    /** Кнопка строки там, где категория меняется без перехода (панель, главная) */
    optionChoose: string;
    /** Объявление для скринридера после «Выбрать»: категория сменилась на месте */
    switched: (parts: { roomName: string }) => string;
    /** Свободных больше, чем показано */
    allFreeLink: string;
    noneFree: string;
    noneForGuests: (parts: { guestsLabel: string }) => string;
  };
  /**
   * Шаг контактов: правка дат или гостей сделала выбранный номер негодным (занят, мал для
   * гостей) — форма сама возвращает к выбору номера с причиной, не дожидаясь отказа сервера.
   */
  contacts: {
    /** Причина у конкретного номера (занят / мал) */
    returnedRoom: (parts: { roomName: string }) => string;
    /** Гостей стало больше, чем вмещает любая категория */
    returnedGroup: string;
  };
  /**
   * Гостей больше, чем помещается в любой номер. Несколько номеров одной заявкой сайт пока
   * не принимает (задача 11), поэтому действие — связаться с отелем. После задачи 11 меняются
   * только `byPhone` / `byEmail` и само действие в компоненте, остальное остаётся.
   */
  group: {
    heading: (parts: { guestsLabel: string }) => string;
    capacity: (parts: { guestsLabel: string }) => string;
    byPhone: string;
    byEmail: string;
    /** Подписи действия; `{phone}` / `{email}` — ссылка */
    callAction: string;
    writeAction: string;
    /** Нейтральная подсказка в выборе гостей — не ошибка */
    guestsHint: (parts: { guestsLabel: string }) => string;
  };
  /**
   * Ближайшие свободные даты той же длины — у занятой категории, у сообщения «всё занято» и
   * под календарём. Предварительные, как любое наличие до подтверждения администратором.
   */
  nearest: {
    /** У занятой категории */
    roomTitle: (parts: { nightsLabel: string }) => string;
    /** У сообщения «всё занято»: даты, когда свободна хотя бы одна подходящая категория */
    anyTitle: (parts: { nightsLabel: string }) => string;
    /** Под календарём, когда выбранный диапазон задевает занятую ночь */
    calendarTitle: (parts: { nightsLabel: string }) => string;
    /** Строка общего списка: «14–17 ноября · от 26 700 ₽ за 3 ночи» */
    anyOption: (parts: { datesLabel: string; priceLabel: string; nightsLabel: string }) => string;
    /** Подпись кнопки для скринридера */
    pickLabel: (parts: { datesLabel: string }) => string;
    preliminary: string;
    searching: string;
    /** В окне поиска ничего нет */
    noneInWindow: (parts: { daysLabel: string; nightsLabel: string }) => string;
    /** Продолжение после «ничего нет»: `{phone}` / `{email}` — ссылка */
    contactPhone: string;
    contactEmail: string;
    /** Объявление для скринридера после выбора дат */
    datesChanged: (parts: { datesLabel: string }) => string;
  };
  /** Сервер отклонил заявку при отправке */
  submit: {
    unavailable: (parts: { roomName: string }) => string;
    roomInactive: (parts: { roomName: string }) => string;
    tooManyGuests: (parts: { guestsLabel: string }) => string;
    pastDate: string;
    invalidDates: (parts: { nightsLabel: string }) => string;
    /** Выезд позже горизонта заявки с сайта (задача 11); `lastDateLabel` — последний допустимый день */
    beyondHorizon: (parts: { lastDateLabel: string }) => string;
    serviceInactive: string;
    /** Сервер не принял поле, которого нет в форме контактов (даты, гости, номер) */
    stayRejected: string;
    /** Ответ сервера не разобран — сбой на его стороне; `{phone}` — ссылка */
    serverDown: string;
    /** Запрос не дошёл */
    offline: string;
    /** Любой другой отказ */
    generic: string;
    /** Даты не выбраны, а гость всё же нажал «Отправить заявку» (форма этого не блокирует —
     *  кнопка живёт на отдельном шаге от полосы дат) */
    missingDates: string;
  };
}

/** Страницы «не найдено» — общая и для снятого или несуществующего номера */
export interface NotFoundTexts {
  page: { title: string; heading: string; body: string; homeAction: string; roomsAction: string };
  room: { title: string; heading: string; body: string; roomsAction: string };
  /** Страница расширенной услуги скрыта, не готова или такой нет (C8). Нет ключа — общие тексты */
  service?: { title: string; heading: string; body: string; servicesAction: string };
}

/**
 * Почта гостя — раздел 9 файла состояния. Единственный канал уведомлений: мессенджеров
 * и SMS нет, и подключаемой системы каналов тоже.
 *
 * Тексты самих писем здесь не живут: и страница заявки, и письмо берут статусные формулировки
 * из GuestRequestPage.status. Иначе гость прочитал бы про свою заявку две разные версии.
 */
export interface GuestEmailSettings {
  /**
   * Обязательно ли поле в форме заявки. Правило гостевой формы; в админке почта всегда
   * необязательна — администратор записывает то, что гость назвал по телефону.
   */
  required: boolean;
  label: string;
  /** Пояснение под полем: зачем почта нужна и что придёт */
  hint: string;
  /** Темы писем. Отличаются от заголовков на странице — тему читают в списке писем */
  subjects: {
    /** Заявка принята */
    received: (parts: { id: number; hotelName: string }) => string;
    /** Администратор подтвердил */
    confirmed: (parts: { hotelName: string }) => string;
    /** Бронь отменена или гость отказался от заявки */
    closed: (parts: { id: number; hotelName: string }) => string;
    /** Отель отклонил заявку (задача 10). В истории писем — тот же вид `closed` */
    declined: (parts: { id: number; hotelName: string }) => string;
  };
}

/**
 * Страница заявки, доступная гостю по ссылке с токеном: срок жизни ссылки и тексты статусов.
 *
 * Тексты отдельные от админки намеренно. В админке статусы написаны от лица отеля («Гость
 * не явился», «Отклонить заявку»), и показывать их гостю нельзя. Здесь же — что произошло
 * с его поездкой и что делать дальше.
 *
 * Все моменты в подстановках абсолютные, по времени отеля: «21 сентября», «21:00». Никаких
 * «сегодня» и «завтра» — страницу открывают когда угодно и с какого угодно устройства.
 */
export interface GuestRequestPage {
  /**
   * Сколько дней после выезда ссылка ещё открывается. Дальше — «ссылка устарела»:
   * страница показывает персональные данные и бессрочно висеть не должна.
   */
  linkExtraDays: number;
  /** Пояснение под ссылкой на экране после отправки — обещание, которое даёт отель */
  saveLinkHint: string;
  /**
   * Ссылка просрочена или неверна. Ответ один и тот же в обоих случаях намеренно: по нему
   * нельзя понять, существует ли такая заявка.
   */
  expired: GuestStatusText;
  /** Заголовок и текст для каждого состояния заявки */
  status: {
    /**
     * Новая заявка, номер придержан, ответ ожидается в течение срока ответа.
     *
     * `roomsCount` — сколько номеров в заявке (задача 11, этап 2): 1 — «Номер придержан»,
     * больше — «Номера придержаны». У заявки из одного номера текст не меняется.
     */
    pendingHeld: (parts: {
      holdTime: string;
      holdDate: string;
      roomsCount: number;
    }) => GuestStatusText;
    /**
     * То же, но администратор возьмётся за заявку только в следующем окне обработки —
     * та же развилка, что на экране после отправки (booking.messages.requestDeferred).
     */
    pendingDeferred: (parts: {
      replyDate: string;
      windowStart: string;
      holdTime: string;
      holdDate: string;
      roomsCount: number;
    }) => GuestStatusText;
    /**
     * Администратор продлил удержание (задача 6) и срок ещё не вышел. Обещание «свяжемся»
     * здесь не повторяется: продлевают обычно после разговора с гостем, и оно бы устарело.
     */
    pendingExtended: (parts: {
      holdTime: string;
      holdDate: string;
      hotelPhone: string;
      roomsCount: number;
    }) => GuestStatusText;
    /** Заявка всё ещё новая, но срок удержания истёк — номер могут занять другие */
    pendingExpired: (parts: { hotelPhone: string; roomsCount: number }) => GuestStatusText;
    confirmed: (parts: { checkInDate: string; checkInPolicy: string }) => GuestStatusText;
    checkedIn: (parts: { hotelPhone: string }) => GuestStatusText;
    checkedOut: (parts: { hotelName: string }) => GuestStatusText;
    noShow: (parts: { hotelPhone: string }) => GuestStatusText;
    /**
     * Заявка закрыта (`cancelled`). Текст нейтральный: так закрываются и отменённая бронь, и
     * заявка, от которой отказался сам гость, а у записей до задачи 10 отменой записан и
     * отказ отеля. Предлагать другие даты тому, кто сам передумал, хуже, чем сказать нейтрально.
     */
    closed: (parts: { hotelPhone: string }) => GuestStatusText;
    /** Отель отклонил заявку (`declined`, задача 10). Без вины и причин — путь дальше */
    declined: (parts: { hotelPhone: string }) => GuestStatusText;
  };
  /** Подпись кнопки под отказом: ведёт на форму заявки */
  declinedAction: string;
}

export interface GuestStatusText {
  /** Крупно, первой строкой страницы */
  heading: string;
  /** Что происходит дальше */
  body: string;
}

/**
 * Жизненный цикл брони. Переходы между статусами и подписи — в lib/bookingLifecycle.ts.
 * Значения хранятся в БД как есть: «pending» — это «Новая заявка», переименовывать нельзя.
 */
export type BookingStatus =
  | "pending"
  | "confirmed"
  | "checked_in"
  | "checked_out"
  | "cancelled"
  | "no_show"
  | "declined";
/** Откуда пришла бронь: форма на сайте или ручное создание администратором */
export type BookingSource = "guest" | "admin";

export interface BookingRecord {
  id: number;
  roomId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  upsellIds: string[];
  guestName: string;
  /** Телефон гостя в едином виде (lib/phone.ts): «+7 900 000 00 01» */
  contact: string;
  /**
   * Почта гостя — необязательная (раздел 9). Пусто, если гость её не оставил: тогда писем
   * по этой заявке нет вовсе, а ссылку администратор передаёт гостю сам.
   */
  contactEmail: string | null;
  totalPrice: number;
  status: BookingStatus;
  source: BookingSource;
  /** Заметка персонала. Гостю не показывается и в уведомления не уходит */
  internalNote: string;
  /** Карточка гостя; проставляется при создании брони и смене контакта */
  guestId: number | null;
  /** История: уведомление в Telegram выключено 21 сентября 2026, новые заявки его не шлют */
  notifiedTelegram: boolean;
  notifiedEmail: boolean;
  /**
   * Токен страницы заявки для гостя (раздел 9). Назначается при создании записи и не
   * меняется. Гостю уходит не он сам, а готовый адрес — lib/guestLink.ts.
   */
  guestToken: string;
  /** Время в UTC, формат SQLite "ГГГГ-ММ-ДД ЧЧ:ММ:СС" — как у DEFAULT datetime('now') */
  createdAt: string;
  /**
   * До какого момента заявка держит номер (раздел 9.1). Тот же формат, что у `createdAt`.
   * Считается при создании и не пересчитывается: заявка сохраняет расписание, действовавшее
   * при её приёме. У остальных статусов пусто — они держат номер, пока не закроются.
   * Пусто у заявки означает «не держит», а не «держит вечно».
   */
  holdUntil: string | null;
  /**
   * Продления удержания администратором (задача 6), по порядку. Пусто — срок тот, что
   * назначен при приёме. Первое продление хранит и исходный срок (`from`).
   */
  holdExtensions: HoldExtension[];
  updatedAt: string | null;
  /**
   * Когда запись стала бронью: подтверждение заявки либо создание сразу подтверждённой или
   * с заселением. Только для истории в карточке: пусто у заявок и у записей, подтверждённых
   * до задачи 10, поэтому заявку от брони по нему не отличают — для этого `closedFrom`.
   */
  confirmedAt: string | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  /**
   * Когда запись закрыли отказом, отменой или неявкой (CLOSING_STATUSES). Пусто у открытых
   * записей и у закрытых до задачи 10.
   */
  closedAt: string | null;
  /**
   * Из какого статуса запись закрыли (задача 10). `pending` у отменённой — от заявки отказался
   * сам гость, это заявка, а не бронь. Пусто у открытых и у закрытых до задачи 10.
   */
  closedFrom: BookingStatus | null;
  /**
   * Номер заявки (задача 11): id первой строки заявки — «якоря». Строка — один номер, заявка —
   * группа строк с общим requestId. Поля заявки (даты, статус, срок, гость, заметка, моменты)
   * одинаковы во всех строках и читаются из якоря; своё у строки — категория, гости, дети,
   * услуги, сумма номера. У заявки из одного номера requestId === id.
   */
  requestId: number;
  /** Сколько из `guests` дети (задача 11). null — не записано: все записи до задачи 11 */
  children: number | null;
}

/**
 * Заявка для списков (список заявок, история гостя) — строка-якорь плюс агрегаты по всем её
 * номерам (задача 11, этап 2). У заявки из одного номера все агрегаты совпадают с одиночными
 * полями `BookingRecord` — видимых различий в списке нет.
 */
export interface RequestSummary extends BookingRecord {
  /** Сколько номеров в заявке; 1 — обычная одиночная заявка */
  roomsCount: number;
  /** room_id каждого номера по порядку id — для «Стандарт, Люкс» в списке */
  roomIds: string[];
  /** Гостей по всей заявке (сумма номеров) — не то же самое, что guests строки-якоря */
  guestsTotal: number;
  /** Сумма total_price по всем номерам заявки — не то же самое, что totalPrice строки-якоря */
  totalPriceSum: number;
}

/** Номер заявки — то, что у каждой строки своё (задача 11) */
export interface RequestRoom {
  roomId: string;
  /** Всего гостей в номере, дети включительно */
  guests: number;
  /** Сколько из них дети; null — не записано (прежнее тело запроса знает только общее число) */
  children: number | null;
  upsellIds: string[];
}

/** Заявка целиком: общие даты и контакты, номера по порядку (номер 1 — строка-якорь) */
export interface RequestInput {
  checkIn: string;
  checkOut: string;
  rooms: RequestRoom[];
  guestName: string;
  contact: string;
  contactEmail?: string | null;
}

/** Одно продление удержания. Моменты — UTC «ГГГГ-ММ-ДД ЧЧ:ММ:СС», как `holdUntil` */
export interface HoldExtension {
  /** Когда продлили */
  at: string;
  /** Срок до продления; null — срока не было (заявка его не держала) */
  from: string | null;
  /** Новый срок */
  to: string;
}

export interface BookingInput {
  roomId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  upsellIds: string[];
  guestName: string;
  /** Телефон гостя в едином виде (lib/phone.ts): «+7 900 000 00 01» */
  contact: string;
  /** Необязательная почта гостя; отсутствует или пусто — писем по заявке не будет */
  contactEmail?: string | null;
}

/** Какое письмо отправлялось гостю. Заселение, выезд, неявка и истечение срока писем не шлют. */
export type GuestEmailKind = "received" | "confirmed" | "closed";

/**
 * Чем кончилась попытка отправки. `unconfigured` — отправлять было нечем: не заданы
 * настройки почты либо адрес сайта, без которого в письме нет ссылки на заявку. `demo` —
 * адрес на зарезервированном для документации домене (example.com/.org/.net), и рубильник
 * demoStubs.enabled включён: письмо не уходило в сеть намеренно, а не потерялось.
 */
export type GuestEmailOutcome = "sent" | "failed" | "unconfigured" | "demo";

/** Строка истории писем по заявке: её видит администратор в карточке */
export interface GuestEmailLog {
  id: number;
  bookingId: number;
  kind: GuestEmailKind;
  outcome: GuestEmailOutcome;
  /** Адрес на момент отправки: гость мог потом его исправить */
  address: string;
  createdAt: string;
}

export interface DateRange {
  checkIn: string;
  checkOut: string;
}

/** Гость: одна запись на контакт, к ней привязаны все его брони */
export interface GuestRecord {
  id: number;
  /** Имя из последней записанной брони */
  fullName: string;
  /** Телефон из последней записанной брони, в едином виде */
  contact: string;
  /** Заметка о госте, видна только персоналу */
  notes: string;
  createdAt: string;
  updatedAt: string | null;
}

/** Гость со сводкой по броням — считается при чтении, отдельно не хранится */
export interface GuestWithStats extends GuestRecord {
  /** Все обращения: брони в любом статусе, включая отменённые и заявки */
  bookingsCount: number;
  /** Сколько раз заезжал */
  staysCount: number;
  /** Сумма подтверждённых, текущих и завершённых броней */
  revenue: number;
  /** Когда оставил последнюю бронь — UTC "ГГГГ-ММ-ДД ЧЧ:ММ:СС" */
  lastRequestAt: string | null;
  /** Ближайший будущий заезд по заявке или подтверждённой брони */
  nextCheckIn: string | null;
}

/**
 * Контакт подразделения («Отдел бронирования», «Ресторан», …) — таблица hotel_department_contacts
 * (lib/db/hotelDepartmentContacts.ts). Заводит владелец в админке «Контакты и расположение»; до 5.
 * `id` стабильный и не переиспользуется: на него ссылаются другие разделы сайта, название при этом
 * можно менять. Хотя бы один из `phone` и `email` задан всегда.
 */
export interface DepartmentContact {
  id: number;
  name: string;
  /** В том же виде, что основной телефон отеля (lib/phone.ts); нет — null */
  phone: string | null;
  email: string | null;
  /** Свободный текст ≤ 80 символов, только для показа на странице контактов; расписанием не служит */
  hours: string | null;
}

/** Пункт «Как добраться»: способ определяет иконку, `distanceLabel` — ориентир из `location.distances` */
export type ContactsHowToGetKind = "car" | "airport" | "train";

export interface ContactsHowToGetItem {
  kind: ContactsHowToGetKind;
  title: string;
  /**
   * Короткий текст. `{time}` и `{mode}` подставляются из ориентира `distanceLabel` в
   * `location.distances` (одна копия цифр на весь сайт). Нет ориентира, а в тексте есть подстановка —
   * пункта нет: подставлять нечего, а выдумывать цифру нельзя.
   */
  text: string;
  distanceLabel?: string;
  /** Необязательное фото пункта; нет — пункт без фото */
  image?: ImageAsset;
}

/**
 * Страница /contacts — студийное содержимое (владелец его не редактирует). Телефон, почта, мессенджеры,
 * адрес, точка и ссылка на карту — контакты отеля из базы; дополнительные контакты — таблица
 * hotel_department_contacts; ориентиры — `location.distances`. Секция, которой нечего показать, не
 * выводится вместе с заголовком (lib/contactsPage.ts).
 */
export interface ContactsPageSection {
  meta: { title: string; description: string };
  /** Последнее звено хлебных крошек */
  breadcrumbLabel: string;
  /** Надзаголовок первого экрана; нет текста — нет плашки */
  hero: { eyebrow?: string; heading: string; intro: string; image: ImageAsset };
  /** 0–3 пункта; лишние не показываются */
  howToGet: { heading: string; intro: string; items: ContactsHowToGetItem[] };
  /** Заголовок секции контактов подразделений (без подзаголовка) */
  departments: { heading: string };
  /** Название группы страниц отеля в соцсетях внутри карточки адреса */
  socials: { heading: string };
}
