import type { ImageAsset, SiteSectionKey } from "@/types";

/**
 * «Чем заняться»: типы каталога (хранится в базе, ведёт владелец), студийного содержимого страницы
 * (config/things-to-do.config.ts, config/things-to-do.seed.ts) и представлений для сайта (lib/leisureView.ts).
 */

// ── Справочники (фиксированные, в коде; владелец их не меняет) ───────────────────────────────

/** «Все» — виртуальная категория фильтра, у объекта её нет */
export type LeisureCategoryKey = "nearby" | "excursions" | "active" | "hotel";

/** Внешнее место (на карту, в «Рядом/Экскурсии/Активный отдых») или активность самого отеля («В отеле», без карты) */
export type LeisureKind = "external" | "hotel";

export type LeisureTravelMode = "walk" | "car" | "transit";

/**
 * Системные типы фактов: подпись и значок задаёт система. `highlight` — короткая особенность только для карточки
 * («поездка на день», «панорамный вид»), подписи в окне у неё нет.
 */
export type LeisureFactType =
  | "travel"
  | "duration"
  | "format"
  | "season"
  | "best_time"
  | "level"
  | "booking"
  | "place"
  | "time"
  | "kind"
  | "schedule"
  | "participation"
  | "preparation"
  | "route"
  | "highlight";

/** Где показывается факт: на карточке, в окне подробностей или в обоих местах */
export type LeisureFactPlacement = "card" | "popup" | "both";

/** CTA окна подробностей — отдельная настройка от действия карточки */
export type LeisureCtaKind = "none" | "route" | "guide" | "hotel";

/** Действие карточки: связанная страница из разрешённых сущностей проекта (иначе — окно подробностей) */
export type LeisureCardLink = { kind: "section"; key: SiteSectionKey } | { kind: "service"; id: string };

export type LeisureOrigin = "studio" | "legacy" | "owner";

// ── Запись каталога (то, что хранит база и редактирует админка) ────────────────────────────────

/**
 * Факт. Дорога (`travel`) — структурированная: минуты (при диапазоне ещё `minutesMax`), способ, «около»;
 * остальные — короткий текст. Лишние для типа поля пусты.
 */
export interface LeisureFactRecord {
  type: LeisureFactType;
  placement: LeisureFactPlacement;
  text: string;
  minutes: number | null;
  minutesMax: number | null;
  mode: LeisureTravelMode | null;
  approx: boolean;
}

/** Авторство и лицензия фото — свойство файла (таблица media_credits) */
export interface LeisureCredit {
  author: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  /** Что изменено относительно оригинала («уменьшено, пережато»); необязательно */
  changes: string;
}

/** Фото объекта: связь с файлом media и подпись места показа; `credit` — авторство файла, если есть */
export interface LeisurePhotoRecord {
  mediaId: number;
  path: string;
  alt: string | null;
  focal: string | null;
  credit: LeisureCredit | null;
}

export interface LeisurePlaceRecord {
  id: string;
  kind: LeisureKind;
  origin: LeisureOrigin;
  title: string;
  summary: string;
  description: string;
  /** Дополнительная строка окна («Актуальное расписание уточняйте на ресепшене.») */
  note: string;
  primaryCategory: LeisureCategoryKey;
  extraCategories: LeisureCategoryKey[];
  coordinates: { lat: number; lng: number } | null;
  cardLink: LeisureCardLink | null;
  cta: LeisureCtaKind;
  facts: LeisureFactRecord[];
  photos: LeisurePhotoRecord[];
  published: boolean;
  sortOrder: number;
  /** Версия строки: растёт на единицу при каждой записи; форма присылает её обратно */
  revision: number;
}

// ── Студийное содержимое ───────────────────────────────────────────────────────────────────────

/** Фото из файлов сайта (`public/`); `credit` обязателен у сторонних (см. validateLeisureConfig) */
export interface LeisureStudioPhoto extends ImageAsset {
  credit?: LeisureCredit;
}

export interface LeisureSeedFact {
  type: LeisureFactType;
  placement: LeisureFactPlacement;
  text?: string;
  minutes?: number;
  minutesMax?: number;
  mode?: LeisureTravelMode;
  approx?: boolean;
}

