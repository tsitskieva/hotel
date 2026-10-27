import type {
  LeisureCardLink,
  LeisureCategoryKey,
  LeisureConfig,
  LeisureCredit,
  LeisureCtaKind,
  LeisureFactPlacement,
  LeisureFactRecord,
  LeisureFactType,
  LeisureKind,
  LeisureSeed,
  LeisurePlaceRecord,
  LeisureSeedFact,
  LeisureTravelMode,
} from "@/types/leisure";

/**
 * «Чем заняться»: справочники, лимиты и правила, которым не нужна база, — их читают и сервер (запись, читатели, переход,
 * проверки), и браузер (редактор, карточки, окно). Модель — комментарии в lib/db/schema.sql (leisure_places и соседние).
 *
 * Справочники фиксированные: категории, типы фактов и подписи кнопок задаёт система, владелец их не меняет и своих не заводит.
 */

// ── Лимиты ─────────────────────────────────────────────────────────────────────────────────

/** Сколько объектов владелец может выбрать на главную */
export const HOME_LEISURE_MAX = 3;
export const LEISURE_PLACES_MAX = 60;
export const LEISURE_PHOTOS_MAX = 10;
/** В окне подробностей — до четырёх фактов, на карточке — до двух (факт может стоять в обоих местах) */
export const LEISURE_POPUP_FACTS_MAX = 4;
export const LEISURE_CARD_FACTS_MAX = 2;
export const LEISURE_FACTS_MAX = 6;
/** Сколько карточек видно до «Показать ещё» */
export const LEISURE_CATALOG_VISIBLE = 6;

export const LEISURE_LIMITS = {
  title: 120,
  summary: 220,
  description: 2000,
  note: 240,
  factText: 80,
  alt: 200,
  author: 120,
  license: 60,
  url: 500,
  changes: 200,
} as const;

// ── Справочники ────────────────────────────────────────────────────────────────────────────

export const LEISURE_CATEGORIES: { key: LeisureCategoryKey; label: string }[] = [
  { key: "nearby", label: "Рядом с отелем" },
  { key: "excursions", label: "Экскурсии и гид" },
  { key: "active", label: "Активный отдых" },
  { key: "hotel", label: "В отеле" },
];

export const LEISURE_CATEGORY_LABELS = Object.fromEntries(LEISURE_CATEGORIES.map((c) => [c.key, c.label])) as Record<LeisureCategoryKey, string>;

export const isLeisureCategory = (value: string): value is LeisureCategoryKey => value in LEISURE_CATEGORY_LABELS;

export const LEISURE_KIND_LABELS: Record<LeisureKind, string> = { external: "Внешнее место", hotel: "Активность в отеле" };

/** Подпись типа факта в окне подробностей; у `highlight` подписи нет (только короткий текст на карточке) */
export const LEISURE_FACT_LABELS: Record<LeisureFactType, string> = {
  travel: "Дорога",
  duration: "Продолжительность",
  format: "Формат",
  season: "Сезон",
  best_time: "Лучшее время",
  level: "Уровень",
  booking: "Запись",
  place: "Место",
  time: "Время",
  kind: "Тип",
  schedule: "Расписание",
  participation: "Участие",
  preparation: "Подготовка",
  route: "Маршрут",
  highlight: "",
};

/** Порядок типов в списке выбора редактора */
export const LEISURE_FACT_TYPES: LeisureFactType[] = [
  "travel",
  "duration",
  "format",
  "season",
  "best_time",
  "level",
  "booking",
  "place",
  "time",
  "kind",
  "schedule",
  "participation",
  "preparation",
  "route",
  "highlight",
];

export const LEISURE_FACT_PLACEMENTS: { value: LeisureFactPlacement; label: string }[] = [
  { value: "both", label: "На карточке и в окне" },
  { value: "card", label: "Только на карточке" },
  { value: "popup", label: "Только в окне" },
];

export const LEISURE_TRAVEL_MODES: { value: LeisureTravelMode; label: string }[] = [
  { value: "car", label: "на машине" },
  { value: "walk", label: "пешком" },
  { value: "transit", label: "на транспорте" },
];

