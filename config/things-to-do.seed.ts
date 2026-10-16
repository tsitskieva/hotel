import { GENERATED_ILLUSTRATION, LICENSES, commons, credit, own, photo, pexels } from "@/config/things-to-do.helpers";
import type { LeisureSeed, LeisureSeedFact, LeisureSeedPlace } from "@/types/leisure";

/**
 * «Чем заняться» — студийный презентационный набор объектов. Переносится в базу ОДИН РАЗ при открытии базы
 * (lib/db/leisureCatalogHandoff.ts, метка `leisure_catalog`); дальше каталог ведёт владелец в админке, а правка этого файла на
 * работающую базу не влияет. Читают набор только переход и проверка `check:leisure`.
 *
 * ПРОИСХОЖДЕНИЕ СОДЕРЖИМОГО (публичных пометок на сайте нет; запись — здесь и в PANORAMA-PROJECT-STATE.md):
 * 1. 12 ОБЪЕКТОВ ПРЕЗЕНТАЦИОННОГО НАБОРА (`origin: "studio"`) — редакционный сценарий NorthScript для демо «Панорамы»: что может быть
 *    в разделе «Чем заняться» у отеля в Махачкале. Тексты, факты и порядок заданы заказчиком. Природные и исторические места —
 *    реальные; их точки на карте выбраны по проверяемым источникам (см. PANORAMA-PROJECT-STATE.md): смотровая у Дубков, смотровая
 *    Тарки-Тау на плато, визит-центр заповедника у Сарыкума, смотровая Матласа, площадка у водопада Тобот, ворота Нарын-Калы.
 *    Конные прогулки, катер, горный маршрут и активности отеля (вечер у костра, детская программа, мастер-класс) —
 *    ВЫМЫШЛЕННОЕ предложение для демо: ни оператора, ни партнёра, ни точки отправления у него нет, координат нет и на карте этих
 *    объектов нет; их фото — нейтральные иллюстрации (раздел «Источники фотографий» это говорит прямо). «Время в пути» —
 *    редакционные ориентиры («около»), а не автоматически обновляемые обещания; цены, режим работы и сезон не указываются.
 * 2. ПРЕЖНИЕ ДЕМО-ОБЪЕКТЫ (`origin: "legacy"`) — шесть мест прежней версии страницы, сохранены СКРЫТЫМИ с id, текстами, фото и (у трёх
 *    реальных) координатами и авторством: три условных презентационных («Главная площадь», «Городской парк», «Кофейня на углу» —
 *    обобщённые места без привязки к реальным адресам, координат нет) и три проверенных реальных объекта Махачкалы (Центральная
 *    Джума-мечеть, парк имени 50-летия Октября, Национальный музей Дагестана). Владелец может опубликовать или удалить их.
 */

const TRIP_NOTE = "Время в пути ориентировочное и зависит от маршрута и дорожных условий.";

/** Дорога на машине: «около N» — редакционный ориентир; факт показывается и на карточке, и в окне */
const car = (minutes: number, minutesMax?: number): LeisureSeedFact => ({ type: "travel", placement: "both", minutes, ...(minutesMax ? { minutesMax } : {}), mode: "car", approx: true });
const f = (type: LeisureSeedFact["type"], text: string, placement: LeisureSeedFact["placement"] = "popup"): LeisureSeedFact => ({ type, placement, text });
/** Короткая особенность только для карточки */
const hl = (text: string): LeisureSeedFact => f("highlight", text, "card");

