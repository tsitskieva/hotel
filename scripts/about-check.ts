import fs from "node:fs";
import path from "node:path";
import { siteConfig } from "@/config/site.config";
import { leisureSeed } from "@/config/things-to-do.seed";
import { GALLERY_GRID_CLASS, galleryTiles } from "@/components/about/galleryLayout";
import {
  DISTANCES_MAX,
  FACTS_MAX,
  GALLERY_MAX,
  GALLERY_MIN,
  GALLERY_PREVIEW,
  HIGHLIGHTS_MAX,
  LOCATION_ANCHOR,
  buildAboutView,
  resolveExtras,
  resolveFacts,
  resolveGallery,
  resolveIntro,
  resolveLocation,
  resolveRooms,
  resolveSocialProof,
  spellMinutes,
  type AboutViewInput,
} from "@/lib/aboutPage";
import { hotelMapUrl } from "@/lib/hotelContactLinks";
import { formatLeisureFact, seedFactToRecord } from "@/lib/leisureFields";
import { restaurantConfig } from "@/config/restaurant.config";
import { buildRestaurantSummary } from "@/lib/restaurantPage";
import { REVIEWS_SECTION_ID } from "@/lib/reviews";
import { bindShortWords } from "@/components/landing/typography";
import type { AboutPageExtra, AboutPageFactRef, AboutPageOwnExtra, ImageAsset } from "@/types";

/**
 * Страница /about (lib/aboutPage.ts, components/about/*, раскладка галереи, слои карты и общий просмотр
 * фото). Без базы и сервера.
 *
 *   npm run check:about
 *
 * Структура страницы: Hero → «О Панораме» → факты → номера → галерея → «Больше, чем проживание» →
 * расположение → рейтинг → финальный переход. Проверяет:
 * 1. демо-страница: блок «О Панораме», четыре утверждённых факта (2019, 42, 24/7, «В центре» — 7 минут до главной площади), блок номеров, галерея
 *    (полный набор шире пяти видимых кадров), карточки со ссылками, расположение, рейтинг с кнопкой отзывов;
 * 2. «О Панораме» — неполные данные, кнопка «Где мы находимся →» к расположению (есть секция — есть кнопка, нет — нет),
 *    плавная прокрутка с учётом шапки и prefers-reduced-motion;
 * 3. факты — единственный источник у общих фактов (год, число номеров — главная; расстояние — ориентир, его же видит
 *    блок расположения и карточка главной), утверждённое значение 24/7, пропуск отсутствующих, предел четырёх, равные
 *    позиции без пустых ячеек (4 в строке на desktop, 2×2 на mobile);
 * 4. блок номеров;
 * 5. галерея — границы 3/4/5/6/30/31, видимо не больше пяти, превью — начало полного набора, кнопка
 *    «Смотреть все фото» только когда есть что открывать;
 * 6. раскладка видимых кадров — на 4 и 5 кадров сетка 12×2 замощена целиком, мобильная без одиночной плитки;
 * 7. «Больше, чем проживание» — неполные карточки, ссылки из системного определения раздела (`siteConfig.sections`)
 *    показываются, пока раздел доступен; страницы разделов пока не обязаны существовать (до 404 — решение владельца);
 * 8. расположение — без точки, без ключа, без ссылки, без адреса, лимит ориентиров, якорь;
 * 9. рейтинг — без данных секции нет, «на основе N отзывов» только при числе, пять декоративных звёзд, кнопка «Читать
 *    отзывы» на реальный id секции главной, без обрамляющих линий, ссылка на площадку только при адресе;
 * 10. слои карты и общий просмотр: карта изолирована ниже шапки, просмотр выше шапки, прежние вызовы
 *     просмотра совместимы, лента миниатюр прокручивается;
 * 11. исходники и материалы: порядок секций, Hero 50/50 без карточки, единый шаг отступов, нет реестра маршрутов,
 *     кадры на диске, alt заполнены, чужой вывески нет, видимые кадры не повторяют другие секции.
 *
 * Падение — код 1. Обязательна при правке lib/aboutPage.ts, components/about/**, siteConfig.aboutPage,
 * components/rooms/RoomLightbox.tsx и components/map/yandexLeaflet.ts.
 */

const failures: string[] = [];

/** Справка без вердикта: то, что должен знать читатель отчёта, но что не является ожиданием проверки */
function info(text: string): void {
  console.log(`  i ${text}`);
}

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const read = (file: string) => fs.readFileSync(file, "utf8");
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const img = (n: number): ImageAsset => ({ src: `/images/test/${n}.png`, alt: `Кадр ${n}` });
const images = (count: number): ImageAsset[] => Array.from({ length: count }, (_, i) => img(i + 1));

