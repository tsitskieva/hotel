import fs from "node:fs";
import { siteConfig } from "@/config/site.config";
import { REVIEWS_MAX, REVIEWS_SECTION_ID, REVIEW_HIGHLIGHTS_MAX, buildReviewsView, hasReviews } from "@/lib/reviews";
import {
  canGoNext,
  canGoPrev,
  isVisible,
  pageCount,
  pageOf,
  pageStart,
  stepPage,
  REVIEWS_PER_PAGE_DESKTOP as DESKTOP,
  REVIEWS_PER_PAGE_MOBILE as MOBILE,
} from "@/lib/reviewsPaging";
import { resolveSocialProof } from "@/lib/aboutPage";
import type { Review, ReviewsShowcase } from "@/types";

/**
 * Блок отзывов на главной (lib/reviews.ts, lib/reviewsPaging.ts, components/landing/Reviews*.tsx). Без базы и сервера.
 *
 *   npm run check:reviews
 *
 * Проверяет:
 * 1. демо-данные: один набор без режимов, шесть отзывов дословно (имена Хава / Магомед / Мурад), оценки, рейтинг 4,8 · 126 · октябрь 2026 (дата
 *    в данных, на главной не показывается), четыре темы, аватары, ссылка на все отзывы подготовлена, но адреса карточки нет;
 * 2. число отзывов 0 / 1 / 2 / 3 / 4 / 6 / 7: фактическое количество без добивки, предел шести, страницы в двух режимах;
 * 3. листание: границы, смена ширины не даёт пустой страницы, видна ровно одна тройка / один отзыв;
 * 4. карточка: оценка 4 из 5, без аватара — инициал, длинные имя и текст, неверная оценка не рисуется;
 * 5. источник и ссылка «Все отзывы на Яндекс Картах» под рейтингом: подписи всегда, ссылка только при настоящем http(s)-адресе;
 * 6. единый источник и якорь: рейтинг не вычисляется из отзывов, дата общая, id `reviews` и кнопка с /about целы;
 * 7. исходники: нет автопрокрутки и клонов, скрытые карточки — display:none, нет «Проверить даты», фото отеля, popup.
 *
 * Падение — код 1. Обязательна при правке lib/reviews.ts, lib/reviewsPaging.ts, components/landing/Reviews*.tsx,
 * siteConfig.reviewsShowcase и components/landing/ReviewIcons.tsx.
 */

const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const read = (file: string) => fs.readFileSync(file, "utf8");
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const base = siteConfig.reviewsShowcase;
/** Тексты презентационных отзывов — точная копия задания; правка конфига без согласования ломает проверку */
const VERBATIM = [
  "Редкий случай, когда живёшь в самом центре, но вечером действительно тихо. До основных мест дошли пешком за несколько минут. Номер чистый, всё продумано, из окна отличный вид.",
  "Бронировали напрямую впервые и немного сомневались. После заявки администратор быстро перезвонил, уточнил время заезда и помог выбрать подходящий номер. Всё оказалось просто и удобно.",
  "Очень понравилось расположение и отношение персонала. Приехали поздно, но нас быстро встретили и заселили. Номер просторный, чистый и тихий.",
  "Останавливались на несколько дней. Особенно понравились тишина, удобная кровать и рабочее место у окна. Для поездки по делам оказалось очень удобно.",
  "Хороший городской отель с удобным расположением. До центра легко дойти пешком, персонал внимательный. В целом проживанием остались довольны.",
  "Чистый номер, спокойная атмосфера и хороший вид на город. На вопросы отвечали быстро, с заселением никаких проблем не возникло. Вернулись бы ещё раз.",
];
const review = (n: number, patch: Partial<Review> = {}): Review => ({
  text: `Текст отзыва ${n}`,
  name: `Автор ${n}`,
  rating: 5,
  source: "Яндекс Карты",
  date: "3 октября 2026",
  ...patch,
});
const showcase = (count: number, patch: Partial<ReviewsShowcase> = {}): ReviewsShowcase => ({
  ...base,
  reviews: Array.from({ length: count }, (_, i) => review(i + 1)),
  ...patch,
});