const studioPlaces: LeisureSeedPlace[] = [
  // 1
  {
    id: "sulak-canyon",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Сулакский каньон",
    primaryCategory: "excursions",
    summary: "Один из самых впечатляющих маршрутов Дагестана: каньон, смотровые площадки и горные пейзажи.",
    description:
      "Сулакский каньон — одно из самых известных природных мест Дагестана. Поездку удобно объединить со смотровыми площадками, прогулкой по окрестностям и другими остановками по маршруту.\n\nМаршрут подойдёт для полноценной поездки на день. Можно отправиться самостоятельно или подобрать экскурсию с гидом.",
    note: TRIP_NOTE,
    facts: [car(90), hl("поездка на день"), f("duration", "6–8 часов"), f("format", "самостоятельно или с гидом")],
    photos: [
      photo("sulak-canyon.jpg", "Сулакский каньон: бирюзовая река между горных склонов", credit("Nadezhda Moryak", LICENSES.pexels, pexels("aerial-view-of-sulak-canyon-dagestan-russia-9675972"))),
    ],
    // Смотровая площадка «Вид на Сулакский каньон» у Дубков (OSM node 5355240122; travelto.ru, Otello/2ГИС — расхождение ≈13 м)
    coordinates: { lat: 43.016666, lng: 46.832292 },
    cta: "guide",
  },
  // 2
  {
    id: "matlas-plateau",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Плато Матлас",
    primaryCategory: "excursions",
    summary: "Высокогорное плато со смотровыми площадками, ущельями и панорамами горного Дагестана.",
    description:
      "Матлас — высокогорное плато с панорамными видами, ущельями и маршрутами для прогулок. Это одна из тех поездок, ради которых стоит выделить отдельный день.",
    note: TRIP_NOTE,
    // Редакционный ориентир заказчика: около 3 ч (маршрутизатор OSM даёт ≈3,0 ч)
    facts: [car(180), hl("поездка на день"), f("duration", "полный день"), f("format", "самостоятельно или с гидом"), f("best_time", "дневная поездка")],
    photos: [
      photo("matlas-plateau-generated.jpg", "Горное плато и каменная мечеть, иллюстрация", GENERATED_ILLUSTRATION),
    ],
    // Смотровая площадка над ущельем (OSM node 12647478901; caspian.travel — расхождение ≈100 м)
    coordinates: { lat: 42.603892, lng: 46.568833 },
    cta: "guide",
  },
  // 3
  {
    id: "horse-riding",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Конные прогулки",
    primaryCategory: "active",
    summary: "Прогулка по природному маршруту в сопровождении инструктора — спокойный способ увидеть горные пейзажи иначе.",
    description:
      "Конная прогулка проходит по живописному маршруту и подходит даже тем, кто раньше почти не ездил верхом. Перед началом проводится короткий инструктаж.",
    facts: [f("duration", "2–3 часа", "both"), f("level", "подходит новичкам", "both"), f("format", "с инструктором"), f("booking", "предварительная")],
    photos: [photo("horse-riding.jpg", "Всадник на горной тропе (иллюстрация)", credit("Intermountain Region US Forest Service", { license: "Public domain", licenseUrl: commons("(Elko) Ruby Crest Trail Horseback Riding Recreation 1 (52636705716).jpg") }, commons("(Elko) Ruby Crest Trail Horseback Riding Recreation 1 (52636705716).jpg")), "40% 55%")],
    cta: "hotel",
  },
  // 4
  {
    id: "derbent",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Древний Дербент",
    primaryCategory: "excursions",
    summary: "Старинные улицы, крепость, исторические кварталы и прогулка по одному из самых известных городов региона.",
    description:
      "Дербент подойдёт для полноценной культурной поездки: старый город, историческая застройка, крепость и прогулочные маршруты можно объединить в один день.",
    note: TRIP_NOTE,
    facts: [car(120), hl("поездка на день"), f("duration", "6–8 часов"), f("format", "самостоятельно или с гидом"), f("kind", "история и прогулки")],
    photos: [
      photo(
        "derbent-naryn-kala.jpg",
        "Стена и башня крепости Нарын-Кала в Дербенте",
        credit("Arthur Shuraev", LICENSES.pexels, pexels("wall-of-naryn-kala-fortress-in-russia-19766719"))
      ),
    ],
    // Восточные ворота Нарын-Кала-Капы — вход для посетителей (OSM node 5875582277; точка Google Maps из nashaplaneta — расхождение ≈12 м)
    coordinates: { lat: 42.05321, lng: 48.275268 },
    cta: "guide",
  },
  // 5
  {
    id: "tobot-waterfall",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Водопад Тобот",
    primaryCategory: "excursions",
    summary: "Один из самых известных водопадов региона и хороший повод отправиться в Хунзахский район.",
    description:
      "Водопад Тобот находится среди горных пейзажей Хунзахского района. Поездку удобно совместить с другими природными точками поблизости и превратить в полноценный маршрут на день.",
    note: TRIP_NOTE,
    // Редакционный ориентир заказчика: около 3–3,5 ч (маршрутизатор OSM даёт ≈3,3 ч); на карточке — «поездка на день» и «горный маршрут»
    facts: [hl("поездка на день"), hl("горный маршрут"), { ...car(180, 210), placement: "popup" }, f("duration", "полный день"), f("format", "самостоятельно или с гидом"), f("kind", "природный маршрут")],
    photos: [photo("tobot-waterfall.jpg", "Водопад Тобот и обрыв каньона у Хунзаха", credit("Ruslan Ataev", LICENSES.pexels, pexels("scenic-view-of-the-tobot-waterfall-in-russia-19786512")), "50% 40%")],
    // Площадка осмотра у водопада (OSM node 8188922032; tonkosti.ru — расхождение ≈60 м; ≈100 м от самого водопада)
    coordinates: { lat: 42.554691, lng: 46.719834 },
    cta: "guide",
  },
  // 6
  {
    id: "hotel-campfire",
    kind: "hotel",
    origin: "studio",
    published: true,
    title: "Вечер у костра",
    primaryCategory: "hotel",
    summary: "Спокойный вечер с видом, горячими напитками и атмосферой отдыха после насыщенного дня.",
    description: "В отдельные вечера гости могут собраться у костра на территории отеля, отдохнуть после поездки и провести время на свежем воздухе.",
    note: "Актуальное расписание уточняйте на ресепшене.",
    facts: [f("time", "по вечерам", "both"), f("place", "на территории отеля", "both"), f("format", "для гостей отеля")],
    photos: [photo("campfire-evening.jpg", "Костёр вечером и кружка у огня (иллюстрация)", credit("Sandis Helvigs", LICENSES.cc0, commons("Fire and logs at night (Unsplash).jpg")), "50% 60%")],
    cta: "none",
  },
  // 7
  {
    id: "sarykum-dune",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Бархан Сарыкум",
    primaryCategory: "nearby",
    summary: "Большой песчаный массив и необычный пейзаж, который резко отличается от окружающих гор.",
    description:
      "Бархан Сарыкум — большой песчаный массив, который резко отличается от окружающих гор. Это необычный пейзаж для короткой поездки из города: на осмотр обычно достаточно одного–двух часов.",
    note: `${TRIP_NOTE} Посещение — по пропуску заповедника «Дагестанский».`,
    facts: [car(40), f("duration", "1–2 часа", "both"), f("format", "самостоятельная поездка"), f("best_time", "утро или вечер")],
    photos: [
      photo("sarykum-dune-generated.jpg", "Песчаный бархан Сарыкум, иллюстрация", GENERATED_ILLUSTRATION),
    ],
    // Визит-центр заповедника у Коркмаскалы — посетительская точка, не центр охраняемой территории (OSM way 1078793623; prorus.ru)
    coordinates: { lat: 43.003962, lng: 47.237143 },
    cta: "route",
  },
  // 8
  {
    id: "tarki-tau-viewpoint",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Смотровая площадка Тарки-Тау",
    primaryCategory: "nearby",
    summary: "Место для короткой поездки и панорамного вида на город и окрестности.",
    description:
      "Смотровая площадка Тарки-Тау — место для короткой поездки и панорамного вида на город и окрестности. Хорошо подойдёт для спокойной остановки и неторопливой прогулки.",
    note: TRIP_NOTE,
    facts: [car(20), hl("панорамный вид"), f("duration", "1–2 часа"), f("format", "самостоятельно"), f("best_time", "ближе к закату")],
    photos: [
      photo("tarki-tau-view-generated.jpg", "Вид со склона Тарки-Тау на город и побережье, иллюстрация", GENERATED_ILLUSTRATION),
    ],
    // Смотровая площадка на восточном краю плато (OSM way 83750869 `tourism=viewpoint`; tonkosti.ru «GPS координаты смотровой площадки» — расхождение ≈22 м)
    coordinates: { lat: 42.957371, lng: 47.48234 },
    cta: "route",
  },
  // 9
  {
    id: "boat-trip",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Прогулка на катере",
    primaryCategory: "active",
    summary: "Водная прогулка с видами на природные маршруты региона и остановками для фотографий.",
    description:
      "Водная прогулка с видами на природные маршруты региона и остановками для фотографий. Формат можно выбрать: групповая или индивидуальная прогулка; запись предварительная, а сезон зависит от погоды.",
    facts: [f("duration", "1–2 часа", "both"), hl("по предварительной записи"), f("format", "групповая или индивидуальная"), f("booking", "предварительная"), f("season", "зависит от погоды")],
    photos: [
      photo("boat-trip.jpg", "Лодки с туристами на бирюзовой воде у скал (иллюстрация)", credit("Vasiliy Vavilov", LICENSES.pexels, pexels("boats-on-a-sea-by-a-cliff-11249827")), "50% 70%"),
    ],
    cta: "hotel",
  },
  // 10
  {
    id: "kids-program",
    kind: "hotel",
    origin: "studio",
    published: true,
    title: "Детская программа",
    primaryCategory: "hotel",
    summary: "Игры, небольшие активности и занятия для детей во время отдыха в отеле.",
    description:
      "Игры, небольшие активности и занятия для детей во время отдыха в отеле. Программа проходит в отеле по расписанию, занятия групповые; актуальное расписание можно уточнить на ресепшене.",
    facts: [hl("по расписанию"), hl("для детей"), f("place", "в отеле"), f("format", "групповой"), f("schedule", "уточняется на ресепшене"), f("participation", "для гостей отеля")],
    photos: [photo("kids-program.jpg", "Цветные мелки на бумаге (иллюстрация)", credit("Daniel Watson", LICENSES.cc0, commons("Chalk laying on paper (Unsplash).jpg")))],
    cta: "none",
  },
  // 11
  {
    id: "family-workshop",
    kind: "hotel",
    origin: "studio",
    published: true,
    title: "Семейный мастер-класс",
    primaryCategory: "hotel",
    summary: "Совместное занятие для детей и взрослых, которое можно добавить в спокойный день без поездок.",
    description:
      "Совместное занятие для детей и взрослых, которое можно добавить в спокойный день без поездок. Занятие проходит в отеле, длится 60–90 минут и проводится по предварительной записи.",
    facts: [f("duration", "60–90 минут", "both"), hl("по записи"), f("format", "для всей семьи"), f("booking", "предварительная"), f("place", "в отеле")],
    photos: [photo("family-workshop.jpg", "Руки с глиной за работой (иллюстрация)", credit("Alex Jones", LICENSES.cc0, commons("Pottery and craft (Unsplash).jpg")))],
    cta: "none",
  },
  // 12
  {
    id: "mountain-hike",
    kind: "external",
    origin: "studio",
    published: true,
    title: "Горный маршрут",
    primaryCategory: "active",
    summary: "Маршрут для тех, кто хочет провести часть дня в горах и увидеть регион не только из автомобиля.",
    description:
      "Маршрут для тех, кто хочет провести часть дня в горах и увидеть регион не только из автомобиля. Идти можно в сопровождении; понадобится базовая физическая форма, а продолжительность — 4–6 часов.",
    facts: [f("duration", "4–6 часов", "both"), f("format", "с сопровождением", "both"), f("preparation", "базовая физическая форма"), f("season", "по погоде")],
    photos: [photo("mountain-hike.jpg", "Скалистые горы с осыпями (иллюстрация)", credit("Christian Löhner", LICENSES.cc0, commons("Hiking in the tall mountains (Unsplash).jpg")))],
    cta: "hotel",
  },
];