export const LEISURE_CTA: { kind: LeisureCtaKind; label: string; hint: string }[] = [
  { kind: "none", label: "Без кнопки", hint: "" },
  { kind: "route", label: "Построить маршрут →", hint: "Нужны координаты объекта." },
  { kind: "hotel", label: "Узнать подробности →", hint: "Обращение в отель по общим контактам." },
  { kind: "guide", label: "Связаться с гидом →", hint: "Если контакт гида не настроен, подпись станет «Уточнить экскурсию →»." },
];

export const LEISURE_CTA_LABELS = {
  route: "Построить маршрут",
  hotel: "Узнать подробности",
  guide: "Связаться с гидом",
  guideFallback: "Уточнить экскурсию",
} as const;

// ── Формат фактов ──────────────────────────────────────────────────────────────────────────

const TRAVEL_MODE_TEXT: Record<LeisureTravelMode, string> = { walk: "пешком", car: "на машине", transit: "на транспорте" };

/** 1,5 вместо 1.5: сайт русскоязычный */
const decimal = (value: number) => String(value).replace(".", ",");

const isHalfHours = (minutes: number) => minutes >= 60 && minutes % 30 === 0;
const hours = (minutes: number) => decimal(minutes / 60);

/** «40 мин», «1,5 ч», «1 ч 20 мин» */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} мин`;
  if (isHalfHours(minutes)) return `${hours(minutes)} ч`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} ч${rest ? ` ${rest} мин` : ""}`;
}

/** Диапазон: «3–3,5 ч», «30–40 мин», иначе обе стороны целиком */
export function formatMinuteRange(from: number, to: number): string {
  if (isHalfHours(from) && isHalfHours(to)) return `${hours(from)}–${hours(to)} ч`;
  if (from < 60 && to < 60) return `${from}–${to} мин`;
  return `${formatMinutes(from)} – ${formatMinutes(to)}`;
}

/** Значение факта так, как его видит гость: «около 1,5 ч на машине», «2–3 часа» */
export function formatLeisureFact(fact: LeisureFactRecord): string {
  if (fact.type !== "travel") return fact.text.trim();
  const minutes = fact.minutes ?? 0;
  const span = fact.minutesMax && fact.minutesMax > minutes ? formatMinuteRange(minutes, fact.minutesMax) : formatMinutes(minutes);
  return `${fact.approx ? "около " : ""}${span}${fact.mode ? ` ${TRAVEL_MODE_TEXT[fact.mode]}` : ""}`;
}

/** Факт из студийного набора — в форму записи каталога */
export function seedFactToRecord(fact: LeisureSeedFact): LeisureFactRecord {
  return {
    type: fact.type,
    placement: fact.placement,
    text: fact.text ?? "",
    minutes: fact.minutes ?? null,
    minutesMax: fact.minutesMax ?? null,
    mode: fact.mode ?? null,
    approx: fact.approx ?? false,
  };
}

// ── Базовые проверки значений ───────────────────────────────────────────────────────────────

/** Адрес для внешней ссылки: только https, без логина и пароля. Иначе — null */
export function safeHttpsUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
  return url.toString();
}

export function validCoordinates(point: { lat: number; lng: number }): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
export const LEISURE_ID_MAX = 64;
export const isValidLeisureId = (id: string): boolean => id.length > 0 && id.length <= LEISURE_ID_MAX && ID_PATTERN.test(id);

/** Слово «пусто» для авторства: все четыре поля пусты — авторства нет */
export function creditIsEmpty(credit: Partial<LeisureCredit> | null | undefined): boolean {
  return !credit || [credit.author, credit.license, credit.licenseUrl, credit.sourceUrl, credit.changes].every((v) => !(v ?? "").trim());
}

export type LeisureCreditField = keyof LeisureCredit;

/**
 * Что не так с авторством, по полям (для красной рамки у поля и пояснения скринридеру). Пустое авторство допустимо: его вносят,
 * когда лицензия его требует. Порядок записей = порядок текстов в `creditProblems`.
 */
