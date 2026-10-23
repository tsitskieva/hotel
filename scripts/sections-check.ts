import "./presentation/scratchEnv"; // ПЕРВЫМ: `lib/siteSections` и `lib/leisureAvailability` тянут `@/lib/db`, а он при импорте открывает базу — путь и MEDIA_DIR уходят во временную папку ОС до любого импорта
import { hasLeisurePlaces } from "@/lib/leisureAvailability";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { siteConfig } from "@/config/site.config";
import { hasReviews } from "@/lib/reviews";
import { FOOTER_COLUMNS, HOTEL_GROUP, footerColumns, headerNavigation, isSectionActive } from "@/lib/siteNavigation";
import { SECTION_DATA_CONDITIONS, getAvailableSections, isSectionAvailable, resolveSections } from "@/lib/siteSections";
import type { SiteSectionConfig, SiteSectionKey } from "@/types";

/**
 * Доступность разделов сайта (lib/siteSections.ts): конфигурация студии (siteConfig.sections) плюс
 * условия по данным. Без сервера; условия «Отзывы» и «Чем заняться» читают базу, поэтому скрипт работает на пустой временной
 * базе во временной папке ОС (scripts/presentation/scratchEnv.ts), рабочие базы не открываются.
 *
 *   npm run check:sections
 *
 * Проверяет:
 * 1. реестр: все разделы на месте, ключи и адреса не повторяются, порядок задаёт конфиг;
 * 2. включённый раздел доступен, выключенный (ресторан) — нет;
 * 3. отзывы: включены и есть — доступны; включены, но отзывов нет — нет; выключены — нет;
 * 4. есть ли страница раздела в коде, не влияет: разделы без страницы доступны;
 * 5. один ответ: getAvailableSections(), isSectionAvailable() и resolveSections() согласованы;
 * 6. условие «Чем заняться» подключается одной записью в условиях — список для потребителей
 *    меняется, а сами потребители — нет;
 * 7. раскладка навигации (lib/siteNavigation.ts): шапка — разделы и группа «Отель» на месте первого
 *    доступного своего раздела, без пустой группы; подвал — две колонки прямых ссылок, без пустых;
 *    активный раздел — по адресу и вложенным адресам.
 *
 * Падение — код 1. Обязательна при правке lib/siteSections.ts и siteConfig.sections.
 */

const KEYS: SiteSectionKey[] = ["rooms", "services", "restaurant", "thingsToDo", "about", "reviews", "guests", "contacts"];
const ROUTES: Record<SiteSectionKey, string> = {
  rooms: "/rooms",
  services: "/services",
  restaurant: "/restaurant",
  thingsToDo: "/things-to-do",
  about: "/about",
  reviews: "/reviews",
  guests: "/guests",
  contacts: "/contacts",
};

const failures: string[] = [];
console.log(`База проверки (временная): ${process.env.DATABASE_PATH}`);

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const keys = (sections: { key: SiteSectionKey }[]) => sections.map((s) => s.key);
const all = (enabled = true): SiteSectionConfig[] => siteConfig.sections.map((s) => ({ ...s, enabled }));
const withEnabled = (key: SiteSectionKey, enabled: boolean): SiteSectionConfig[] =>
  siteConfig.sections.map((s) => (s.key === key ? { ...s, enabled } : s));

