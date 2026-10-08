import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { recommendedOrder } from "@/lib/roomOrder";
import { sortRooms } from "@/components/rooms-catalog/catalogFilters";
import {
  NO_CATALOG_FILTERS,
  activeFilterSections,
  applyCatalogFilters,
  canDecreaseCatalogGuests,
  canIncreaseCatalogGuests,
  catalogFilterValues,
  catalogUnavailableIds,
  deriveCatalogFilterOptions,
  hasActiveCatalogFilters,
  removeCatalogFilterValue,
  sortCatalog,
  stepCatalogGuests,
  toggleCatalogAmenity,
  toggleCatalogGroup,
  type CatalogAvailability,
  type CatalogFilters,
  type CatalogRoom,
} from "@/lib/roomsCatalog";
import type { ResolvedRoom, RoomAmenityIcon } from "@/types";

/**
 * Проверка порядка и фильтров каталога `/rooms` (задача 11, фильтры и сортировка каталога).
 *
 *   npm run check:catalog-filters
 *
 * Раздел 1 — канонический порядок «Рекомендуемые» (`lib/roomOrder.ts`): тот, что видят главная
 * (первые три), подборка на `/booking` и список в админке. Он сверяется с эталоном — замороженной
 * копией сравнения, которым эти страницы пользовались до развязки (`sortRooms(rooms,
 * "recommended", [])` из каталога), — на синтетических наборах и на категориях копии рабочей базы.
 * Эталон здесь навсегда: правка каталога его не меняет, поэтому любое расхождение — изменение
 * порядка на тех страницах.
 *
 * Раздел 3 — правила фильтров и сортировки каталога (`lib/roomsCatalog.ts`): «Категория» ИЛИ,
 * «Количество гостей» — вместимость одной категории, «Удобства» И, между разделами И; какие
 * разделы вообще нужны; счётчик `Любое ↔ 1 … max`; «Фильтры · N» по разделам; снятие одного
 * значения; три сортировки, равная цена в порядке «Рекомендуемых», свободные раньше занятых только
 * при проверенном наличии; входные данные не меняются. Раздел 2 проверяет то же на категориях
 * рабочей базы — только инвариантами, без привязки к её составу.
 *
 * Рабочая база только читается (копия во временной папке ОС). Любой провал — код 1.
 */

type Ordered = Pick<ResolvedRoom, "id" | "sortPriority">;

/** Эталон: сравнение «Рекомендуемых» до развязки, при пустом списке занятых — дословно */
function frozenRecommended<T extends Ordered>(rooms: T[]): T[] {
  const configOrder = new Map(rooms.map((room, index) => [room.id, index]));
  return [...rooms].sort((a, b) => {
    const priorityA = a.sortPriority ?? Number.MAX_SAFE_INTEGER;
    const priorityB = b.sortPriority ?? Number.MAX_SAFE_INTEGER;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return (configOrder.get(a.id) ?? 0) - (configOrder.get(b.id) ?? 0);
  });
}

let failures = 0;
let total = 0;