export function creditFieldProblems(credit: LeisureCredit | null | undefined): { field: LeisureCreditField; text: string }[] {
  if (creditIsEmpty(credit)) return [];
  const c = credit as LeisureCredit;
  const problems: { field: LeisureCreditField; text: string }[] = [];
  if (!c.author.trim()) problems.push({ field: "author", text: "авторство: не указан автор" });
  if (!c.license.trim()) problems.push({ field: "license", text: "авторство: не указана лицензия" });
  if (c.author.length > LEISURE_LIMITS.author) problems.push({ field: "author", text: "авторство: слишком длинное имя автора" });
  if (c.license.length > LEISURE_LIMITS.license) problems.push({ field: "license", text: "авторство: слишком длинное название лицензии" });
  if (c.changes.length > LEISURE_LIMITS.changes) problems.push({ field: "changes", text: "авторство: слишком длинное примечание об изменениях" });
  for (const [field, name, value] of [
    ["licenseUrl", "ссылка на лицензию", c.licenseUrl],
    ["sourceUrl", "ссылка на источник", c.sourceUrl],
  ] as const) {
    if (value.trim() && (!safeHttpsUrl(value) || value.length > LEISURE_LIMITS.url)) problems.push({ field, text: `авторство: ${name} — только https без логина и пароля` });
  }
  return problems;
}

/** Что не так с авторством (пусто — всё в порядке) */
export const creditProblems = (credit: LeisureCredit | null | undefined): string[] => creditFieldProblems(credit).map((problem) => problem.text);

// ── Черновик объекта: проверки ──────────────────────────────────────────────────────────────

/** Всё, что редактирует владелец (без версии, порядка и происхождения) */
export interface LeisureDraft {
  kind: LeisureKind;
  title: string;
  summary: string;
  description: string;
  note: string;
  primaryCategory: LeisureCategoryKey;
  extraCategories: LeisureCategoryKey[];
  coordinates: { lat: number; lng: number } | null;
  cardLink: LeisureCardLink | null;
  cta: LeisureCtaKind;
  facts: LeisureFactRecord[];
  /** Число фото (первое — главное) */
  photoCount: number;
  published: boolean;
}

/** Черновик из сохранённого объекта: так правило готовности применяется к записи, а не к форме */
export const leisureDraftOf = (record: LeisurePlaceRecord): LeisureDraft => ({
  kind: record.kind,
  title: record.title,
  summary: record.summary,
  description: record.description,
  note: record.note,
  primaryCategory: record.primaryCategory,
  extraCategories: record.extraCategories,
  coordinates: record.coordinates,
  cardLink: record.cardLink,
  cta: record.cta,
  facts: record.facts,
  photoCount: record.photos.length,
  published: record.published,
});

const FACT_TYPE_SET = new Set<string>(LEISURE_FACT_TYPES);
const PLACEMENT_SET = new Set<string>(LEISURE_FACT_PLACEMENTS.map((p) => p.value));
const MODE_SET = new Set<string>(LEISURE_TRAVEL_MODES.map((m) => m.value));
const CTA_SET = new Set<string>(LEISURE_CTA.map((c) => c.kind));

export const onCard = (fact: Pick<LeisureFactRecord, "placement">) => fact.placement !== "popup";
export const inPopup = (fact: Pick<LeisureFactRecord, "placement">) => fact.placement !== "card";

export type LeisureFactField = "minutes" | "minutesMax" | "text";

/**
 * Ошибки полей факта, по полям (красная рамка у поля, пояснение скринридеру): время дороги, верхняя граница, текст.
 * Те же правила использует `leisureInvalid`, поэтому форма и сервер не расходятся.
 */
export function factFieldProblems(fact: LeisureFactRecord): { field: LeisureFactField; text: string }[] {
  const problems: { field: LeisureFactField; text: string }[] = [];
  if (fact.type === "travel") {
    if (fact.minutes === null || !Number.isInteger(fact.minutes) || fact.minutes <= 0 || fact.minutes > 1440) problems.push({ field: "minutes", text: "дорога: время — целое число минут от 1 до 1440" });
    if (fact.minutesMax !== null && (!Number.isInteger(fact.minutesMax) || fact.minutesMax <= (fact.minutes ?? 0) || fact.minutesMax > 1440)) problems.push({ field: "minutesMax", text: "дорога: верхняя граница больше нижней" });
  } else if (FACT_TYPE_SET.has(fact.type)) {
    const name = LEISURE_FACT_LABELS[fact.type] || "особенность";
    if (!fact.text.trim()) problems.push({ field: "text", text: `факт «${name}»: нет текста` });
    if (fact.text.length > LEISURE_LIMITS.factText) problems.push({ field: "text", text: `факт «${name}»: не больше ${LEISURE_LIMITS.factText} знаков` });
  }
  return problems;
}