/** Есть ли страница раздела в app/ — только чтобы показать, что решение от неё не зависит */
function hasPage(route: string): boolean {
  const segment = route.replace(/^\//, "");
  return ["app", path.join("app", "(site)")].some((root) => fs.existsSync(path.join(root, segment, "page.tsx")));
}

console.log("\n1. Реестр разделов:");
const configured = siteConfig.sections;
check(`все ${KEYS.length} разделов, каждый один раз`, isDeepStrictEqual([...keys(configured)].sort(), [...KEYS].sort()), keys(configured).join(", "));
check(
  "адреса разделов — как в структуре сайта, не повторяются",
  configured.every((s) => s.path === ROUTES[s.key]) && new Set(configured.map((s) => s.path)).size === configured.length
);
check("у каждого раздела есть название", configured.every((s) => s.label.trim() !== ""));
check(
  "для PANORAMA предусмотрены все разделы будущей навигации",
  configured.every((s) => s.enabled),
  configured.filter((s) => !s.enabled).map((s) => s.key).join(", ")
);

console.log("\n2. Включённые и выключенные разделы:");
const noConditions = {};
check("включённый раздел без условий доступен", keys(resolveSections(all(), noConditions)).includes("rooms"));
check(
  "ресторан выключен — его нет, остальные на месте и в прежнем порядке",
  isDeepStrictEqual(keys(resolveSections(withEnabled("restaurant", false), noConditions)), KEYS.filter((k) => k !== "restaurant"))
);
check("всё выключено — пустой список", resolveSections(all(false), noConditions).length === 0);
check(
  "в ответе только ключ, адрес и название — без служебного enabled",
  resolveSections(all(), noConditions).every((s) => isDeepStrictEqual(Object.keys(s).sort(), ["key", "label", "path"]))
);

console.log("\n3. Отзывы:");
check("условие отзывов — тот же hasReviews(), что у главной", SECTION_DATA_CONDITIONS.reviews === hasReviews);
const withReviews = { reviews: () => true };
const withoutReviews = { reviews: () => false };
check("включены и есть отзывы — доступны", keys(resolveSections(all(), withReviews)).includes("reviews"));
check("включены, отзывов нет — недоступны", !keys(resolveSections(all(), withoutReviews)).includes("reviews"));
check("выключены, отзывы есть — недоступны", !keys(resolveSections(withEnabled("reviews", false), withReviews)).includes("reviews"));
check(
  "на этом сайте отзывы доступны ровно тогда, когда они есть",
  isSectionAvailable("reviews") === hasReviews(),
  `hasReviews() = ${hasReviews()}`
);

console.log("\n4. Страница раздела в коде не участвует:");
const withoutPage = KEYS.filter((key) => !hasPage(ROUTES[key]));
const available = keys(getAvailableSections());
check(
  `разделы без страницы доступны (${withoutPage.join(", ")})`,
  withoutPage.length > 0 && withoutPage.filter((k) => k !== "reviews").every((k) => available.includes(k)),
  `доступны: ${available.join(", ")}`
);
check("«Об отеле», «Гостям», «Контакты» доступны до появления своих страниц", ["about", "guests", "contacts"].every((k) => available.includes(k as SiteSectionKey)));
const source = fs.readFileSync(path.join("lib", "siteSections.ts"), "utf-8");
check("модуль доступности не обращается к файлам", !/from "node:fs"|from "fs"|existsSync|readdir/.test(source));

console.log("\n5. Один ответ:");
check(
  "getAvailableSections() = resolveSections(конфиг, условия)",
  isDeepStrictEqual(getAvailableSections(), resolveSections(siteConfig.sections, SECTION_DATA_CONDITIONS))
);
check("isSectionAvailable() согласован со списком", KEYS.every((k) => isSectionAvailable(k) === available.includes(k)));

console.log("\n6. «Чем заняться» — условие по данным:");
const leisure = (published: number) => ({ ...SECTION_DATA_CONDITIONS, thingsToDo: () => published > 0 });
check("условие подключено (есть места в каталоге) — раздел доступен", SECTION_DATA_CONDITIONS.thingsToDo === hasLeisurePlaces && hasLeisurePlaces() && available.includes("thingsToDo"));
check("с условием и без опубликованных мест — раздела нет", !keys(resolveSections(siteConfig.sections, leisure(0))).includes("thingsToDo"));
check("с условием и с опубликованными местами — раздел есть", keys(resolveSections(siteConfig.sections, leisure(3))).includes("thingsToDo"));

console.log("\n7. Раскладка навигации:");
const shape = (entries: ReturnType<typeof headerNavigation>) =>
  entries.map((e) => (e.kind === "link" ? e.section.key : `${e.label}[${e.sections.map((s) => s.key).join(",")}]`)).join(" ");
const allAvailable = resolveSections(all(), { reviews: () => true });
check(
  "шапка: Номера · Услуги · Ресторан · Чем заняться · Отель[Об отеле, Гостям] · Контакты (отзывы в шапку не входят — HEADER_HIDDEN)",
  shape(headerNavigation(allAvailable, "Отель")) === "rooms services restaurant thingsToDo Отель[about,guests] contacts",
  shape(headerNavigation(allAvailable, "Отель"))
);
check(
  "ресторан выключен — в шапке его нет, остальное на месте",
  shape(headerNavigation(resolveSections(withEnabled("restaurant", false), { reviews: () => true }), "Отель")) ===
    "rooms services thingsToDo Отель[about,guests] contacts"
);
check(
  "отзывов нет — «Отель» без них",
  shape(headerNavigation(resolveSections(all(), { reviews: () => false }), "Отель")) ===
    "rooms services restaurant thingsToDo Отель[about,guests] contacts"
);
const noHotel = siteConfig.sections.map((s) => (HOTEL_GROUP.includes(s.key) ? { ...s, enabled: false } : s));
check(
  "ни одного раздела группы — «Отеля» нет вовсе",
  shape(headerNavigation(resolveSections(noHotel, noConditions), "Отель")) === "rooms services restaurant thingsToDo contacts"
);
const onlyGuests = siteConfig.sections.map((s) => (s.key === "about" || s.key === "reviews" ? { ...s, enabled: false } : s));
check(
  "в группе один раздел — группа остаётся с ним, на своём месте",
  shape(headerNavigation(resolveSections(onlyGuests, noConditions), "Отель")) === "rooms services restaurant thingsToDo Отель[guests] contacts"
);
check(
  "подвал: две колонки прямых ссылок, без группы",
  isDeepStrictEqual(
    footerColumns(allAvailable).map((c) => keys(c)),
    FOOTER_COLUMNS.map((c) => [...c])
  )
);
check(
  "подвал без ресторана и отзывов — пропуски без пустых мест",
  isDeepStrictEqual(
    footerColumns(resolveSections(withEnabled("restaurant", false), { reviews: () => false })).map((c) => keys(c)),
    [["rooms", "services", "thingsToDo"], ["about", "guests", "contacts"]]
  )
);
const firstColumnOff = siteConfig.sections.map((s) => (FOOTER_COLUMNS[0].includes(s.key) ? { ...s, enabled: false } : s));
check("пустая колонка подвала выпадает", footerColumns(resolveSections(firstColumnOff, noConditions)).length === 1);
check(
  "активный раздел — по адресу и вложенным адресам, без ложных совпадений",
  isSectionActive("/rooms", "/rooms") && isSectionActive("/rooms/standard", "/rooms") && !isSectionActive("/rooms-catalog", "/rooms") && !isSectionActive("/", "/rooms")
);

if (failures.length > 0) {
  console.log(`\nПРОВАЛ (${failures.length}).`);
  process.exitCode = 1;
} else {
  console.log("\nВсё в порядке.");
}