function check(name: string, ok: boolean, detail?: unknown) {
  total += 1;
  if (ok) return;
  failures += 1;
  console.error(`ПРОВАЛ: ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

const ids = (rooms: readonly Ordered[]) => rooms.map((room) => room.id).join(",");

function room(id: string, sortPriority?: number): Ordered {
  return sortPriority === undefined ? { id } : { id, sortPriority };
}

/** Тот же набор через эталон, новую функцию и (пока она есть) сортировку каталога */
function sameAsFrozen(name: string, rooms: Ordered[], expected?: string) {
  const snapshot = JSON.stringify(rooms);
  const result = recommendedOrder(rooms);
  check(`${name}: как эталон`, ids(result) === ids(frozenRecommended(rooms)), { got: ids(result), frozen: ids(frozenRecommended(rooms)) });
  if (expected !== undefined) check(`${name}: ожидаемый порядок`, ids(result) === expected, ids(result));
  check(`${name}: вход не изменён`, JSON.stringify(rooms) === snapshot);
  check(`${name}: новый массив`, rooms.length === 0 || result !== rooms);
  // Пока каталог `/rooms` сортирует старой функцией, эталон сверяется и с ней самой:
  // убедиться, что заморожено именно то, чем пользовались страницы
  const live = sortRooms(rooms as ResolvedRoom[], "recommended", []);
  check(`${name}: эталон = текущий sortRooms`, ids(live) === ids(frozenRecommended(rooms)), { live: ids(live) });
}

// ── 1. Канонический порядок: синтетика ─────────────────────────────────────────────────────

sameAsFrozen("пустой список", [], "");
sameAsFrozen("один элемент без приоритета", [room("a")], "a");
sameAsFrozen("один элемент с приоритетом", [room("a", 3)], "a");
sameAsFrozen("все без приоритета — входной порядок", [room("c"), room("a"), room("b")], "c,a,b");
sameAsFrozen("равные приоритеты — входной порядок", [room("c", 2), room("a", 2), room("b", 2)], "c,a,b");
sameAsFrozen("разные приоритеты", [room("c", 3), room("a", 1), room("b", 2)], "a,b,c");
sameAsFrozen(
  "частично заданные: с приоритетом раньше, без — в конце по входу",
  [room("x"), room("c", 3), room("y"), room("a", 1), room("z")],
  "a,c,x,y,z"
);
sameAsFrozen(
  "ничьи внутри приоритета и среди пустых устойчивы",
  [room("p2a", 2), room("n1"), room("p1a", 1), room("p2b", 2), room("n2"), room("p1b", 1)],
  "p1a,p1b,p2a,p2b,n1,n2"
);
sameAsFrozen("приоритет 0 и отрицательный — раньше положительных", [room("b", 1), room("z", 0), room("m", -2), room("n")], "m,z,b,n");

{
  // Перебор: детерминированный генератор, 3000 наборов до 12 категорий
  let seed = 20261008;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  let mismatches = 0;
  let mutated = 0;
  for (let n = 0; n < 3000; n += 1) {
    const size = Math.floor(next() * 13);
    const rooms = Array.from({ length: size }, (_, index) => {
      const roll = next();
      return room(`r${index}`, roll < 0.4 ? undefined : Math.floor(roll * 6) - 1);
    }).sort(() => next() - 0.5);
    const snapshot = JSON.stringify(rooms);
    if (ids(recommendedOrder(rooms)) !== ids(frozenRecommended(rooms))) mismatches += 1;
    if (JSON.stringify(rooms) !== snapshot) mutated += 1;
  }
  check("перебор 3000 наборов: как эталон", mismatches === 0, { mismatches });
  check("перебор 3000 наборов: вход не изменён", mutated === 0, { mutated });
}

{
  // Неизменяемый вход (readonly / frozen) принимается и не трогается
  const frozenInput = Object.freeze([room("b", 2), room("a", 1)]);
  check("замороженный вход сортируется без ошибки", ids(recommendedOrder(frozenInput)) === "a,b");
}

// ── 3. Фильтры и сортировка каталога: синтетика ──────────────────────────────────────────────

type Amenities = Partial<Record<RoomAmenityIcon, string[]>>;
const AMENITY_TITLES: Record<RoomAmenityIcon, string> = { comfort: "Комфорт", bathroom: "Ванная комната", tech: "Технологии", service: "Сервис" };
const ICON_ORDER: RoomAmenityIcon[] = ["comfort", "bathroom", "tech", "service"];

function cat(id: string, group: string | undefined, capacity: number, pricePerNight: number, amenities: Amenities, sortPriority?: number): CatalogRoom {
  return {
    id,
    capacity,
    pricePerNight,
    ...(group !== undefined ? { group } : {}),
    ...(sortPriority !== undefined ? { sortPriority } : {}),
    // Как в lib/rooms.ts: группы удобств в постоянном порядке, только непустые
    amenityCategories: ICON_ORDER.flatMap((icon) => (amenities[icon]?.length ? [{ icon, title: AMENITY_TITLES[icon], items: amenities[icon]! }] : [])),
  };
}

/*
 * Каталог в порядке sort_order. «Рекомендуемые»: pano (1), lux (2), dlx (3), затем без приоритета
 * по входу — std, fam, basic. Равные цены: std = basic (5000) и fam = dlx (12 000) — у второй пары
 * порядок «Рекомендуемых» (dlx, fam) отличается от входного (fam, dlx). Wi-Fi есть у всех.
 * «Технологии» впервые встречаются позже «Сервиса» — порядок групп удобств не по появлению.
 */
const STD = cat("std", "Номера", 2, 5000, { comfort: ["Кондиционер", "Wi-Fi"] });
const PANO = cat("pano", "Номера", 2, 9000, { comfort: ["Кондиционер", "Балкон", "Wi-Fi"] }, 1);
const LUX = cat("lux", "Люксы", 4, 20000, { comfort: ["Кондиционер", "Балкон", "Wi-Fi"], bathroom: ["Ванна"] }, 2);
const FAM = cat("fam", "Семейные", 5, 12000, { comfort: ["Wi-Fi", "Балкон"], service: ["Детская кроватка"] });
const BASIC = cat("basic", undefined, 1, 5000, { comfort: ["Wi-Fi"] });
const DLX = cat("dlx", "Люксы", 3, 12000, { comfort: ["Кондиционер", "Wi-Fi"], tech: ["Smart TV"] }, 3);
const CATALOG: CatalogRoom[] = [STD, PANO, LUX, FAM, BASIC, DLX];
const CATALOG_SNAPSHOT = JSON.stringify(CATALOG);

const shown = (filters: Partial<CatalogFilters>) => ids(applyCatalogFilters(CATALOG, { ...NO_CATALOG_FILTERS, ...filters }));

{
  // «Категория»: ИЛИ, категория без группы — только без выбора
  check("категория: ничего не выбрано — все, и без группы тоже", shown({}) === "std,pano,lux,fam,basic,dlx", shown({}));
  check("категория: одна группа", shown({ groups: ["Люксы"] }) === "lux,dlx", shown({ groups: ["Люксы"] }));
  check("категория: Люксы + Семейные — ИЛИ", shown({ groups: ["Люксы", "Семейные"] }) === "lux,fam,dlx", shown({ groups: ["Люксы", "Семейные"] }));
  check("категория: без группы не проходит при любом выборе", !shown({ groups: ["Номера", "Люксы", "Семейные"] }).includes("basic"));
  check("категория: неизвестная группа — пусто", shown({ groups: ["Коттеджи"] }) === "");

  // «Количество гостей»: вместимость одной категории
  check("гости: Любое — все", shown({ guests: null }) === "std,pano,lux,fam,basic,dlx");
  check("гости: 1 — все (вместимость не меньше 1)", shown({ guests: 1 }) === "std,pano,lux,fam,basic,dlx");
  check("гости: 3 — вместимость 3 и больше", shown({ guests: 3 }) === "lux,fam,dlx", shown({ guests: 3 }));
  check("гости: 5 — ровно граница проходит", shown({ guests: 5 }) === "fam", shown({ guests: 5 }));
  check("гости: больше любой вместимости — пусто", shown({ guests: 6 }) === "");

  // «Удобства»: И
  check("удобства: одно", shown({ amenities: ["Балкон"] }) === "pano,lux,fam", shown({ amenities: ["Балкон"] }));
  check("удобства: Балкон + Кондиционер — И, не ИЛИ", shown({ amenities: ["Балкон", "Кондиционер"] }) === "pano,lux", shown({ amenities: ["Балкон", "Кондиционер"] }));
  check("удобства: из разных групп удобств", shown({ amenities: ["Кондиционер", "Ванна"] }) === "lux");

  // Между разделами — И
  check(
    "все три: Люксы + 3 гостя + Балкон + Кондиционер",
    shown({ groups: ["Люксы"], guests: 3, amenities: ["Балкон", "Кондиционер"] }) === "lux",
    shown({ groups: ["Люксы"], guests: 3, amenities: ["Балкон", "Кондиционер"] })
  );
  check("все три: Люксы + Семейные + 4 гостя + Балкон", shown({ groups: ["Люксы", "Семейные"], guests: 4, amenities: ["Балкон"] }) === "lux,fam");
  check("все три: каждое условие отсекает своё", shown({ groups: ["Номера"], guests: 3 }) === "" && shown({ groups: ["Люксы"], amenities: ["Детская кроватка"] }) === "");
}

{
  // Какие разделы нужны: только способные изменить выдачу
  const options = deriveCatalogFilterOptions(CATALOG);
  check("варианты: группы по первому появлению, без «Без группы»", same(options.groups, ["Номера", "Люксы", "Семейные"]), options.groups);
  check("варианты: граница гостей — наибольшая вместимость", options.guestsMax === 5, options.guestsMax);
  check(
    "варианты: удобства по группам в постоянном порядке, «есть у всех» скрыто",
    JSON.stringify(options.amenities) ===
      JSON.stringify([
        { key: "comfort", title: "Комфорт", items: ["Кондиционер", "Балкон"] },
        { key: "bathroom", title: "Ванная комната", items: ["Ванна"] },
        { key: "tech", title: "Технологии", items: ["Smart TV"] },
        { key: "service", title: "Сервис", items: ["Детская кроватка"] },
      ]),
    options.amenities
  );
  check("варианты: кнопка «Фильтры» нужна", options.any);

  const groupsOf = (rooms: CatalogRoom[]) => deriveCatalogFilterOptions(rooms).groups.join(",");
  const a = cat("a", "Номера", 2, 1, {});
  const b = cat("b", "Номера", 3, 1, {});
  const c = cat("c", undefined, 2, 1, {});
  const d = cat("d", "Люксы", 2, 1, {});
  check("категория не нужна: все в одной группе", groupsOf([a, b]) === "");
  check("категория нужна: одна группа, но есть без группы", groupsOf([a, c]) === "Номера");
  check("категория не нужна: ни у кого нет группы", groupsOf([c, cat("c2", undefined, 3, 1, {})]) === "");
  check("категория нужна: две группы", groupsOf([a, d]) === "Номера,Люксы");

  const guestsOf = (rooms: CatalogRoom[]) => deriveCatalogFilterOptions(rooms).guestsMax;
  check("гости не нужны: вместимость у всех одинаковая", guestsOf([a, c, d]) === null);
  check("гости не нужны: одна категория", guestsOf([b]) === null);
  check("гости нужны: вместимость различается", guestsOf([a, b]) === 3);

  const wifi = (id: string, extra: string[] = []) => cat(id, "Номера", 2, 1, { comfort: ["Wi-Fi", ...extra] });
  check("удобства не нужны: у всех одинаковые", deriveCatalogFilterOptions([wifi("x"), wifi("y")]).amenities.length === 0);
  check("удобства не нужны: одна категория", deriveCatalogFilterOptions([wifi("x", ["Балкон"])]).amenities.length === 0);
  check("удобства не нужны: ни у кого нет", deriveCatalogFilterOptions([a, b]).amenities.length === 0 && deriveCatalogFilterOptions([a, b]).guestsMax === 3);

  const none = deriveCatalogFilterOptions([a]);
  check("одна категория: ни одного раздела, кнопки нет", !none.any && none.groups.length === 0 && none.guestsMax === null && none.amenities.length === 0);
  check("пустой каталог: ни одного раздела", !deriveCatalogFilterOptions([]).any);
  check("одна различающая вместимость — кнопка нужна", deriveCatalogFilterOptions([a, b]).any);
  check("варианты не меняют вход", JSON.stringify(CATALOG) === CATALOG_SNAPSHOT);
}

{
  // Счётчик «Количество гостей»: Любое ↔ 1 … max
  const up: (number | null)[] = [null];
  for (let i = 0; i < 7; i += 1) up.push(stepCatalogGuests(up[up.length - 1]!, 1, 5));
  check("счётчик: Любое → 1 → … → 5 и не выше", JSON.stringify(up) === "[null,1,2,3,4,5,5,5]", up);
  const down: (number | null)[] = [5];
  for (let i = 0; i < 6; i += 1) down.push(stepCatalogGuests(down[down.length - 1]!, -1, 5));
  check("счётчик: 5 → … → 1 → Любое и не ниже", JSON.stringify(down) === "[5,4,3,2,1,null,null]", down);
  check("счётчик: «+» доступен на Любое и до max, на max — нет", canIncreaseCatalogGuests(null, 5) && canIncreaseCatalogGuests(4, 5) && !canIncreaseCatalogGuests(5, 5));
  check("счётчик: «−» недоступен только на Любое", !canDecreaseCatalogGuests(null) && canDecreaseCatalogGuests(1));
  check("счётчик: max = 1 — Любое ↔ 1", stepCatalogGuests(null, 1, 1) === 1 && stepCatalogGuests(1, 1, 1) === 1 && stepCatalogGuests(1, -1, 1) === null);
}

{
  // «Фильтры · N», chips и снятие одного значения
  const full: CatalogFilters = { groups: ["Люксы", "Семейные"], guests: 4, amenities: ["Балкон", "Кондиционер"] };
  const fullSnapshot = JSON.stringify(full);
  check("Фильтры · N: считаются разделы, а не пункты", activeFilterSections(full) === 3, activeFilterSections(full));
  check("Фильтры · N: по одному разделу", activeFilterSections({ ...NO_CATALOG_FILTERS, amenities: ["Балкон", "Ванна"] }) === 1 && activeFilterSections({ ...NO_CATALOG_FILTERS, guests: 1 }) === 1);
  check("Фильтры · N: ничего — 0, фильтров нет", activeFilterSections(NO_CATALOG_FILTERS) === 0 && !hasActiveCatalogFilters(NO_CATALOG_FILTERS));
  // Chips — постоянный порядок: разделы, внутри — как варианты в фильтрах (в наборе удобства
  // «Комфорт»: Кондиционер, Балкон), а не как нажимали
  const options = deriveCatalogFilterOptions(CATALOG);
  const expected = JSON.stringify([
    { kind: "group", value: "Люксы" },
    { kind: "group", value: "Семейные" },
    { kind: "guests", value: 4 },
    { kind: "amenity", value: "Кондиционер" },
    { kind: "amenity", value: "Балкон" },
  ]);
  const clicked = (steps: ((f: CatalogFilters) => CatalogFilters)[]) => steps.reduce((f, step) => step(f), NO_CATALOG_FILTERS);
  const forward = clicked([
    (f) => toggleCatalogAmenity(f, "Кондиционер"),
    (f) => toggleCatalogGroup(f, "Семейные"),
    (f) => ({ ...f, guests: 4 }),
    (f) => toggleCatalogGroup(f, "Люксы"),
    (f) => toggleCatalogAmenity(f, "Балкон"),
  ]);
  const backward = clicked([
    (f) => toggleCatalogAmenity(f, "Балкон"),
    (f) => toggleCatalogGroup(f, "Люксы"),
    (f) => ({ ...f, guests: 4 }),
    (f) => toggleCatalogGroup(f, "Семейные"),
    (f) => toggleCatalogAmenity(f, "Кондиционер"),
  ]);
  check("chips: порядок вариантов фильтра, не нажатий", JSON.stringify(catalogFilterValues(forward, options)) === expected, catalogFilterValues(forward, options));
  check("chips: другой порядок нажатий — тот же результат", JSON.stringify(catalogFilterValues(backward, options)) === expected);
  check("chips: одно значение на пункт", JSON.stringify(catalogFilterValues(full, options)) === expected);
  const noBalcony = removeCatalogFilterValue(full, { kind: "amenity", value: "Балкон" });
  check("снять «Балкон»: остальное на месте", JSON.stringify(noBalcony) === JSON.stringify({ groups: ["Люксы", "Семейные"], guests: 4, amenities: ["Кондиционер"] }), noBalcony);
  const noGuests = removeCatalogFilterValue(full, { kind: "guests", value: 4 });
  check("снять «4 гостя»: Любое, остальное на месте", noGuests.guests === null && same(noGuests.groups, full.groups) && same(noGuests.amenities, full.amenities));
  const noLux = removeCatalogFilterValue(full, { kind: "group", value: "Люксы" });
  check("снять «Люксы»: «Семейные» остаются", same(noLux.groups, ["Семейные"]) && noLux.guests === 4 && same(noLux.amenities, full.amenities));
  check("снятие последнего значения раздела выключает раздел", activeFilterSections(removeCatalogFilterValue(noLux, { kind: "group", value: "Семейные" })) === 2);
  check("переключение: добавить и убрать", same(toggleCatalogGroup(NO_CATALOG_FILTERS, "Люксы").groups, ["Люксы"]) && same(toggleCatalogGroup(full, "Люксы").groups, ["Семейные"]) && same(toggleCatalogAmenity(full, "Ванна").amenities, ["Балкон", "Кондиционер", "Ванна"]));
  check("фильтры не мутируются", JSON.stringify(full) === fullSnapshot && JSON.stringify(NO_CATALOG_FILTERS) === JSON.stringify({ groups: [], guests: null, amenities: [] }));
}

{
  // Сортировка
  const order = (sort: Parameters<typeof sortCatalog>[1], unavailable: string[] | null = null) => ids(sortCatalog(CATALOG, sort, unavailable));
  check("«Рекомендуемые» — канонический порядок lib/roomOrder", order("recommended") === ids(recommendedOrder(CATALOG)) && order("recommended") === "pano,lux,dlx,std,fam,basic", order("recommended"));
  check("«Сначала дешевле», равная цена — в порядке «Рекомендуемых»", order("price-asc") === "std,basic,pano,dlx,fam,lux", order("price-asc"));
  check("«Сначала дороже», равная цена — в порядке «Рекомендуемых»", order("price-desc") === "lux,dlx,fam,pano,std,basic", order("price-desc"));

  // Наличие проверено: свободные раньше недоступных, внутри — то же правило
  const busy = ["lux", "std"];
  check("наличие: Рекомендуемые", order("recommended", busy) === "pano,dlx,fam,basic,lux,std", order("recommended", busy));
  check("наличие: Сначала дешевле", order("price-asc", busy) === "basic,pano,dlx,fam,std,lux", order("price-asc", busy));
  check("наличие: Сначала дороже", order("price-desc", busy) === "dlx,fam,pano,basic,lux,std", order("price-desc", busy));
  check("наличие: неизвестный id ничего не меняет", order("price-asc", ["ghost"]) === order("price-asc"));
  check("наличие: всё недоступно — порядок правила", order("price-desc", CATALOG.map((r) => r.id)) === order("price-desc"));

  // Когда делить: только даты + проверка успешна
  const state = (status: CatalogAvailability["status"]): CatalogAvailability => ({ status, unavailableRoomIds: ["lux"], withdrawnRoomIds: ["std"] });
  check("делить: без дат — нет", catalogUnavailableIds(false, state("ready")) === null);
  check("делить: проверка идёт — нет", catalogUnavailableIds(true, state("loading")) === null && catalogUnavailableIds(true, state("idle")) === null);
  check("делить: проверка не удалась — нет", catalogUnavailableIds(true, state("error")) === null);
  check("делить: проверено — занятые и снятые", same(catalogUnavailableIds(true, state("ready")) ?? [], ["lux", "std"]));
  check("без деления: сортировка как без дат", order("price-asc", catalogUnavailableIds(true, state("loading"))) === order("price-asc"));

  // Гости фильтра — не наличие: не вместившая категория просто не проходит фильтр
  const fits = applyCatalogFilters(CATALOG, { ...NO_CATALOG_FILTERS, guests: 3 });
  check("гости — не наличие: отфильтрованное сортируется без деления", ids(sortCatalog(fits, "price-asc", null)) === "dlx,fam,lux", ids(sortCatalog(fits, "price-asc", null)));
  check("отфильтрованное: «Рекомендуемые» — тот же относительный порядок", ids(sortCatalog(fits, "recommended", null)) === "lux,dlx,fam");

  check("сортировка не меняет вход", JSON.stringify(CATALOG) === CATALOG_SNAPSHOT && sortCatalog(CATALOG, "recommended", null) !== CATALOG);
  check("фильтр не меняет вход и отдаёт новый массив", applyCatalogFilters(CATALOG, NO_CATALOG_FILTERS) !== CATALOG && JSON.stringify(CATALOG) === CATALOG_SNAPSHOT);
}

function same(actual: readonly unknown[], expected: readonly unknown[]): boolean {
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

// ── 2. Канонический порядок на категориях рабочей базы (копия) ───────────────────────────────

async function realData() {
  const source = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
  if (!fs.existsSync(source)) {
    console.log(`Раздел 2 пропущен: нет базы ${source}`);
    return;
  }
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-catalog-filters-"));
  const copyPath = path.join(workDir, "hotel.db");
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    fs.writeFileSync(copyPath, db.serialize());
  } finally {
    db.close();
  }
  process.env.DATABASE_PATH = copyPath;
  try {
    const { getRooms, getActiveRooms } = await import("@/lib/rooms");
    const all = getRooms();
    const onSale = all.filter((r) => r.isActive);
    sameAsFrozen(`админка: все опубликованные (${all.length})`, all);
    sameAsFrozen(`/booking: в продаже (${onSale.length})`, onSale);
    sameAsFrozen(`главная: getActiveRooms (${getActiveRooms().length})`, getActiveRooms());
    check(
      "главная: первые три совпадают с эталоном",
      ids(recommendedOrder(getActiveRooms()).slice(0, 3)) === ids(frozenRecommended(getActiveRooms()).slice(0, 3))
    );

    // Каталог /rooms — те же категории, что главная: getActiveRooms в порядке sort_order
    const catalog = getActiveRooms();
    const snapshot = JSON.stringify(catalog);
    check("каталог: «Рекомендуемые» без дат = канонический порядок", ids(sortCatalog(catalog, "recommended", null)) === ids(recommendedOrder(catalog)));
    const prices = (rooms: ResolvedRoom[]) => rooms.map((r) => r.pricePerNight);
    const asc = prices(sortCatalog(catalog, "price-asc", null));
    const desc = prices(sortCatalog(catalog, "price-desc", null));
    check("каталог: «Сначала дешевле» не убывает", asc.every((p, i) => i === 0 || asc[i - 1]! <= p), asc);
    check("каталог: «Сначала дороже» не возрастает", desc.every((p, i) => i === 0 || desc[i - 1]! >= p), desc);
    check("каталог: без фильтров видны все", applyCatalogFilters(catalog, NO_CATALOG_FILTERS).length === catalog.length);
    const options = deriveCatalogFilterOptions(catalog);
    check(
      "каталог: выбор группы оставляет ровно её категории",
      options.groups.every((group) => applyCatalogFilters(catalog, { ...NO_CATALOG_FILTERS, groups: [group] }).length === catalog.filter((r) => r.group === group).length)
    );
    check(
      "каталог: каждое удобство фильтра сужает выдачу, но не до нуля",
      options.amenities.every((group) =>
        group.items.every((item) => {
          const n = applyCatalogFilters(catalog, { ...NO_CATALOG_FILTERS, amenities: [item] }).length;
          return n > 0 && n < catalog.length;
        })
      )
    );
    check(
      "каталог: верхняя граница гостей — наибольшая вместимость",
      options.guestsMax === null || options.guestsMax === Math.max(...catalog.map((r) => r.capacity))
    );
    check("каталог: правила не меняют категории", JSON.stringify(catalog) === snapshot);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

realData()
  .then(() => {
    console.log(failures === 0 ? `Порядок и фильтры каталога: все ${total} проверок прошли.` : `Провалов: ${failures} из ${total}.`);
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