console.log("\n1. Демо-данные:");
const demo = buildReviewsView(base);
check("один набор данных: ни режимов, ни поля origin, ни DEMO-плашки", !("origin" in base) && !/origin|presentation|confirmed|DEMO|introSource/i.test(stripComments(read("types/index.ts").slice(read("types/index.ts").indexOf("export interface Review {"), read("types/index.ts").indexOf("export interface GalleryItem")))) && !/origin|DEMO/.test(stripComments(read("lib/reviews.ts"))));
check("вводный текст — точный", demo.intro === "Несколько отзывов с Яндекс Карт — остальные можно посмотреть в карточке отеля.");
check("подписи источника: «Яндекс Карты» у каждого отзыва и «на Яндекс Картах» у рейтинга", demo.reviews.every((r) => r.source === "Яндекс Карты") && demo.rating?.source === "на Яндекс Картах");
check("вымышленное происхождение наполнения отмечено в комментарии конфига", /ВЫМЫШЛЕННОЕ НАПОЛНЕНИЕ ДЕМО-ШАБЛОНА/.test(read("config/site.config.ts")));
check("шесть отзывов в заданном порядке", JSON.stringify(demo.reviews.map((r) => r.name)) === JSON.stringify(["Хава", "Магомед", "Елена", "Мурад", "Ольга", "Сергей"]));
check("даты отзывов", JSON.stringify(demo.reviews.map((r) => r.date)) === JSON.stringify(["3 октября 2026", "21 сентября 2026", "14 сентября 2026", "5 сентября 2026", "26 августа 2026", "11 августа 2026"]));
check("оценки: пять, пять, пять, пять, четыре, пять", JSON.stringify(demo.reviews.map((r) => r.rating)) === JSON.stringify([5, 5, 5, 5, 4, 5]));
check("тексты — дословно из задания", JSON.stringify(demo.reviews.map((r) => r.text)) === JSON.stringify(VERBATIM), demo.reviews.map((r) => r.text).join(" | "));
check("рейтинг 4,8 · 126 отзывов · октябрь 2026", demo.rating?.value === "4,8" && demo.rating.count === "126 отзывов" && demo.rating.asOf === "по данным на октябрь 2026");
check("четыре темы со значками, по порядку", JSON.stringify(demo.highlights) === JSON.stringify([{ label: "Тишина в номерах", icon: "quiet" }, { label: "Удобное расположение", icon: "location" }, { label: "Внимательный персонал", icon: "staff" }, { label: "Красивый вид из окна", icon: "view" }]));
check("label и заголовок", demo.eyebrow === "ОТЗЫВЫ ГОСТЕЙ" && demo.heading === "Что говорят гости");
const AVATARS: Record<string, string> = { "Хава": "marina", "Магомед": "dmitry", "Елена": "elena", "Мурад": "artem", "Ольга": "olga", "Сергей": "sergey" };
check("аватары остались за теми же людьми: Хава — marina, Магомед — dmitry, Мурад — artem (файлы не переименованы)", demo.reviews.every((r) => r.avatar === `/images/reviews/${AVATARS[r.name]}.png`), JSON.stringify(demo.reviews.map((r) => [r.name, r.avatar])));
check("файлы аватаров лежат на диске (public/images/reviews) и не пусты", demo.reviews.every((r) => r.avatar !== null && fs.existsSync(`public${r.avatar}`) && fs.statSync(`public${r.avatar}`).size > 10_000));
check("у каждого отзыва есть и инициал (запасной вариант при отсутствии файла)", demo.reviews.every((r) => r.initial.length === 1) && demo.reviews.map((r) => r.initial).join("") === "ХМЕМОС");
check("ссылка «Все отзывы на Яндекс Картах →» настроена адресом владельца и выводится", base.allReviews?.label === "Все отзывы на Яндекс Картах" && base.allReviews.url === "https://yandex.ru/maps/-/CXB~4R-K" && demo.cta?.url === "https://yandex.ru/maps/-/CXB~4R-K" && demo.cta.label === "Все отзывы на Яндекс Картах");
check("hasReviews() — да, как у главной и раздела «Отзывы»", hasReviews());

