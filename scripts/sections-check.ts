import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { siteConfig } from "@/config/site.config";
import { hasReviews } from "@/lib/reviews";
import { SECTION_DATA_CONDITIONS, getAvailableSections, isSectionAvailable, resolveSections } from "@/lib/siteSections";
import type { SiteSectionConfig, SiteSectionKey } from "@/types";

/**
 * Доступность разделов сайта (lib/siteSections.ts): конфигурация студии (siteConfig.sections) плюс
 * условия по данным. Без базы и сервера.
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
 *    меняется, а сами потребители — нет.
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

console.log("\n6. «Чем заняться» — будущее условие по данным:");
const leisure = (published: number) => ({ ...SECTION_DATA_CONDITIONS, thingsToDo: () => published > 0 });
check("сейчас условия нет — раздел решает только конфиг", SECTION_DATA_CONDITIONS.thingsToDo === undefined && available.includes("thingsToDo"));
check("с условием и без опубликованных мест — раздела нет", !keys(resolveSections(siteConfig.sections, leisure(0))).includes("thingsToDo"));
check("с условием и с опубликованными местами — раздел есть", keys(resolveSections(siteConfig.sections, leisure(3))).includes("thingsToDo"));

if (failures.length > 0) {
  console.log(`\nПРОВАЛ (${failures.length}).`);
  process.exitCode = 1;
} else {
  console.log("\nВсё в порядке.");
}