/** Есть ли в app/ страница по адресу: корень или группа (site) */
function pageExists(href: string): boolean {
  const segment = href.replace(/^\//, "").replace(/[?#].*$/, "");
  return ["app", path.join("app", "(site)")].some((root) => fs.existsSync(path.join(root, segment, "page.tsx")));
}

const contactsFull = {
  address: { postalCode: "", city: "", street: "ул. Тестовая, 1", district: "Центр" },
  coordinates: { lat: 45, lng: 41 },
  yandexPlaceUrl: null,
};
const input: AboutViewInput = {
  page: siteConfig.aboutPage,
  aboutFacts: siteConfig.about.facts,
  distances: siteConfig.location.distances,
  reviews: siteConfig.reviewsShowcase,
  contacts: contactsFull,
  // Как отдаёт getAvailableSections(): все разделы конфига включены
  sections: siteConfig.sections.filter((section) => section.enabled).map(({ key, path }) => ({ key, path })),
  hasReviewsSection: true,
  // Как отдаёт getRestaurantSummary() (lib/restaurant.ts), но без базы: слова и фото — конфиг ресторана, адрес — раздел
  restaurant: { ...buildRestaurantSummary(restaurantConfig, ""), image: restaurantConfig.card.image ?? null, href: siteConfig.sections.find((section) => section.key === "restaurant")!.path },
  mapUrl: hotelMapUrl(contactsFull),
  tilesApiKey: "key",
  mapZoom: siteConfig.location.mapZoom,
};

console.log("\n1. Демо-страница:");
const demo = buildAboutView(input);
check("«О Панораме»: два абзаца и кнопка «Где мы находимся»", demo.intro?.paragraphs.length === 2 && demo.intro.locationLinkLabel === "Где мы находимся");
check("блок номеров ведёт на /rooms", demo.rooms?.link.href === "/rooms");
check("четыре утверждённых факта по порядку: 2019 / 42 / 24/7 / «В центре» — 7 минут до главной площади", JSON.stringify(demo.facts.map((f) => [f.value, f.caption])) === JSON.stringify([["2019", "год открытия"], ["42", "номера"], ["24/7", "стойка регистрации"], ["В центре", "7 минут до главной площади"]]), JSON.stringify(demo.facts));
check("галерея: полный набор шире пяти видимых кадров", demo.gallery !== null && demo.gallery.all.length > GALLERY_PREVIEW && demo.gallery.preview.length === GALLERY_PREVIEW && demo.gallery.hasMore, `${demo.gallery?.all.length}/${demo.gallery?.preview.length}`);
check("карточки: «Ресторан» → /restaurant, «Чем заняться» → /things-to-do (адреса из siteConfig.sections)", JSON.stringify(demo.extras.map((e) => [e.title, e.link?.href, e.link?.label])) === JSON.stringify([["Ресторан", siteConfig.sections.find((x) => x.key === "restaurant")!.path, "Подробнее о ресторане"], ["Чем заняться", siteConfig.sections.find((x) => x.key === "thingsToDo")!.path, "Смотреть идеи"]]) && demo.extras[0]!.link!.href === "/restaurant" && demo.extras[1]!.link!.href === "/things-to-do", JSON.stringify(demo.extras.map((e) => e.link)));
check("расположение с картой, адресом и 3 ориентирами", Boolean(demo.location?.map) && Boolean(demo.location?.address) && demo.location?.distances.length === DISTANCES_MAX);
check("рейтинг, число, дата и темы — из reviewsShowcase (единый источник)", demo.socialProof?.rating?.value === siteConfig.reviewsShowcase.aggregateRating?.value && demo.socialProof?.rating?.count === siteConfig.reviewsShowcase.aggregateRating?.count && demo.socialProof?.rating?.asOf === siteConfig.reviewsShowcase.aggregateRating?.asOf && demo.socialProof?.highlights.length === HIGHLIGHTS_MAX);
check("рейтинг на /about называет площадку из тех же данных, что главная («на Яндекс Картах»)", demo.socialProof?.rating?.source === siteConfig.reviewsShowcase.aggregateRating?.source && demo.socialProof?.rating?.source === "на Яндекс Картах");
check("кнопка отзывов ведёт на /#reviews", demo.socialProof?.reviewsHref === "/#reviews");
check("ссылка на отзывы отеля на площадке (allReviews) настроена — /about выводит её тем же читателем, адрес общий с главной", demo.socialProof?.sourceLink?.url === siteConfig.reviewsShowcase.allReviews?.url && demo.socialProof?.sourceLink?.url === "https://yandex.ru/maps/-/CXB~4R-K");
info("страницы /restaurant, /things-to-do и /contacts есть; сами они не проверяются этим скриптом, только ссылки на них");

console.log("\n2. «О Панораме» и кнопка «Где мы находимся»:");
const introPage = siteConfig.aboutPage.intro;
check("без заголовка, абзацев или фото блока нет", resolveIntro({ ...introPage, heading: " " }, true) === null && resolveIntro({ ...introPage, paragraphs: ["", " "] }, true) === null && resolveIntro({ ...introPage, image: { src: "/x.png", alt: "" } }, true) === null);
check("пустые абзацы отбрасываются, остальные остаются", resolveIntro({ ...introPage, paragraphs: ["а", " ", "б"] }, true)?.paragraphs.join() === "а,б");
check("секция расположения есть — кнопка есть", resolveIntro(introPage, true)?.locationLinkLabel === "Где мы находимся");
check("секции расположения нет — кнопки нет", resolveIntro(introPage, false)?.locationLinkLabel === null);
check("совсем нечего показывать в расположении — «О Панораме» без кнопки", buildAboutView({
  ...input,
  page: { ...input.page, location: { heading: "Где", text: " " } },
  contacts: { ...contactsFull, address: { ...contactsFull.address, street: "" }, coordinates: null },
  distances: [],
  mapUrl: null,
}).intro?.locationLinkLabel === null);
const anchorSource = read("components/about/AboutAnchorButton.tsx");
const locationSource = read("components/about/AboutLocation.tsx");
check("цель одна: id секции расположения = targetId кнопки, адрес якоря строится из него", LOCATION_ANCHOR === "about-location" && locationSource.includes("id={LOCATION_ANCHOR}") && read("components/about/AboutIntro.tsx").includes("targetId={LOCATION_ANCHOR}") && anchorSource.includes("`#${targetId}`"));
check("кнопка контурная (того же вида, что «Построить маршрут»): Button variant=\"outline\" со стрелкой", /variant="outline"/.test(anchorSource) && /variant="outline"/.test(locationSource) && anchorSource.includes("→"));
check("прокрутка плавная, а при prefers-reduced-motion — мгновенная (instant: глобальный scroll-behavior: smooth безусловный, auto оставил бы плавность)", /prefers-reduced-motion: reduce/.test(anchorSource) && /behavior: reduced \? "instant" : "smooth"/.test(anchorSource) && /scrollIntoView\(/.test(anchorSource));
check("без JavaScript остаётся обычная ссылка-якорь; фокус уходит на заголовок секции программно", /event\.preventDefault\(\)/.test(anchorSource) && /focus\(\{ preventScroll: true \}\)/.test(anchorSource) && /tabIndex=\{-1\}/.test(locationSource));
check("шапку учитывает глобальный scroll-padding-top у html, а секция не удваивает его: только scroll-mt-4", /scroll-padding-top: var\(--header-height\)/.test(read("app/globals.css")) && /scroll-mt-4/.test(locationSource) && !/scroll-mt-\[/.test(locationSource));

console.log("\n3. Факты:");
const aboutFacts = [
  { value: "2019", label: "год открытия" },
  { value: "42", label: "номера" },
  { value: "5 минут", label: "до центра города" },
];
const dist = [
  { label: "Главная площадь", time: "7 мин", mode: "пешком", icon: "walk" as const },
  { label: "Аэропорт", time: "25 мин", mode: "на машине", icon: "plane" as const },
];
const yearRef: AboutPageFactRef = { from: "about", label: "год открытия", icon: "calendar" };
const roomsRef: AboutPageFactRef = { from: "about", label: "номера", icon: "bed" };
const deskRef: AboutPageFactRef = { from: "fixed", value: "24/7", caption: "стойка регистрации", icon: "bell" };
const squareRef: AboutPageFactRef = { from: "distance", label: "Главная площадь", icon: "pin", value: "В центре", caption: "{time} до главной площади" };
const squarePlain: AboutPageFactRef = { from: "distance", label: "Главная площадь", icon: "pin" };
check("год и число номеров — значение и подпись из главной", (() => {
  const [year, rooms] = resolveFacts([yearRef, roomsRef], aboutFacts, dist);
  return year?.value === "2019" && year.caption === "год открытия" && year.icon === "calendar" && rooms?.value === "42" && rooms.caption === "номера" && rooms.icon === "bed";
})());
check("расстояние — слово «В центре» из конфига страницы, время из ориентира словами («7 минут»), значок — метка карты", (() => {
  const f = resolveFacts([squareRef], aboutFacts, dist)[0];
  return f?.value === "В центре" && f.caption === "7 минут до главной площади" && f.icon === "pin";
})());
check("время подставляется из источника: изменилось в ориентире — изменилось в факте (без копии в конфиге страницы)", resolveFacts([squareRef], aboutFacts, [{ ...dist[0]!, time: "12 мин" }])[0]?.caption === "12 минут до главной площади");
check("склонение минут: 1 минута, 2 минуты, 5 минут, 7 минут, 11 минут, 21 минута; не «N мин» — без изменений", [["1 мин", "1 минута"], ["2 мин", "2 минуты"], ["5 мин", "5 минут"], ["7 мин", "7 минут"], ["11 мин", "11 минут"], ["21 мин", "21 минута"], ["7 минут", "7 минут"], ["рядом", "рядом"]].every(([from, to]) => spellMinutes(from!) === to));
check("без своих значения и подписи — время, название и способ ориентира", (() => { const f = resolveFacts([squarePlain], aboutFacts, dist)[0]; return f?.value === "7 мин" && f.caption === "Главная площадь, пешком"; })());
check("24/7 — утверждённое значение конфига со своим значком", (() => {
  const f = resolveFacts([deskRef], aboutFacts, dist)[0];
  return f?.value === "24/7" && f.caption === "стойка регистрации" && f.icon === "bell";
})());
check("название ориентира не подменяется («до центра» не появляется)", !resolveFacts([squarePlain], aboutFacts, dist).some((f) => /центр/i.test(f.caption)) && demo.facts.every((f) => !/центра/i.test(f.caption)));
check("отсутствующий источник пропускается, пустых ячеек нет", resolveFacts([{ from: "about", label: "нет такой", icon: "calendar" }, { from: "distance", label: "Нет такого", icon: "pin" }, { from: "fixed", value: " ", caption: "х", icon: "bell" }, squarePlain], aboutFacts, dist).length === 1);
check("нет общих источников — остаётся только утверждённое значение", resolveFacts([yearRef, roomsRef, squarePlain, deskRef], undefined, []).map((f) => f.value).join() === "24/7");
const many: AboutPageFactRef[] = Array.from({ length: 6 }, (_, i) => ({ from: "distance", label: `О${i}`, icon: "pin" }));
const manyDist = many.map((m, i) => ({ label: (m as { label: string }).label, time: `${i} мин`, mode: "пешком", icon: "walk" as const }));
check(`не больше ${FACTS_MAX}`, resolveFacts(many, undefined, manyDist).length === FACTS_MAX);
const sharedRooms = siteConfig.about.facts?.find((f) => f.label === "номера");
const sharedSquare = siteConfig.location.distances.find((d) => d.label === "Главная площадь");
const nearbySquare = leisureSeed.places.find((p) => p.id === "main-square");
const nearbyFact = nearbySquare?.facts?.[0];
const nearbyText = nearbyFact ? formatLeisureFact(seedFactToRecord(nearbyFact)) : "";
check("единый источник числа номеров: главная и полоса фактов читают один объект со значением 42", sharedRooms?.value === "42" && demo.facts[1]!.value === sharedRooms.value);
check("единый источник расстояния: список ориентиров (и блок расположения), карточка «рядом с отелем» и полоса фактов — 7 минут пешком", sharedSquare?.time === "7 мин" && sharedSquare.mode === "пешком" && demo.facts[3]!.caption === `${spellMinutes(sharedSquare.time)} до главной площади` && nearbyText === "7 мин пешком" && demo.location?.distances[0]?.time === sharedSquare.time, `${sharedSquare?.time} / ${nearbyText}`);
check("остальные ориентиры не менялись: деловой центр 10 мин, вокзал 15 мин, аэропорт 25 мин", ["Деловой центр:10 мин", "Железнодорожный вокзал:15 мин", "Аэропорт:25 мин"].every((pair) => { const [label, time] = pair.split(":"); return siteConfig.location.distances.find((d) => d.label === label)?.time === time; }));
check("в конфиге страницы утверждённое значение без общего источника одно — 24/7", siteConfig.aboutPage.facts.filter((ref) => ref.from === "fixed").length === 1 && siteConfig.aboutPage.facts.some((ref) => ref.from === "fixed" && ref.value === "24/7"));
check("общие факты в конфиге страницы — только ссылки: ни цифр расстояния, ни года, ни числа номеров (у расстояния только слово «В центре» и шаблон {time})", siteConfig.aboutPage.facts.filter((ref) => ref.from !== "fixed").every((ref) => !/\d/.test(JSON.stringify(ref).replace(/"icon":"[a-z]+"/, ""))) && siteConfig.aboutPage.facts.filter((ref) => ref.from === "about").every((ref) => !("value" in ref)));
check("иконки по порядку: календарь → кровать → звонок стойки → метка карты", siteConfig.aboutPage.facts.map((ref) => ref.icon).join() === "calendar,bed,bell,pin" && demo.facts.map((f) => f.icon).join() === "calendar,bed,bell,pin");
const factsSource = read("components/about/AboutFacts.tsx");
check("четыре факта — ровно четыре равные позиции в строке на lg+ и сетка 2×2 ниже", /4: "grid-cols-2 lg:grid-cols-4/.test(factsSource));
const iconsSource = read("components/about/AboutIcons.tsx");
check("значки: календарь и звонок добавлены в систему (сетка 24, линия 1.5), кровать и метка — готовые системные; бегущего человека нет", /export function CalendarIcon/.test(iconsSource) && /export function ConciergeBellIcon/.test(iconsSource) && /BedIcon/.test(factsSource) && /PinIcon/.test(factsSource) && !/distanceIcons|ClockIcon|walk/i.test(factsSource.replace(/\/\*[\s\S]*?\*\//g, "")));
check("одинаковая толщина линий: системные значки на сетке 16 получают линию 1, значки на сетке 24 — 1.5 (1/16 = 1.5/24)", (factsSource.match(/strokeWidth=\{1\}/g) ?? []).length === 2 && /strokeWidth: 1\.5/.test(iconsSource) && /viewBox: "0 0 24 24"/.test(iconsSource) && /strokeWidth: 1\.7/.test(read("components/rooms/RoomIcons.tsx")) && /strokeWidth: 1\.7/.test(read("components/landing/LocationIcons.tsx")));
check("один размер и один акцентный цвет у всех значков; значок слева от текстовой группы", (factsSource.match(/className="h-6 w-6 shrink-0 text-accent-deep md:h-7 md:w-7"/g) ?? []).length === 1 && /<FactIcon[\s\S]*<div className="min-w-0">/.test(factsSource) && (factsSource.match(/text-accent/g) ?? []).length === 1);
check("полоса на слегка отличающемся тёплом фоне, общий контейнер", /bg-accent-soft\/45/.test(factsSource) && /rounded-2xl/.test(factsSource));
check("значение крупное, подпись под ним; подпись с заглавной буквы только в показе; «В центре» не ломает колонку (неразрывный пробел)", /font-heading text-xl[^"]*md:text-2xl/.test(factsSource) && /first-letter:uppercase/.test(factsSource) && (factsSource.match(/bindShortWords\(/g) ?? []).length === 2 && bindShortWords("В центре") === "В\u00A0центре");
check("разделители: между колонками на lg+, на mobile 2×2 — между колонками и между строками; внешних линий по краю нет", /\[&>li:nth-child\(even\)\]:border-l/.test(factsSource) && /\[&>li:nth-child\(n\+3\)\]:border-t/.test(factsSource) && /lg:\[&>li:nth-child\(n\+3\)\]:border-t-0/.test(factsSource) && /lg:\[&>li\+li\]:border-l/.test(factsSource) && !/\bborder\b(?!-)|border-y|border-x|ring-|divide-/.test(factsSource.replace(/\/\*[\s\S]*?\*\//g, "")));
check("одинаковые отступы ячеек: padding задан на ячейке, а не зазорами сетки (разделители ровно между ячейками)", /px-3\.5 py-3\.5 md:gap-3\.5 md:px-6 md:py-5/.test(factsSource) && !/gap-x-|gap-y-/.test(factsSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/md:gap-3\.5|gap-3/g, "")));

console.log("\n4. Блок номеров:");
const roomsPage = siteConfig.aboutPage.rooms;
check("полный блок показывается", resolveRooms(roomsPage) !== null);
check("без ссылки, текста, заголовка или фото блока нет", resolveRooms({ ...roomsPage, link: { label: "Номера", href: " " } }) === null && resolveRooms({ ...roomsPage, text: "" }) === null && resolveRooms({ ...roomsPage, heading: "" }) === null && resolveRooms({ ...roomsPage, image: { src: "/x.png", alt: "" } }) === null);
check("текст — в разметке раньше фото (фото слева — только order на lg+)", (() => {
  const source = read("components/about/AboutRooms.tsx");
  return source.indexOf("<Reveal className=\"min-w-0 lg:order-2\">") < source.indexOf("<CoverImage") && source.includes("lg:order-1");
})());

console.log("\n5. Галерея:");
check("3 кадра — секции нет", resolveGallery(images(3)) === null);
check("4 кадра — все видны, кнопки «все фото» нет", (() => { const g = resolveGallery(images(4)); return g?.preview.length === 4 && g.all.length === 4 && !g.hasMore; })());
check("5 кадров — все видны, кнопки нет", (() => { const g = resolveGallery(images(5)); return g?.preview.length === 5 && !g.hasMore; })());
check("6 кадров — видно пять, шестой только в просмотре, кнопка есть", (() => { const g = resolveGallery(images(6)); return g?.preview.length === 5 && g.all.length === 6 && g.hasMore; })());
check(`${GALLERY_MAX} кадров — все в просмотре, ${GALLERY_MAX + 1}-й обрезается`, resolveGallery(images(GALLERY_MAX))?.all.length === GALLERY_MAX && resolveGallery(images(GALLERY_MAX + 1))?.all.length === GALLERY_MAX);
check("на странице не больше пяти кадров при любом размере набора", [4, 5, 6, 7, 12, 30, 31].every((n) => (resolveGallery(images(n))?.preview.length ?? 0) <= GALLERY_PREVIEW));
check("видимые кадры — начало полного набора, порядок сохраняется", (() => { const g = resolveGallery(images(9))!; return g.preview.every((p, i) => p === g.all[i]); })());
check("повторы по адресу отбрасываются: 4 разных + повторы = 4", resolveGallery([...images(4), img(1), img(2)])?.all.length === 4);
check("3 разных + повторы — секции нет", resolveGallery([...images(3), img(1), img(2)]) === null);
check("кадр без alt отбрасывается", resolveGallery([...images(4), { src: "/x.png", alt: " " }])?.all.length === 4);

console.log("\n6. Раскладка видимых кадров:");
for (const count of [GALLERY_MIN, GALLERY_PREVIEW]) {
  const tiles = galleryTiles(count);
  // Сетка md+: 12 колонок × 2 строки = 24 ячейки; площадь плитки = col-span × row-span (по умолчанию 1)
  const area = tiles.reduce((sum, t) => sum + Number(/md:col-span-(\d+)/.exec(t.className)?.[1] ?? 0) * Number(/md:row-span-(\d+)/.exec(t.className)?.[1] ?? 1), 0);
  // Мобильная сетка из двух колонок: сумма колонок плиток чётна, первая плитка — во всю ширину
  const cols = tiles.map((t) => Number(/(?:^| )col-span-(\d)/.exec(t.className)?.[1] ?? 0));
  const mobileOk = cols[0] === 2 && cols.every((c) => c === 1 || c === 2) && cols.reduce((a, b) => a + b, 0) % 2 === 0;
  check(`${count} кадров: плиток ровно ${count}, сетка 12×2 замощена целиком (24 ячейки), мобильная без одиночной плитки`, tiles.length === count && area === 24 && mobileOk && tiles.every((t) => t.sizes.length > 0), `area=${area} mobile=${cols}`);
  check(`${count} кадров: первая плитка главная — две строки на md+`, /md:row-span-2/.test(tiles[0]!.className) && tiles.slice(1).every((t) => !/row-span/.test(t.className)));
}
check("вне 4–5 кадров раскладки нет", galleryTiles(3).length === 0 && galleryTiles(6).length === 0);
check("строка заголовка галереи переносится: «Смотреть все фото» не выталкивает страницу на узком экране", /flex flex-wrap items-end justify-between/.test(read("components/about/AboutGallery.tsx")) && /ml-auto/.test(read("components/about/AboutGallery.tsx")));
check("мозаика — один блок фиксированной пропорции на md+ (не пять огромных фото)", /md:aspect-\[2\.6\/1\]/.test(GALLERY_GRID_CLASS) && /md:grid-rows-2/.test(GALLERY_GRID_CLASS));

console.log("\n7. «Больше, чем проживание»:");
const extra = (title: string, teaser: string, rest: Partial<AboutPageOwnExtra> = {}): AboutPageExtra => ({ title, teaser, ...rest });
const sectionPaths = input.sections;
check("карточка без названия или teaser отбрасывается", resolveExtras([extra("", "т"), extra("н", " "), extra("Ок", "т")], sectionPaths).length === 1);
check("пусто — секции нет", resolveExtras([], sectionPaths).length === 0);
check("карточка без фото остаётся без пустого image; фото без alt не показывается", resolveExtras([extra("Ок", "т")], sectionPaths)[0]?.image === undefined && resolveExtras([extra("Ок", "т", { image: { src: "/x.png", alt: "" } })], sectionPaths)[0]?.image === undefined);
check("ссылка берётся из системного определения раздела: адрес — path раздела, не из конфига страницы", resolveExtras([extra("Ок", "т", { link: { sectionKey: "restaurant", label: "Подробнее" } })], [{ key: "restaurant", path: "/rest-test" }])[0]?.link?.href === "/rest-test");
check("раздел недоступен (выключен студией) — карточка без кнопки", resolveExtras([extra("Ок", "т", { link: { sectionKey: "restaurant", label: "Подробнее" } })], sectionPaths.filter((s) => s.key !== "restaurant"))[0]?.link === undefined);
check("ссылка без подписи или с пустым адресом раздела отбрасывается", resolveExtras([extra("Ок", "т", { link: { sectionKey: "restaurant", label: " " } })], sectionPaths)[0]?.link === undefined && resolveExtras([extra("Ок", "т", { link: { sectionKey: "restaurant", label: "П" } })], [{ key: "restaurant", path: " " }])[0]?.link === undefined);
check("наличие страницы раздела в коде не проверяется (так решил владелец): ссылка есть при любом наличии файла", resolveExtras([extra("Ок", "т", { link: { sectionKey: "thingsToDo", label: "Смотреть идеи" } })], sectionPaths)[0]?.link?.href === "/things-to-do");
check("в конфиге карточек нет редактируемых адресов — только ключ раздела и подпись", siteConfig.aboutPage.extras.items.every((item) => !("link" in item) || !item.link || (Object.keys(item.link).sort().join() === "label,sectionKey")) && !/"href"/.test(JSON.stringify(siteConfig.aboutPage.extras)));
const secondExtra = siteConfig.aboutPage.extras.items[1];
check("тексты карточек — как утверждены (ресторан — в своём источнике, `card` конфига ресторана)", restaurantConfig.card.teaser === "Светлый зал отеля для спокойных завтраков и встреч в течение дня." && restaurantConfig.card.title === "Ресторан" && restaurantConfig.card.linkLabel === "Подробнее о ресторане" && restaurantConfig.card.image?.src === "/images/rooms/shared/breakfast-area.png" && restaurantConfig.card.image?.alt === "Светлый зал отеля со столиками и мягкими креслами" && Boolean(secondExtra && "teaser" in secondExtra && secondExtra.teaser === "Места рядом с отелем, прогулки по городу, идеи для свободного времени."));
// Единый источник карточки ресторана: в конфиге /about только ссылка на источник, копии слов и фото нет
const siteConfigSource = stripComments(read("config/site.config.ts"));
check("карточка ресторана — ссылка на источник (`{ source: \"restaurant\" }`), копии слов, фото и адреса в конфиге /about нет", JSON.stringify(siteConfig.aboutPage.extras.items[0]) === JSON.stringify({ source: "restaurant" }) && !siteConfigSource.includes("Светлый зал отеля для спокойных завтраков") && !siteConfigSource.includes("Подробнее о ресторане"));
const restaurantCard = input.restaurant!;
const resolvedCards = resolveExtras(siteConfig.aboutPage.extras.items, sectionPaths, restaurantCard);
check("карточка ресторана: слова, фото, подпись кнопки — из источника ресторана; адрес — из системного определения раздела", resolvedCards[0]?.title === restaurantConfig.card.title && resolvedCards[0]?.teaser === restaurantConfig.card.teaser && resolvedCards[0]?.image?.src === restaurantConfig.card.image?.src && resolvedCards[0]?.link?.label === restaurantConfig.card.linkLabel && resolvedCards[0]?.link?.href === sectionPaths.find((s) => s.key === "restaurant")!.path);
check("раздел «Ресторан» выключен (источник отдаёт null) — карточка исчезает целиком, не остаётся без кнопки; карточка «Чем заняться» и порядок не меняются", (() => {
  const without = resolveExtras(siteConfig.aboutPage.extras.items, sectionPaths.filter((s) => s.key !== "restaurant"), null);
  return without.length === resolvedCards.length - 1 && without[0]?.title === "Чем заняться" && JSON.stringify(without[0]) === JSON.stringify(resolvedCards[1]);
})());
check("часов и телефона в карточке ресторана нет (только слова, фото и ссылка)", Object.keys(resolvedCards[0]!).sort().join() === "image,link,teaser,title" && !/\d{1,2}[:.]\d{2}|\+7|tel:/.test(JSON.stringify(resolvedCards[0])));
const extrasSource = stripComments(read("components/about/AboutExtras.tsx"));
check("вложенных ссылок нет: единственная ссылка карточки — её кнопка, карточка целиком не ссылка", (extrasSource.match(/<Button\b/g) ?? []).length === 1 && !/<Link\b|<a\b/.test(extrasSource) && !/<article[^>]*href/.test(extrasSource));
check("карточка: тонкая граница, небольшое скругление, светлая подложка; с xl фото 45% слева без отступов, справа контент", /rounded-xl border border-foreground\/10 bg-card\/60/.test(extrasSource) && /xl:flex-row/.test(extrasSource) && /xl:w-\[45%\]/.test(extrasSource) && /xl:aspect-auto/.test(extrasSource) && !/<div className="relative[^"]*\bp-\d/.test(extrasSource));
check("две карточки рядом с md, на мобильном друг под другом (фото над текстом)", /md:grid-cols-2/.test(extrasSource) && /grid-cols-1/.test(extrasSource) && /flex h-full flex-col/.test(extrasSource));

console.log("\n8. Расположение:");
check("нет координат — карты нет, текст и адрес остаются", (() => {
  const view = resolveLocation({ ...input, contacts: { ...contactsFull, coordinates: null } });
  return view !== null && view.map === null && view.text !== "" && view.address !== null;
})());
check("нет ключа тайлов — карты нет (пустой плашки нет)", resolveLocation({ ...input, tilesApiKey: "  " })?.map === null);
check("есть точка и ключ — карта с центром и масштабом из конфига", (() => {
  const map = resolveLocation(input)?.map;
  return map?.center.lat === 45 && map.apiKey === "key" && map.zoom === siteConfig.location.mapZoom;
})());
check("нет ссылки на карту — нет кнопки маршрута", resolveLocation({ ...input, mapUrl: null })?.routeUrl === null);
check("ссылка на карточку объекта приоритетнее точки", hotelMapUrl({ yandexPlaceUrl: "https://yandex.ru/maps/org/1", coordinates: { lat: 1, lng: 2 } }) === "https://yandex.ru/maps/org/1");
check("пустая улица — строки адреса нет", resolveLocation({ ...input, contacts: { ...contactsFull, address: { ...contactsFull.address, street: " " } } })?.address === null);
check(`ориентиров не больше ${DISTANCES_MAX}`, resolveLocation({ ...input, distances: [...siteConfig.location.distances, ...siteConfig.location.distances] })?.distances.length === DISTANCES_MAX);
check("карта умеренной высоты: пол 300px на lg, без экранной высоты", /lg:min-h-\[300px\]/.test(read("components/about/AboutLocation.tsx")) && !/min-h-\[(4|5|6)\d\d/.test(read("components/about/AboutLocation.tsx")));

console.log("\n9. Рейтинг:");
const rating = { value: "4,8", source: "на Яндекс Картах", asOf: "по данным на сентябрь 2026", count: "126 отзывов" };
const hl = (...labels: string[]) => labels.map((label) => ({ label }));
check("нет рейтинга и тем — секции нет", resolveSocialProof({ highlights: [] }) === null);
check("только темы — без рейтинга; только рейтинг — без тем", (() => {
  const a = resolveSocialProof({ highlights: hl("а", "б") });
  const b = resolveSocialProof({ aggregateRating: rating, highlights: [] });
  return a?.rating === null && a.highlights.length === 2 && b?.rating?.value === rating.value && b.highlights.length === 0;
})());
check(`тем не больше ${HIGHLIGHTS_MAX}, пустые отбрасываются`, resolveSocialProof({ highlights: hl("1", "2", "3", "4", "5", "6") })?.highlights.length === HIGHLIGHTS_MAX && resolveSocialProof({ highlights: hl("", " ", "а") })?.highlights.length === 1);
check("страница на площадке есть — ссылка, нет или пустой адрес — текст", resolveSocialProof({ aggregateRating: rating, highlights: [], allReviews: { label: "Читать отзывы на Яндексе", url: "https://example.com/r", source: "Яндекс Карты" } })?.sourceLink?.url === "https://example.com/r" && resolveSocialProof({ aggregateRating: rating, highlights: [] })?.sourceLink === null && resolveSocialProof({ aggregateRating: rating, highlights: [], allReviews: { label: "Все", url: " ", source: "с" } })?.sourceLink === null && resolveSocialProof({ aggregateRating: rating, highlights: [], allReviews: { label: "Все", url: "javascript:alert(1)", source: "с" } })?.sourceLink === null);
const proofSource = read("components/about/AboutSocialProof.tsx");
check("«на основе N отзывов» — только при числе отзывов в данных, дата «по данным на…» рядом", proofSource.includes("rating.count ? `на основе ${rating.count}` : \"\"") && proofSource.includes("{rating.asOf}"));
check("кнопка «Читать отзывы» — только когда на главной есть секция отзывов", resolveSocialProof({ aggregateRating: rating, highlights: [] }, true)?.reviewsHref === "/#reviews" && resolveSocialProof({ aggregateRating: rating, highlights: [] }, false)?.reviewsHref === null && resolveSocialProof({ aggregateRating: rating, highlights: [] })?.reviewsHref === null);
const reviewsSource = read("components/landing/Reviews.tsx");
const homeSource = read("app/(site)/page.tsx");
check("якорь настоящий: id секции отзывов на главной задан той же константой, что и кнопка; секция выводится только при отзывах", REVIEWS_SECTION_ID === "reviews" && /<section id=\{REVIEWS_SECTION_ID\}/.test(reviewsSource) && /\{hasReviews\(\) && <Reviews \/>\}/.test(homeSource) && pageExists("/"));
check("секция отзывов на главной: шапку учитывает глобальный scroll-padding-top, своего scroll-mt нет (отступы не суммируются)", /<section id=\{REVIEWS_SECTION_ID\} className="px-6/.test(reviewsSource) && !/scroll-mt/.test(reviewsSource));
check("кнопка — контурная, из конфига страницы, в крайней правой части на desktop (lg:ml-auto), ниже — под темами", siteConfig.aboutPage.socialProof.ctaLabel === "Читать отзывы" && /variant="outline"/.test(proofSource) && /lg:ml-auto/.test(proofSource) && /flex flex-col gap-5 lg:flex-row/.test(proofSource));
check("пять декоративных звёзд под числом: ряд aria-hidden, число доступно как «Рейтинг 4,8»", /<p aria-hidden[^>]*>\s*★★★★★\s*<\/p>/.test(proofSource) && (proofSource.match(/★/g) ?? []).length === 5 && /<span className="sr-only">Рейтинг <\/span>/.test(proofSource));
check("обрамляющих горизонтальных линий и подложки-карточки нет", !/border-y|border-t|border-b|bg-card/.test(proofSource.replace(/border-foreground\/15/g, "")));

console.log("\n10. Слои карты и общий просмотр фото:");
const mapSource = read("components/map/yandexLeaflet.ts");
const headerSource = read("components/layout/Header.tsx");
const lightboxSource = read("components/rooms/RoomLightbox.tsx");
check("контейнер каждой карты изолирован (isolation: isolate) — слои Leaflet не выходят за него", /container\.style\.isolation = "isolate"/.test(mapSource) && mapSource.indexOf("container.style.isolation") < mapSource.indexOf("L.map(container"));
check("карта изолируется целиком, а не наращиванием z-index шапки: у шапки прежний z-50", /sticky top-0 z-50 /.test(headerSource));
check("просмотр фото рисуется порталом в body поверх шапки (z-[100] > z-50)", /createPortal\(/.test(lightboxSource) && /fixed inset-0 z-\[100\]/.test(lightboxSource));
check("прежний контракт просмотра цел: photos, label, initialIndex, onClose — все обязательные, новых обязательных свойств нет", /photos: ImageAsset\[\];/.test(lightboxSource) && /label: string;/.test(lightboxSource) && /initialIndex: number;/.test(lightboxSource) && /onClose: \(\) => void;/.test(lightboxSource) && !/\n\s+\w+\??: [^;\n]+;\n\}\n\n\/\* Элементы/.test(lightboxSource.replace(/photos: ImageAsset\[\];|label: string;|initialIndex: number;|onClose: \(\) => void;/g, "")));
const consumers = ["components/landing/About.tsx", "components/rooms/RoomGallery.tsx", "components/services/ExpandedGallery.tsx", "components/about/AboutGallery.tsx"];
check("все четыре потребителя просмотра передают прежний набор свойств", consumers.every((file) => {
  const call = /<RoomLightbox[\s\S]*?\/>/.exec(read(file))?.[0] ?? "";
  return ["photos=", "label=", "initialIndex=", "onClose="].every((prop) => call.includes(prop));
}), consumers.filter((f) => !/<RoomLightbox/.test(read(f))).join(", "));
check("просмотр: Escape, стрелки, свайп, счётчик, закрытие, фокус, блокировка прокрутки, фото без обрезания", ["\"Escape\"", "\"ArrowRight\"", "\"ArrowLeft\"", "onTouchEnd", "aria-modal=\"true\"", "Закрыть просмотр фото", "closeButtonRef.current?.focus()", "style.position = \"fixed\"", "object-contain", "padStart(2, \"0\")"].every((token) => lightboxSource.includes(token)));
check("лента миниатюр прокручивается и держит активный кадр в видимой части", /overflow-x-auto/.test(lightboxSource) && /mx-auto flex w-max/.test(lightboxSource) && /strip\.scrollTo\(/.test(lightboxSource));
check("галерея About открывает весь набор: «Смотреть все фото» с первого кадра, плитка — с выбранного", (() => {
  const source = read("components/about/AboutGallery.tsx");
  return /photos=\{view\.all\}/.test(source) && /open\(0, event\.currentTarget\)/.test(source) && /open\(index, event\.currentTarget\)/.test(source) && /view\.hasMore &&/.test(source) && /triggerRef\.current\?\.focus\(\)/.test(source);
})());

console.log("\n11. Исходники и материалы:");
const pageSource = stripComments(read("app/(site)/about/page.tsx"));
const order = ["<AboutHero", "<AboutIntro", "<AboutFacts", "<AboutRooms ", "<AboutGallery", "<AboutExtras", "<AboutLocation", "<AboutSocialProof", "<AboutRoomsCta"].map((tag) => pageSource.indexOf(tag));
check("порядок секций: Hero → О Панораме → факты → номера → галерея → карточки → расположение → рейтинг → финал", order.every((pos, i) => pos >= 0 && (i === 0 || pos > order[i - 1]!)), order.join());
check("прежней истории из трёх блоков нет", !fs.existsSync("components/about/AboutStory.tsx") && !("story" in siteConfig.aboutPage));
check("адреса разделов страница берёт из системного определения, а не пишет сама", !/["'`]\/(contacts|restaurant|things-to-do|reviews)["'`]/.test(pageSource) && /getAvailableSections\(\)/.test(pageSource));
const libSource = stripComments(read("lib/aboutPage.ts"));
check("модуль не заводит свой реестр маршрутов и не лезет в навигацию", !/siteSections|siteNavigation|isSectionAvailable|pageReady|ROUTES/.test(libSource));

const heroSource = read("components/about/AboutHero.tsx");
const heroCode = stripComments(heroSource);
check("Hero: текст и H1 не менялись", siteConfig.aboutPage.hero.eyebrow === "ОБ ОТЕЛЕ" && siteConfig.aboutPage.hero.heading === "Город рядом, спокойствие — внутри" && siteConfig.aboutPage.hero.intro === "«Панорама» — городской отель в центре: светлые номера, внимательная команда и город в нескольких минутах от входа.");
check("Hero 50/50: текстовая половина и фото во всю правую половину секции (absolute inset-y-0 right-0 w-1/2)", /lg:w-1\/2/.test(heroCode) && /lg:absolute lg:inset-y-0 lg:right-0 lg:aspect-auto lg:w-1\/2/.test(heroCode));
check("Hero: у фото нет карточки — ни скругления, ни рамки, ни тени, ни внутренних отступов", !/rounded|border|shadow|ring-/.test(heroCode.replace(/<Breadcrumbs[^>]*\/>/, "")) && /<div className="relative aspect-\[3\/2\][^"]*">\s*(\{\s*\}\s*)?<CoverImage/.test(heroCode));
check("Hero: фото заполняет object-cover (CoverImage), грузится сразу, без анимации появления", /<CoverImage image=\{image\} eager/.test(heroCode) && !/Reveal|motion/.test(heroCode));
check("Hero без кнопки и CTA, фото в разметке после текста (mobile: текст, затем фото)", !/Button|href=/.test(heroCode.replace(/<Breadcrumbs[^>]*\/>/, "")) && heroCode.indexOf("<h1") < heroCode.indexOf("<CoverImage"));
check("Hero: мягкий горизонтальный градиент у левого края фото — реальный фон сайта (var(--background)) → прозрачный, без чёрного, узкий (≤ 30% ширины фото)", /lg:bg-\[linear-gradient\(to_right,var\(--background\)_0%,[^\]]*transparent_100%\)\]/.test(heroCode) && /lg:inset-y-0 lg:right-auto lg:left-0 lg:h-auto lg:w-\[(\d+)%\]/.test(heroCode) && Number(/lg:w-\[(\d+)%\]/.exec(heroCode.replace(/lg:w-1\/2/g, ""))?.[1]) <= 30 && !/black|#000|rgb\(0|rgba\(0/i.test(heroCode));
check("Hero: ниже lg градиент — по вертикали у верхнего края (боковой от desktop не остаётся), слой декоративный и не перехватывает клики", /bg-\[linear-gradient\(to_bottom,var\(--background\)_0%/.test(heroCode) && /h-\[18%\]/.test(heroCode) && /aria-hidden/.test(heroCode) && /pointer-events-none/.test(heroCode) && !/(?<!lg:)bg-\[linear-gradient\(to_right/.test(heroCode));
check("Hero: слегка сниженные насыщенность и контраст только у фото Hero (на его обёртке, градиент и текст вне фильтра), у других фото страницы фильтра нет", /<CoverImage image=\{image\} eager[^>]*className="saturate-\[0\.92\] contrast-\[0\.97\]"/.test(heroCode) && fs.readdirSync("components/about").filter((f) => f !== "AboutHero.tsx" && f.endsWith(".tsx")).every((f) => !/saturate-|contrast-|brightness-|grayscale|blur-/.test(read(`components/about/${f}`))));
check("Hero: точка кадрирования фото задана (вывеска отеля справа)", siteConfig.aboutPage.hero.image.focal === "68% 40%");
check("тире в H1 не начинает строку: неразрывный пробел перед ним, и в коде он виден как константа", heroSource.includes('const NBSP = "\\u00A0";') && heroSource.includes("text.replace(/ ([—–]) /g, `${NBSP}$1 `)") && !heroSource.includes("\u00a0"));

const spacing = read("components/about/spacing.ts");
const gap = (re: RegExp) => Number(re.exec(spacing)?.[1] ?? NaN);
const base = { mobile: gap(/SECTION_GAP = "pt-(\d+) /), md: gap(/SECTION_GAP = "pt-\d+ md:pt-(\d+)"/) };
const wide = { mobile: gap(/SECTION_GAP_WIDE = "pt-(\d+) /), md: gap(/SECTION_GAP_WIDE = "pt-\d+ md:pt-(\d+)"/) };
check("единый шаг отступов: широкий шаг больше обычного, но ненамного (не больше +8 единиц Tailwind = 2rem)", wide.mobile > base.mobile && wide.md > base.md && wide.mobile - base.mobile <= 8 && wide.md - base.md <= 8, `${JSON.stringify(base)} → ${JSON.stringify(wide)}`);
const usesGap = (file: string, name: string) => new RegExp(`\\$\\{${name}\\}`).test(read(`components/about/${file}`));
check("широкий шаг — перед «О Панораме», галереей, «Больше, чем проживание» и расположением", [["AboutIntro.tsx", "SECTION_GAP_WIDE"], ["AboutGallery.tsx", "SECTION_GAP_WIDE"], ["AboutExtras.tsx", "SECTION_GAP_WIDE"], ["AboutLocation.tsx", "SECTION_GAP_WIDE"]].every(([f, n]) => usesGap(f!, n!)));
check("остальные секции (факты, номера, рейтинг, финал) держат обычный шаг — их интервалы не менялись", [["AboutFacts.tsx", "SECTION_GAP"], ["AboutRooms.tsx", "SECTION_GAP"], ["AboutSocialProof.tsx", "SECTION_GAP"], ["AboutRoomsCta.tsx", "SECTION_GAP"]].every(([f, n]) => usesGap(f!, n!)) && !/pt-1[2-6] md:pt-/.test(["AboutIntro", "AboutGallery", "AboutExtras", "AboutLocation", "AboutFacts", "AboutRooms", "AboutSocialProof", "AboutRoomsCta"].map((f) => read(`components/about/${f}.tsx`)).join("\n")));
check("блок «Номера, в которых удобно остаться» не менялся: фото слева, текст справа, те же тексты", siteConfig.aboutPage.rooms.heading === "Номера, в которых удобно остаться" && siteConfig.aboutPage.rooms.text.startsWith("Светлые пространства, большие окна") && siteConfig.aboutPage.rooms.link.label === "Посмотреть номера" && /lg:order-2/.test(read("components/about/AboutRooms.tsx")));
check("финальный переход и блок номеров ведут на /rooms", siteConfig.aboutPage.roomsCta.button.href === "/rooms" && siteConfig.aboutPage.rooms.link.href === "/rooms" && pageExists("/rooms"));
check("тексты блоков — как согласованы", siteConfig.aboutPage.intro.heading === "Отель для города в вашем ритме" && siteConfig.aboutPage.roomsCta.heading === "Найдите номер для вашей поездки" && siteConfig.aboutPage.hero.heading === "Город рядом, спокойствие — внутри");

const shown: ImageAsset[] = [
  siteConfig.aboutPage.hero.image,
  siteConfig.aboutPage.intro.image,
  siteConfig.aboutPage.rooms.image,
  ...siteConfig.aboutPage.extras.items.flatMap((i) => ("source" in i ? (restaurantConfig.card.image ? [restaurantConfig.card.image] : []) : i.image ? [i.image] : [])),
  ...siteConfig.aboutPage.gallery.images.slice(0, GALLERY_PREVIEW),
];
const everyImage: ImageAsset[] = [...shown, ...siteConfig.aboutPage.gallery.images];
check("все кадры страницы и полного набора лежат в public/", everyImage.every((i) => fs.existsSync(path.join("public", i.src))), everyImage.filter((i) => !fs.existsSync(path.join("public", i.src))).map((i) => i.src).join(", "));
check("у каждого кадра есть alt", everyImage.every((i) => i.alt.trim() !== ""));
check("кадры, видимые на странице, не повторяют друг друга (полный набор вправе повторять)", new Set(shown.map((i) => i.src)).size === shown.length);
check("в полном наборе нет повторов по адресу", new Set(siteConfig.aboutPage.gallery.images.map((i) => i.src)).size === siteConfig.aboutPage.gallery.images.length);
check("кадр с чужой вывеской (services/hero) нигде не используется", everyImage.every((i) => !i.src.includes("services/hero")));
check("внутренние адреса в конфиге страницы (кроме разделов по ключу) ведут на существующие страницы", (() => {
  const hrefs = [...JSON.stringify(siteConfig.aboutPage).matchAll(/"href":"([^"]+)"/g)].map((m) => m[1]!);
  return hrefs.every(pageExists);
})());

if (failures.length > 0) {
  console.log(`\nПРОВАЛ (${failures.length}).`);
  process.exitCode = 1;
} else {
  console.log("\nВсё в порядке.");
}