/** Ошибки значений: запись с такими отказывает даже для черновика (сохранять нечего) */
export function leisureInvalid(draft: LeisureDraft): string[] {
  const problems: string[] = [];
  const len = (value: string, max: number, name: string) => {
    if (value.length > max) problems.push(`${name}: не больше ${max} знаков`);
  };
  len(draft.title, LEISURE_LIMITS.title, "название");
  len(draft.summary, LEISURE_LIMITS.summary, "короткое описание");
  len(draft.description, LEISURE_LIMITS.description, "полное описание");
  len(draft.note, LEISURE_LIMITS.note, "дополнительная строка");
  if (draft.kind !== "external" && draft.kind !== "hotel") problems.push("тип объекта: внешнее место или активность в отеле");
  if (!isLeisureCategory(draft.primaryCategory)) problems.push("основная категория не из списка");
  const extras = new Set<string>();
  for (const key of draft.extraCategories) {
    if (!isLeisureCategory(key)) problems.push(`дополнительная категория «${key}» не из списка`);
    else if (key === draft.primaryCategory) problems.push("основная категория повторена среди дополнительных");
    else if (extras.has(key)) problems.push("дополнительные категории повторяются");
    extras.add(key);
  }
  if (draft.coordinates && !validCoordinates(draft.coordinates)) problems.push("координаты вне допустимых границ");
  if (!CTA_SET.has(draft.cta)) problems.push("кнопка окна не из списка");
  if (draft.cardLink) {
    if (draft.cardLink.kind === "section" && !draft.cardLink.key) problems.push("связанная страница: не выбран раздел");
    if (draft.cardLink.kind === "service" && !draft.cardLink.id) problems.push("связанная страница: не выбрана услуга");
  }
  if (draft.photoCount > LEISURE_PHOTOS_MAX) problems.push(`фото: не больше ${LEISURE_PHOTOS_MAX}`);

  if (draft.facts.length > LEISURE_FACTS_MAX) problems.push(`фактов не больше ${LEISURE_FACTS_MAX}`);
  if (draft.facts.filter(onCard).length > LEISURE_CARD_FACTS_MAX) problems.push(`на карточке не больше ${LEISURE_CARD_FACTS_MAX} фактов`);
  if (draft.facts.filter(inPopup).length > LEISURE_POPUP_FACTS_MAX) problems.push(`в окне не больше ${LEISURE_POPUP_FACTS_MAX} фактов`);
  const seen = new Set<string>();
  for (const fact of draft.facts) {
    if (!FACT_TYPE_SET.has(fact.type)) {
      problems.push(`неизвестный тип факта «${String(fact.type)}»`);
      continue;
    }
    if (!PLACEMENT_SET.has(fact.placement)) problems.push(`факт «${fact.type}»: место показа не из списка`);
    if (fact.type !== "highlight" && seen.has(fact.type)) problems.push(`факт «${LEISURE_FACT_LABELS[fact.type]}» указан дважды`);
    seen.add(fact.type);
    if (fact.type === "highlight" && fact.placement !== "card") problems.push("особенность показывается только на карточке");
    for (const problem of factFieldProblems(fact)) problems.push(problem.text);
    if (fact.type === "travel") {
      if (!fact.mode || !MODE_SET.has(fact.mode)) problems.push("дорога: не выбран способ (на машине, пешком, на транспорте)");
      if (fact.text.trim()) problems.push("дорога: текст не нужен — значение собирается из минут и способа");
    } else {
      if (fact.minutes !== null || fact.minutesMax !== null || fact.mode !== null || fact.approx) problems.push(`факт «${LEISURE_FACT_LABELS[fact.type] || "особенность"}»: поля дороги не нужны`);
    }
  }
  return problems;
}