console.log("\n2. Число отзывов и страницы:");
for (const [count, desktopPages, mobilePages] of [[0, 0, 0], [1, 1, 1], [2, 1, 2], [3, 1, 3], [4, 2, 4], [6, 2, 6], [7, 2, 6]] as const) {
  const view = buildReviewsView(showcase(count));
  const shown = Math.min(count, REVIEWS_MAX);
  check(`${count} отзыв(ов): показано ${shown}, страниц desktop ${desktopPages}, mobile ${mobilePages}`, view.reviews.length === shown && pageCount(view.reviews.length, DESKTOP) === desktopPages && pageCount(view.reviews.length, MOBILE) === mobilePages, `${view.reviews.length}/${pageCount(view.reviews.length, DESKTOP)}/${pageCount(view.reviews.length, MOBILE)}`);
}
check("нет отзывов — нет секции (hasReviews на пустом наборе)", buildReviewsView(showcase(0)).reviews.length === 0);
check("отзыв без текста или имени отбрасывается", buildReviewsView({ ...base, reviews: [review(1), review(2, { text: " " }), review(3, { name: "" })] }).reviews.length === 1);
check(`тем не больше ${REVIEW_HIGHLIGHTS_MAX}, пустые отбрасываются`, buildReviewsView({ ...base, highlights: [...Array.from({ length: 6 }, (_, i) => ({ label: `Тема ${i}` })), { label: " " }] }).highlights.length === REVIEW_HIGHLIGHTS_MAX && buildReviewsView({ ...base, highlights: [{ label: "" }, { label: "а" }] }).highlights.length === 1);
check("нет тем — массив пуст (подпись не выводится)", buildReviewsView({ ...base, highlights: [] }).highlights.length === 0);
check("нет рейтинга — блока рейтинга нет", buildReviewsView({ ...base, aggregateRating: undefined }).rating === null);

console.log("\n3. Листание:");
check("desktop, 6 отзывов: тройки 0–2 и 3–5", [0, 1, 2].every((i) => isVisible(i, 0, 6, DESKTOP)) && ![3, 4, 5].some((i) => isVisible(i, 0, 6, DESKTOP)) && [3, 4, 5].every((i) => isVisible(i, 3, 6, DESKTOP)) && ![0, 1, 2].some((i) => isVisible(i, 3, 6, DESKTOP)));
check("mobile, 6 отзывов: виден ровно один", [0, 1, 2, 3, 4, 5].every((at) => [0, 1, 2, 3, 4, 5].filter((i) => isVisible(i, at, 6, MOBILE)).length === 1));
check("на границах стрелки отключены", !canGoPrev(0, 6, DESKTOP) && canGoNext(0, 6, DESKTOP) && canGoPrev(3, 6, DESKTOP) && !canGoNext(3, 6, DESKTOP) && !canGoPrev(0, 6, MOBILE) && !canGoNext(5, 6, MOBILE) && canGoNext(4, 6, MOBILE));
check("шаг на границе остаётся на месте", stepPage(0, 6, DESKTOP, -1) === 0 && stepPage(3, 6, DESKTOP, 1) === 3 && stepPage(5, 6, MOBILE, 1) === 5 && stepPage(0, 6, MOBILE, -1) === 0);
check("шаги вперёд и назад", stepPage(0, 6, DESKTOP, 1) === 3 && stepPage(3, 6, DESKTOP, -1) === 0 && stepPage(2, 6, MOBILE, 1) === 3 && stepPage(2, 6, MOBILE, -1) === 1);
check("mobile → desktop: позиция 4 даёт вторую тройку, не пустую страницу", pageStart(4, 6, DESKTOP) === 3 && pageOf(4, 6, DESKTOP) === 1 && [3, 4, 5].every((i) => isVisible(i, 4, 6, DESKTOP)));
check("desktop → mobile: позиция 3 остаётся на отзыве 3 (первом на странице)", pageStart(3, 6, MOBILE) === 3 && isVisible(3, 3, 6, MOBILE));
check("при любом числе отзывов и положении всегда виден хотя бы один отзыв", (() => {
  for (let total = 1; total <= 6; total++) for (let at = -2; at < 10; at++) for (const per of [DESKTOP, MOBILE]) {
    if (![...Array(total).keys()].some((i) => isVisible(i, at, total, per))) return false;
  }
  return true;
})());
check("4 отзыва на desktop: вторая страница — один отзыв, листаются без пустоты", pageCount(4, DESKTOP) === 2 && isVisible(3, 3, 4, DESKTOP) && !canGoNext(3, 4, DESKTOP) && stepPage(0, 4, DESKTOP, 1) === 3);
check("три отзыва на desktop — стрелок нет (одна страница), на mobile — три позиции", pageCount(3, DESKTOP) === 1 && pageCount(3, MOBILE) === 3);

