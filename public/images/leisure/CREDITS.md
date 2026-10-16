# Фотографии «Чем заняться» — происхождение и лицензии

Файлы этой папки — сторонние фотографии с Wikimedia Commons (получены 16 октября 2026 через API; автор, лицензия и содержание кадра
проверены на эту дату) и с Pexels (16 октября 2026; на странице фото стоит «Free», лицензия https://www.pexels.com/license/ не
требует указания автора). Если лицензия файла у источника изменится, использование нужно пересмотреть.

Лицензии: **CC BY-SA 4.0** (https://creativecommons.org/licenses/by-sa/4.0/), **CC BY 2.0**, **CC0 1.0**
(https://creativecommons.org/publicdomain/zero/1.0/), **общественное достояние**, **Pexels License**.

## Публичные подписи: их на странице нет
На `/things-to-do` и в её окнах авторы и лицензии **не показываются** (ни подписей в окне, ни списка источников, ни строки у Hero) —
так решил владелец. Данные об авторстве при этом хранятся у каждого файла (таблица `media_credits`, поле `credit` фото в
`config/things-to-do.seed.ts`, редактор объекта в админке) и без них студийный набор не проходит проверку (`validateLeisureStudio`,
`npm run check:leisure`). Этот документ — внутренняя запись происхождения, а не публичное указание автора.

**Условие для файлов с обязательной подписью.** Файлы под CC BY / CC BY-SA юридически требуют публичного указания автора, поэтому на
странице им не место без подписи. В публичном каталоге таких файлов сейчас нет: Матлас, Сарыкум и Тарки-Тау заменены на сгенерированные
иллюстрации (см. ниже). Остались только скрытые прежние объекты (`juma-mosque-*`, `park-october-50-obelisk`,
`national-museum-building`, CC BY-SA 4.0): на сайт они не выходят, пока скрыты; перед публикацией их нужно заменить.
- **Указание изменений**: файлы уменьшены до ширины 1200–1600 px и пережаты (JPEG); содержание не менялось, обрезка — только
  CSS-кадрированием при показе.
- Других изображений в папке быть не должно: каждый новый файл вносится сюда и в авторство его фото (`check:leisure` сверяет список
  файлов с этим документом).

## Файлы
| Файл | Объект (`id`) | Автор | Лицензия | Страница файла (источник) |
|---|---|---|---|---|
| `sulak-canyon.jpg` | `sulak-canyon` | Nadezhda Moryak | Pexels License | https://www.pexels.com/photo/aerial-view-of-sulak-canyon-dagestan-russia-9675972/ |
| `horse-riding.jpg` | `horse-riding` | Intermountain Region US Forest Service | общественное достояние | https://commons.wikimedia.org/wiki/File:(Elko)_Ruby_Crest_Trail_Horseback_Riding_Recreation_1_(52636705716).jpg |
| `derbent-naryn-kala.jpg` | `derbent` | Arthur Shuraev | Pexels License | https://www.pexels.com/photo/wall-of-naryn-kala-fortress-in-russia-19766719/ |
| `tobot-waterfall.jpg` | `tobot-waterfall` | Ruslan Ataev | Pexels License | https://www.pexels.com/photo/scenic-view-of-the-tobot-waterfall-in-russia-19786512/ |
| `campfire-evening.jpg` | `hotel-campfire` | Sandis Helvigs | CC0 1.0 | https://commons.wikimedia.org/wiki/File:Fire_and_logs_at_night_(Unsplash).jpg |
| `matlas-plateau-generated.jpg` | `matlas-plateau` | сгенерированная иллюстрация | не фотография, сторонней лицензии нет | исходник заказчика `incoming/matlas-plateau.png` |
| `sarykum-dune-generated.jpg` | `sarykum-dune` | сгенерированная иллюстрация | не фотография, сторонней лицензии нет | исходник заказчика `incoming/sarykum-dune.png` |
| `tarki-tau-view-generated.jpg` | `tarki-tau-viewpoint` | сгенерированная иллюстрация | не фотография, сторонней лицензии нет | исходник заказчика `incoming/tarki-tau-view.png` |
| `boat-trip.jpg` | `boat-trip` | Vasiliy Vavilov | Pexels License | https://www.pexels.com/photo/boats-on-a-sea-by-a-cliff-11249827/ |
| `kids-program.jpg` | `kids-program` | Daniel Watson | CC0 1.0 | https://commons.wikimedia.org/wiki/File:Chalk_laying_on_paper_(Unsplash).jpg |
| `family-workshop.jpg` | `family-workshop` | Alex Jones | CC0 1.0 | https://commons.wikimedia.org/wiki/File:Pottery_and_craft_(Unsplash).jpg |
| `mountain-hike.jpg` | `mountain-hike` | Christian Löhner | CC0 1.0 | https://commons.wikimedia.org/wiki/File:Hiking_in_the_tall_mountains_(Unsplash).jpg |
| `hero-dagestan.jpg` | Hero страницы | Nadezhda Moryak | Pexels License | https://www.pexels.com/photo/aerial-view-of-abandoned-ancient-village-of-gamsutl-in-the-mountains-of-dagestan-9674377/ |
| `juma-mosque-aerial.jpg` | `juma-mosque` (скрыт) | Suleymannabiev | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Makhachkala_01_09_2021_1akdb.jpg |
| `juma-mosque-facade.jpg` | `juma-mosque` (скрыт) | Vyacheslav Bukharov | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Grand_Mosque_of_Makhachkala_(2026-03-17)_-_0.jpg |
| `park-october-50-obelisk.jpg` | `park-october-50` (скрыт) | Айша Араева | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Памятник_в_Собачьем_парке.jpg |
| `national-museum-building.jpg` | `dagestan-national-museum` (скрыт) | Vyacheslav Bukharov | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Baryatinsky-Vanetsov_House_in_Makhachkala_(March_2026)_-_0_3.jpg |

Ссылки записаны читаемо; в данных сайта те же адреса закодированы (`%D0…`) и ведут на ту же страницу файла.

## Что изображено и как использовать
Фото **конкретных мест** — снимки именно этих мест (по описаниям у источника и просмотру кадров):
- `sulak-canyon.jpg` — Сулакский каньон, вид сверху на бирюзовую реку (по названию и описанию на странице Pexels);
- `tobot-waterfall.jpg` — водопад Тобот (по названию и описанию на странице Pexels);
- `derbent-naryn-kala.jpg` — стена и башня крепости Нарын-Кала (по названию на странице Pexels; это не вид на город и море);
- `hero-dagestan.jpg` — заброшенный аул Гамсутль на горном гребне (по названию и геометке на странице Pexels): иллюстрация Дагестана для Hero, не привязана к объекту каталога;
- скрытые прежние объекты (`juma-mosque-*`, `park-october-50-obelisk`, `national-museum-building`) — реальные места Махачкалы.

**Нейтральные иллюстрации** — не снимки услуги конкретного оператора и не места отеля. Подпись у фото помечена «иллюстрация», и сайт
не выдаёт их за фото отеля или организатора: `horse-riding.jpg` (всадник на горной тропе), `campfire-evening.jpg` (вечерний костёр),
`boat-trip.jpg` (лодки с туристами на воде у скал в Дагестане, не конкретный маршрут), `kids-program.jpg` (мелки на бумаге), `family-workshop.jpg` (руки с глиной), `mountain-hike.jpg`
(горный маршрут). Для реального отеля их заменяют снимками отеля или партнёра в админке
(«Чем заняться» → объект → «Фотографии»); загруженный файл получает свои автора и лицензию.

## Собственные файлы страницы (вне сторонних источников)
`public/images/things-to-do/guide.jpg` (блок «Экскурсии с гидом») — оптимизированная копия (1600×900, JPEG) исходника заказчика
`incoming/guide.png` (1672×941, PNG; исходники `incoming/guide.png` и `incoming/rooms-cta.png` не менялись и не удалялись; финальная
секция с `rooms-cta` убрана, файл не используется). Автор и права на материал в проекте не зафиксированы — подтверждает заказчик.
Публичной подписи у него нет. Прежнее фото блока гида (компас на карте, CC0) не используется и удалено.

## Сгенерированные иллюстрации (не документальные фотографии)
`matlas-plateau-generated.jpg`, `sarykum-dune-generated.jpg`, `tarki-tau-view-generated.jpg` — изображения, **сгенерированные** по заказу
студии, а не снимки мест. Исходники (PNG 1536×1024) лежат в `incoming/` и не менялись; в сайт подключены оптимизированные копии
(1536 px, JPEG). Внутренняя запись об авторстве (`media_credits`, поле `credit` в `config/things-to-do.seed.ts`, админка) — «Сгенерированная
иллюстрация / не фотография, сторонней лицензии нет»; авторы и лицензии прежних CC BY-SA файлов (Alexey Komarov, Vaccarium, Saintinessa)
им **не приписаны**. Публичных подписей и ссылок нет; в `alt` — слово «иллюстрация». Прежние файлы `matlas-plateau.jpg`,
`sarykum-dune.jpg`, `tarki-tau-view.jpg` удалены. В уже созданных базах объекты переключаются на новые изображения одноразовым переходом
`lib/db/leisureIllustrationsHandoff.ts` (метка `leisure_illustrations`), только если фото объекта — ровно прежнее; фото, изменённые
владельцем, не трогаются. Для реального отеля иллюстрации заменяют снимками отеля или партнёра.

## Что не используется и почему
- Кандидаты с наклейками политической символики, водяными знаками и снимки, относящиеся к другому объекту или региону, не взяты.
  Снимок входа в Национальный музей (`File:Dagestan-056.jpg`) не взят: на нём наклейки с политической символикой.
- У прежних объектов «Главная площадь», «Городской парк», «Кофейня на углу» фото — собственные демо-иллюстрации проекта
  (`/images/{square,park,coffee-shop}.png`), не снимки реальных мест; объекты скрыты.
- Изображения, сгенерированные нейросетью, не используются.