const legacyPlaces: LeisureSeedPlace[] = [
  // Условные презентационные места: без координат, не привязаны к реальным адресам
  {
    id: "main-square",
    kind: "external",
    origin: "legacy",
    published: false,
    title: "Главная площадь",
    primaryCategory: "nearby",
    summary: "Исторический центр города, архитектура, кафе и атмосфера старого города.",
    description:
      "Исторический центр города, архитектура, кафе и атмосфера старого города.\n\nСюда удобно выйти без плана: пройтись по площади, осмотреть окружающие здания, зайти в кафе и вернуться в отель, когда захочется тишины.",
    facts: [{ type: "travel", placement: "both", minutes: 7, mode: "walk" }],
    photos: [own("square.png", "Главная площадь рядом с отелем «Панорама»")],
    cta: "none",
  },
  {
    id: "city-park",
    kind: "external",
    origin: "legacy",
    published: false,
    title: "Городской парк",
    primaryCategory: "nearby",
    summary: "Зелёные аллеи, тишина и место для прогулки перед началом дня.",
    description:
      "Зелёные аллеи, тишина и место для прогулки перед началом дня.\n\nЗдесь можно спокойно пройтись по дорожкам, посидеть на скамейке в тени деревьев и немного отдохнуть от городской суеты.",
    facts: [{ type: "travel", placement: "both", minutes: 9, mode: "walk" }],
    photos: [own("park.png", "Городской парк рядом с отелем «Панорама»")],
    cta: "none",
  },
  {
    id: "corner-cafe",
    kind: "external",
    origin: "legacy",
    published: false,
    title: "Кофейня на углу",
    primaryCategory: "nearby",
    summary: "Спокойная городская кофейня с завтраками и свежей выпечкой рядом с отелем.",
    description: "Спокойная городская кофейня с завтраками и свежей выпечкой рядом с отелем.\n\nМесто, куда можно зайти за кофе по дороге или встретиться с кем-то без спешки.",
    facts: [{ type: "travel", placement: "both", minutes: 4, mode: "walk" }],
    photos: [own("coffee-shop.png", "Кофейня на углу рядом с отелем «Панорама»")],
    cta: "none",
  },
  // Проверенные реальные объекты Махачкалы (Википедия, Викиданные, OSM; Q2984031, Q106942072, Q60850503). Расстояния и время не указаны
  {
    id: "juma-mosque",
    kind: "external",
    origin: "legacy",
    published: false,
    title: "Центральная Джума-мечеть",
    primaryCategory: "nearby",
    summary: "Центральная мечеть Махачкалы: торжественное открытие состоялось в 1997 году.",
    description:
      "Центральная мечеть Махачкалы. Её торжественное открытие состоялось в 1997 году, а образцом для здания послужила Голубая мечеть.\n\nПеред визитом лучше уточнить правила посещения для гостей.",
    photos: [
      photo("juma-mosque-aerial.jpg", "Центральная Джума-мечеть в Махачкале, вид сверху", credit("Suleymannabiev", LICENSES.bySa4, commons("Makhachkala 01 09 2021 1akdb.jpg"))),
      photo("juma-mosque-facade.jpg", "Здание Центральной Джума-мечети в Махачкале и сквер перед ним", credit("Vyacheslav Bukharov", LICENSES.bySa4, commons("Grand Mosque of Makhachkala (2026-03-17) - 0.jpg"))),
    ],
    coordinates: { lat: 42.9693, lng: 47.494 },
    cta: "route",
  },
  {
    id: "park-october-50",
    kind: "external",
    origin: "legacy",
    published: false,
    title: "Парк имени 50-летия Октября",
    primaryCategory: "nearby",
    summary: "Городской парк, заложенный в 1967 году; его площадь — около 10 гектаров.",
    description:
      "Городской парк, заложенный в 1967 году. Его площадь — около 10 гектаров.\n\nВ парке находится стела, имеющая статус объекта культурного наследия регионального значения.",
    photos: [
      photo(
        "park-october-50-obelisk.jpg",
        "Памятник «Борцам за власть Советов в Дагестане» в парке имени 50-летия Октября",
        credit("Айша Араева", LICENSES.bySa4, commons("Памятник в Собачьем парке.jpg"))
      ),
    ],
    coordinates: { lat: 42.959, lng: 47.5025 },
    cta: "route",
  },
  {
    id: "dagestan-national-museum",
    kind: "external",
    origin: "legacy",
    published: false,
    title: "Национальный музей Республики Дагестан имени Алибека Тахо-Годи",
    primaryCategory: "nearby",
    summary: "Музей с коллекцией около 180 тысяч экспонатов; постоянная экспозиция занимает 19 залов.",
    description: "В основной коллекции музея около 180 тысяч экспонатов, а постоянная экспозиция занимает 19 залов.\n\nМузей размещён в здании «Дом Барятинского-Ванецова».",
    photos: [
      photo(
        "national-museum-building.jpg",
        "Здание «Дом Барятинского-Ванецова», в котором размещён Национальный музей Республики Дагестан",
        credit("Vyacheslav Bukharov", LICENSES.bySa4, commons("Baryatinsky-Vanetsov House in Makhachkala (March 2026) - 0 3.jpg"))
      ),
    ],
    coordinates: { lat: 42.9828, lng: 47.5109 },
    cta: "route",
  },
];

/**
 * Замена трёх фото CC BY-SA на сгенерированные иллюстрации для баз, где каталог уже создан (lib/db/leisureIllustrationsHandoff.ts):
 * объект получает новое фото, только если его список фото в базе — ровно прежнее одно; изменённые владельцем фото не трогаются.
 */
export const leisureIllustrationReplacements: { placeId: string; from: string }[] = [
  { placeId: "matlas-plateau", from: "/images/leisure/matlas-plateau.jpg" },
  { placeId: "sarykum-dune", from: "/images/leisure/sarykum-dune.jpg" },
  { placeId: "tarki-tau-viewpoint", from: "/images/leisure/tarki-tau-view.jpg" },
];

export const leisureSeed: LeisureSeed = {
  places: [...studioPlaces, ...legacyPlaces],
  // Сулакский каньон → Конные прогулки → Вечер у костра
  homeDefault: ["sulak-canyon", "horse-riding", "hotel-campfire"],
  // Прежний первоначальный выбор главной (до каталога в базе): замена на homeDefault — только если база хранит ровно его при версии 0
  legacyHomeSelection: ["main-square", "city-park", "corner-cafe"],
};