/** Чего не хватает для публикации (пусто — готово). Неполный объект сохраняется скрытым и объясняет, что дописать */
export function leisureMissing(draft: LeisureDraft): string[] {
  const missing: string[] = [];
  if (!draft.title.trim()) missing.push("название");
  if (!draft.summary.trim()) missing.push("короткое описание");
  if (!draft.description.trim()) missing.push("полное описание");
  if (draft.photoCount < 1) missing.push("главное фото");
  if (draft.kind === "hotel") {
    if (draft.primaryCategory !== "hotel") missing.push("основная категория «В отеле» (у активности отеля)");
    if (draft.coordinates) missing.push("убрать координаты (активность отеля не показывается на карте)");
    if (draft.cta === "route") missing.push("кнопку «Построить маршрут» (у активности отеля её нет)");
  } else {
    if (draft.primaryCategory === "hotel") missing.push("основная категория, кроме «В отеле» (у внешнего места)");
    if (draft.cta === "route" && !draft.coordinates) missing.push("координаты (нужны для кнопки «Построить маршрут»)");
  }
  return missing;
}

// ── Студийный набор и страница ─────────────────────────────────────────────────────────────

/** Папка сторонних фото студийного набора: у каждого файла в ней обязательно авторство */
export const THIRD_PARTY_PHOTOS = "/images/leisure/";

/** Проверка студийного содержимого: пустой список — годно. Её зовут переход (отказ без записи) и `check:leisure` */
export function validateLeisureStudio(config: Pick<LeisureConfig, "guide" | "page">, seed: LeisureSeed): string[] {
  const reasons: string[] = [];
  const ids = new Set<string>();
  const photoProblems = (name: string, photo: { src: string; alt: string; credit?: LeisureCredit }) => {
    if (!photo.src.startsWith("/")) reasons.push(`${name}: фото «${photo.src}» — только файл сайта (путь с «/»)`);
    if (!photo.alt.trim()) reasons.push(`${name}: у фото «${photo.src}» нет подписи`);
    if (photo.src.startsWith(THIRD_PARTY_PHOTOS) && creditIsEmpty(photo.credit)) reasons.push(`${name}: у стороннего фото «${photo.src}» нет авторства и лицензии`);
    for (const problem of creditProblems(photo.credit ?? null)) reasons.push(`${name}: «${photo.src}» — ${problem}`);
  };

  for (const place of seed.places) {
    const name = `объект «${place.id}»`;
    if (!isValidLeisureId(place.id)) reasons.push(`${name}: id — строчные латинские буквы, цифры, «-» и «_», до ${LEISURE_ID_MAX} знаков`);
    if (ids.has(place.id)) reasons.push(`${name}: id повторяется`);
    ids.add(place.id);
    const draft: LeisureDraft = {
      kind: place.kind,
      title: place.title,
      summary: place.summary,
      description: place.description,
      note: place.note ?? "",
      primaryCategory: place.primaryCategory,
      extraCategories: place.extraCategories ?? [],
      coordinates: place.coordinates ?? null,
      cardLink: place.cardLink ?? null,
      cta: place.cta,
      facts: (place.facts ?? []).map(seedFactToRecord),
      photoCount: place.photos.length,
      published: place.published,
    };
    for (const problem of leisureInvalid(draft)) reasons.push(`${name}: ${problem}`);
    if (place.published) for (const item of leisureMissing(draft)) reasons.push(`${name}: опубликован, но нет — ${item}`);
    place.photos.forEach((photo) => photoProblems(name, photo));
  }
  if (seed.places.length > LEISURE_PLACES_MAX) reasons.push(`объектов больше ${LEISURE_PLACES_MAX}`);

  const published = new Set(seed.places.filter((p) => p.published).map((p) => p.id));
  if (seed.homeDefault.length > HOME_LEISURE_MAX) reasons.push(`homeDefault: больше ${HOME_LEISURE_MAX} объектов`);
  if (new Set(seed.homeDefault).size !== seed.homeDefault.length) reasons.push("homeDefault: объект указан дважды");
  for (const id of seed.homeDefault) if (!published.has(id)) reasons.push(`homeDefault: «${id}» нет среди опубликованных объектов набора`);
  for (const id of seed.legacyHomeSelection) if (!ids.has(id)) reasons.push(`legacyHomeSelection: объекта «${id}» нет в наборе (прежний выбор потерял бы объект)`);

  photoProblems("Hero", config.page.hero.image);
  photoProblems("блок гида", config.guide.image);
  for (const fact of config.guide.facts) {
    if (!FACT_TYPE_SET.has(fact.type) || !fact.text.trim()) reasons.push("блок гида: факт без типа или текста");
  }
  return reasons;
}