/** Начальное содержимое объекта — переносится в базу один раз (lib/db/leisureCatalogHandoff.ts) */
export interface LeisureSeedPlace {
  id: string;
  kind: LeisureKind;
  origin: "studio" | "legacy";
  published: boolean;
  title: string;
  primaryCategory: LeisureCategoryKey;
  extraCategories?: LeisureCategoryKey[];
  summary: string;
  description: string;
  note?: string;
  facts?: LeisureSeedFact[];
  photos: LeisureStudioPhoto[];
  coordinates?: { lat: number; lng: number };
  cardLink?: LeisureCardLink;
  cta: LeisureCtaKind;
}

export interface LeisureSeed {
  /** В порядке каталога; прежние объекты — после новых, скрытыми */
  places: LeisureSeedPlace[];
  /** Исходный выбор главной у новой базы и у базы, где владелец его не менял */
  homeDefault: string[];
  /** Прежний исходный выбор главной: замена разрешена, только если база хранит ровно его (и версия 0) */
  legacyHomeSelection: string[];
}

export interface LeisureGuideBlock {
  eyebrow: string;
  heading: string;
  /** Короткое описание направлений поездок; единственный текст блока: окна подробностей у блока нет */
  text: string;
  /** Компактные факты блока (формат, продолжительность, маршрут): подписи типов — системные (LEISURE_FACT_LABELS) */
  facts: { type: LeisureFactType; text: string }[];
  /** Необязательное условие под фактами */
  note?: string;
  image: LeisureStudioPhoto;
  /** Подписи прямых действий; каналы — общие контакты отеля или подразделения (lib/leisureGuide.ts) */
  contact: {
    callLabel: string;
    /** Доступное имя группы «позвонить / написать» */
    groupLabel: string;
    /** Дописывается к имени внешней ссылки мессенджера */
    newTabHint: string;
  };
}

export interface LeisurePageTexts {
  meta: { title: string; description: string };
  crumbLabel: string;
  hero: { eyebrow: string; heading: string; intro: string; image: LeisureStudioPhoto };
  filters: { ariaLabel: string; allLabel: string; showMore: string; showLess: string };
  map: {
    heading: string;
    subheading: string;
    openLabel: string;
    closeLabel: string;
    backLabel: string;
    detailsLabel: string;
    /** Кнопка карты: вернуть обзор всех мест и отеля */
    resetViewLabel: string;
    /** Крестик карточки выбранного места: снять выбор */
    clearSelectionLabel: string;
    mapAriaLabel: string;
    unavailable: string;
    previewLabel: string;
  };
  popup: {
    closeLabel: string;
    previousPhotoLabel: string;
    nextPhotoLabel: string;
    photoPositionLabel: string;
    featuresHeading: string;
  };
}

export interface LeisureConfig {
  page: LeisurePageTexts;
  guide: LeisureGuideBlock;
  /**
   * Студийная привязка «экскурсий с гидом» к контакту подразделения (`hotel_department_contacts.id`, число не меняется
   * при переименовании). null — подразделение не назначено: «Связаться с гидом» не показывается (lib/leisureGuide.ts).
   */
  guideDepartmentId: number | null;
}

// ── Представления для сайта ─────────────────────────────────────────────────────────────────────

export interface LeisureFactView {
  type: LeisureFactType;
  /** Подпись типа в окне подробностей; у `highlight` — пустая */
  label: string;
  value: string;
}

export interface LeisureActionView {
  kind: "route" | "guide" | "hotel";
  label: string;
  href: string;
  /** Внешняя ссылка: откроется в новой вкладке */
  external: boolean;
}

export interface LeisurePhotoView extends ImageAsset {
  credit?: LeisureCredit;
}

export interface LeisurePlaceView {
  id: string;
  kind: LeisureKind;
  title: string;
  categoryKey: LeisureCategoryKey;
  categoryLabel: string;
  /** Основная и дополнительные категории — по ним работает фильтр */
  categoryKeys: LeisureCategoryKey[];
  summary: string;
  description: string;
  note: string;
  photos: LeisurePhotoView[];
  /** До двух фактов карточки */
  cardFacts: { type: LeisureFactType; value: string }[];
  /** До четырёх фактов окна подробностей */
  facts: LeisureFactView[];
  /** Только у внешнего объекта */
  coordinates: { lat: number; lng: number } | null;
  /** Действие карточки: окно подробностей или переход на связанную страницу */
  cardHref: string | null;
  cta: LeisureActionView | null;
}