console.log("\n4. Карточка:");
const four = buildReviewsView(showcase(1, { reviews: [review(1, { rating: 4 })] })).reviews[0]!;
check("оценка 4 из 5", four.rating === 4);
check("неверная оценка не рисуется (0, 6, 4,5, 9 из 10)", [0, 6, 4.5, 9, -1].every((rating) => buildReviewsView(showcase(1, { reviews: [review(1, { rating })] })).reviews[0]!.rating === null));
check("нет оценки — нет звёзд", buildReviewsView(showcase(1, { reviews: [review(1, { rating: undefined })] })).reviews[0]!.rating === null);
check("без аватара — аватара нет (будет инициал), с аватаром — адрес", buildReviewsView(showcase(1, { reviews: [review(1, { name: "ольга" })] })).reviews[0]!.initial === "О" && buildReviewsView(showcase(1, { reviews: [review(1, { name: "ольга" })] })).reviews[0]!.avatar === null && buildReviewsView(showcase(1, { reviews: [review(1, { avatar: "/a.png" })] })).reviews[0]!.avatar === "/a.png" && buildReviewsView(showcase(1, { reviews: [review(1, { avatar: " " })] })).reviews[0]!.avatar === null);
const carouselRaw = read("components/landing/ReviewsCarousel.tsx");
const carousel = stripComments(carouselRaw);
check("аватар: круглый, обрезка без деформации (fill + object-cover, равномерный scale), инициал — только при ошибке загрузки этого файла", /rounded-full/.test(carousel) && /overflow-hidden/.test(carousel) && /fill/.test(carousel) && /object-cover/.test(carousel) && /scale-\[1\.2\]/.test(carousel) && !/object-fill|w-\[|aspect-/.test(carousel.slice(carousel.indexOf("function Avatar"), carousel.indexOf("function Card"))) && /useState\(false\)/.test(carousel) && /onError=\{\(\) => setFailed\(true\)\}/.test(carousel) && /review\.avatar && !failed/.test(carousel));
check("ошибка одного аватара не затрагивает соседей: состояние — внутри Avatar каждой карточки", /function Avatar[\s\S]*?const \[failed, setFailed\] = useState/.test(carousel));
check("исходники аватаров не переписываются кодом (читаются только по адресу)", !/writeFile|unlink|rmSync/.test(carousel));
check("длинное имя переносится, колонки не распирает (break-words, min-w-0)", /break-words font-medium/.test(carousel) && /min-w-0/.test(carousel));
check("длинный текст не уходит под автора: line-clamp, автор прижат ко дну (mt-auto), карточки ряда одной высоты (h-full)", /line-clamp-6/.test(carousel) && /mt-auto pt-5/.test(carousel) && /flex h-full min-w-0 flex-col/.test(carousel));
check("шрифт отзыва — основной текстовый (без font-heading на тексте)", !/<p className="[^"]*font-heading[^"]*">\s*\{review\.text\}/.test(carousel));
check("пять звёзд, оценка читается как «Оценка N из 5»", /Оценка \$\{rating\} из 5/.test(carousel) && /\[1, 2, 3, 4, 5\]/.test(carousel));
check("нет декоративных многоточий меню и значков перехода без действия", !/…|⋯|\.\.\./.test(carousel.replace(/\.\.\.(rest|props)/g, "")) && !/ExternalLink|external/i.test(carousel));

console.log("\n5. Источник и ссылка на все отзывы:");
const link = { label: "Все отзывы на Яндекс Картах", url: "https://example.com/r", source: "Яндекс Карты" };
const withLink = buildReviewsView(showcase(3, { allReviews: link }));
check("настоящая ссылка — кнопка «Все отзывы на Яндекс Картах»", withLink.cta?.url === "https://example.com/r" && withLink.cta.label === "Все отзывы на Яндекс Картах");
check("подписи источника те же с ссылкой и без неё", withLink.reviews.every((r) => r.source === "Яндекс Карты") && withLink.rating?.source === "на Яндекс Картах" && buildReviewsView(showcase(3)).reviews.every((r) => r.source === "Яндекс Карты"));
const badLinks: Array<ReviewsShowcase["allReviews"]> = [undefined, { ...link, url: "" }, { ...link, url: " " }, { ...link, label: " " }, { ...link, url: "javascript:alert(1)" }, { ...link, url: "не адрес" }, { ...link, url: "/reviews" }, { ...link, url: "ftp://example.com" }];
check("нет адреса, подписи или адрес не http(s) — кнопки нет, подписи источника остаются", badLinks.every((allReviews) => { const v = buildReviewsView(showcase(3, { allReviews })); return v.cta === null && v.reviews.every((r) => r.source === "Яндекс Карты") && v.rating?.source === "на Яндекс Картах"; }));
const configSource = read("config/site.config.ts");
check("ссылка только для отзывов: основная ссылка карты, адрес и координаты отеля не изменены", configSource.includes('mapUrl: "https://yandex.ru/maps/-/CXqhNZOJ"') && configSource.includes("coordinates: { lat: 42.96682, lng: 47.501744 }") && configSource.includes('street: "ул. Ирчи Казака, 41"') && !/CXB~4R-K/.test(read("lib/hotelContactLinks.ts")) && (configSource.match(/CXB~4R-K/g) ?? []).length === 1);
const sectionRaw = read("components/landing/Reviews.tsx");
const section = stripComments(sectionRaw);
check("кнопка — в новой вкладке, rel noopener noreferrer, и только при cta", /\{cta && \(/.test(section) && /target="_blank"/.test(section) && /rel="noopener noreferrer"/.test(section) && /откроется в новой вкладке/.test(section));
check("ссылка стоит под рейтингом (в левой трети второго ряда), а не отдельной кнопкой внизу; нужен видимый фокус и размер области нажатия", section.indexOf("{cta && (") > section.indexOf("{rating.count}") && section.indexOf("{cta && (") < section.indexOf("{homeHighlights.length > 0 && (") && /focus-visible:outline-2/.test(section) && /min-h-11/.test(section) && !/<Button/.test(section));
check("в ссылке нет пустого href, «#» и фиктивного адреса: href — только cta.url", /href=\{cta\.url\}/.test(section) && !/href="#?"|href=""/.test(section));
check("дата актуальности на главной не показывается, но поле остаётся в данных", !/asOf/.test(section) && demo.rating?.asOf === "по данным на октябрь 2026" && base.aggregateRating?.asOf === "по данным на октябрь 2026");
check("центр показывает «4,8», «на Яндекс Картах», «126 отзывов»", demo.rating?.value === "4,8" && demo.rating.source === "на Яндекс Картах" && demo.rating.count === "126 отзывов" && /rating\.source/.test(section) && /rating\.count/.test(section));
const aboutWith = resolveSocialProof({ aggregateRating: base.aggregateRating, highlights: base.highlights, allReviews: link });
const aboutWithout = resolveSocialProof({ aggregateRating: base.aggregateRating, highlights: base.highlights });
check("/about: площадка в рейтинге всегда, ссылка — только при настоящем адресе", aboutWith?.rating?.source === "на Яндекс Картах" && aboutWith.sourceLink?.url === "https://example.com/r" && aboutWithout?.rating?.source === "на Яндекс Картах" && aboutWithout.sourceLink === null);

console.log("\n6. Единый источник и якорь:");
check("рейтинг — отдельное значение площадки, не среднее по отзывам (126 ≠ 6, 4,8 ≠ среднему)", demo.rating?.count === "126 отзывов" && demo.reviews.length === 6 && Math.abs(demo.reviews.reduce((sum, r) => sum + (r.rating ?? 0), 0) / demo.reviews.length - 4.8) > 0.001 && !/reduce|average|mean/i.test(stripComments(read("lib/reviews.ts"))));
check("дата актуальности общая: главная и /about читают одно поле", resolveSocialProof(base)?.rating?.asOf === demo.rating?.asOf && demo.rating?.asOf === base.aggregateRating?.asOf);
check("обновление даты в конфиге отражается в обоих потребителях", (() => {
  const changed = { ...base, aggregateRating: { ...base.aggregateRating!, asOf: "по данным на ноябрь 2026" } };
  return buildReviewsView(changed).rating?.asOf === "по данным на ноябрь 2026" && resolveSocialProof(changed)?.rating?.asOf === "по данным на ноябрь 2026";
})());
check("id секции — reviews, константа общая; ссылка с /about ведёт на /#reviews", REVIEWS_SECTION_ID === "reviews" && /<section id=\{REVIEWS_SECTION_ID\} className="px-6/.test(sectionRaw) && resolveSocialProof(base, true)?.reviewsHref === "/#reviews" && resolveSocialProof(base, false)?.reviewsHref === null);
const homeSource = read("app/(site)/page.tsx");
check("секция выводится только при отзывах, соседние секции на месте", /\{hasReviews\(\) && <Reviews \/>\}/.test(homeSource) && /<Location /.test(homeSource) && /<DirectBooking \/>/.test(homeSource) && /<Care /.test(homeSource));
check("тёмная переходная полоса «Впечатления, которые повторяются чаще всего» удалена: компонент, импорт, данные", !fs.existsSync("components/landing/ReviewsTransition.tsx") && !/ReviewsTransition/.test(homeSource) && !/transitionHeading|transitionCaption|Впечатления, которые повторяются/.test(read("config/site.config.ts") + read("types/index.ts") + read("lib/reviews.ts")));
check("шапку при якоре учитывает глобальный scroll-padding-top, своего scroll-mt нет", !/scroll-mt/.test(sectionRaw));
check("высота секции от lg: min-height = экран минус шапка (--header-height, источник scroll-padding-top), не height; ниже lg — естественная", /lg:min-h-\[calc\(100dvh-var\(--header-height\)\)\]/.test(sectionRaw) && !/(^|\s)(lg:)?h-\[|lg:h-screen|min-h-screen|100vh/.test(section.slice(section.indexOf("<section"), section.indexOf("<section") + 400)) && /--header-height:\s*calc\(var\(--header-top\)/.test(read("app/globals.css")) && /scroll-padding-top:\s*var\(--header-height\)/.test(read("app/globals.css")));
check("лишняя высота — во внешних отступах (justify-center), карточки и промежуток до стрелок не растягиваются; scroll-snap и перехвата прокрутки нет", /lg:justify-center/.test(sectionRaw) && !/flex-1|\bgrow\b|snap-|scroll-snap|onWheel|scrollTo|scrollIntoView/.test(section + carousel) && /mt-5 hidden lg:flex/.test(carousel));

console.log("\n7. Исходники:");
check("нет автопрокрутки и бесконечного клонирования", !/setInterval|setTimeout|requestAnimationFrame|autoplay|\.concat\(|\.\.\.reviews,\s*\.\.\.reviews/i.test(carousel));
check("скрытые карточки — display:none (не в Tab-порядке, не читаются): hidden / lg:hidden", /\?\s*"block"\s*:\s*"hidden"/.test(carousel) && /\?\s*"lg:block"\s*:\s*"lg:hidden"/.test(carousel));
check("стрелки отключаются на границах (disabled), у стрелок есть подписи", (carousel.match(/disabled=\{!canGo/g) ?? []).length === 2 && /aria-label=\{noun\.prev\}/.test(carousel) && /aria-label=\{noun\.next\}/.test(carousel));
check("два режима: тройка от lg, один ниже — наборы стрелок lg:hidden и hidden lg:flex", /flex lg:hidden/.test(carousel) && /hidden lg:flex/.test(carousel) && DESKTOP === 3 && MOBILE === 1);
check("индикатор не интерактивен (aria-hidden), текущее положение читает live-область", /aria-hidden>\s*\{Array\.from/.test(carousel) && /aria-live="polite"/.test(carousel));
check("свайп — дополнение: pan-y, порог, стрелки доступны без него", /touchAction: "pan-y"/.test(carousel) && /SWIPE_MIN/.test(carousel));
check("нет «Проверить даты», CTA бронирования, фото отеля, выделенного отзыва, popup", !/checkDates|booking-panel|<Image|<img|featured|Dialog|Modal|createPortal/.test(section) && !/checkDates|booking-panel|featured|Dialog|Modal|createPortal/.test(carousel));
check("нет смешения шкал 5/5 и 9/10 (ratingScale удалён)", !/ratingScale/.test(read("types/index.ts")) && !/ratingScale/.test(read("config/site.config.ts")) && !/ratingScale/.test(carousel));
check("фото отеля вместо аватара не подставляются: аватар — только из review.avatar", /review\.avatar/.test(carousel) && !/hotel|business|photo/i.test(carousel));
check("брейкпоинт листания совпадает с lg Tailwind", read("lib/reviewsPaging.ts").includes('"(min-width: 1024px)"'));

if (failures.length > 0) {
  console.log(`\nПРОВАЛ (${failures.length}).`);
  process.exitCode = 1;
} else {
  console.log("\nВсё в порядке.");
}
