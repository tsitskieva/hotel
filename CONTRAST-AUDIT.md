# Аудит контраста: мелкий текст ниже 4,5:1

Дата: 2026-09-21. Ветка на момент замера: `feat/reviews-credibility` (после правок секции отзывов).
Это **список находок для будущей задачи**, ничего не исправлялось.

Порог: WCAG 2.1 AA, 4,5:1 для обычного текста. Крупным (порог 3:1) считается текст ≥24px
либо ≥18,7px при начертании ≥700 — такие места в список не попали. Графика и элементы
интерфейса (звёзды рейтинга, рамки, иконки) живут по порогу 3:1 и вынесены отдельно.

## Палитра и откуда берутся числа

Токены разрешены браузером в sRGB, контраст посчитан по формуле WCAG:

| Токен | sRGB |
|---|---|
| `--background` | `#fbf6f0` (251,246,240) |
| `--foreground` | `#2b2118` (43,33,24) |
| `--accent` | `#c1622d` (193,98,45) |
| `--accent-deep` | (167,86,41) |
| `--accent-soft` | `#f3e3d3` |
| `--surface-warm` | `#4a3627` (74,54,39) |
| `--surface-dark` | `#2f2218` (47,34,24) |
| `--card` | `#ffffff` |

**Таблица контрастов** (что во что упирается):

| Сочетание | Контраст | AA |
|---|---|---|
| `foreground` 100% на светлом | 14,66 | да |
| `foreground` 70% на светлом | 5,66 | да |
| `foreground` 65% на светлом | 4,83 | да |
| **`foreground` 60% на светлом** | **4,14** | нет |
| **`foreground` 55% на светлом** | **3,58** | нет |
| **`foreground` 50% на светлом** | **3,10** | нет |
| **`accent` 100% на светлом** | **3,87** | нет |
| `accent-deep` 100% на светлом | 4,88 | да |
| **`accent` на `accent-soft`** | **3,31** | нет |
| **белый на `accent`** | **4,16** | нет |
| `background` 60% на `surface-warm` | 4,95 | да |
| **`background` 55% на `surface-warm`** | **4,42** | нет |
| **`accent` на `surface-warm`** | **2,73** | нет |
| `background` 55% на `surface-dark` | 5,34 | да |
| **`accent` на `surface-dark` (ховер)** | **3,71** | нет |
| `background` 100% на градиенте | 4,88 / 6,44 | да |
| **`background` 80% на градиенте** | **3,73** вверху, 4,77 внизу | нет вверху |
| **`background` 75% на градиенте** | **3,48 / 4,40** | нет |
| **`background` 70% на градиенте** | **3,24 / 4,06** | нет |

Границы `65%` и `70%` проходят. То есть **большая часть находок чинится сдвигом
прозрачности на одну ступень**, а `text-accent` — заменой на `text-accent-deep`,
который в проекте уже используется (`components/services/FeatureTeaser.tsx:38`,
вариант `inverse` в `components/ui/Button.tsx:56`).

---

## 1. `text-accent` на светлом фоне — 3,87:1

Самая массовая находка: 70 мест. Это надзаголовки секций, текстовые ссылки-действия,
цены и подписи. Кегль в таблице: `xs` = 12px, `sm` = 14px, `base` = 16px,
«—» = наследуется от родителя, нужно смотреть глазами.

### Надзаголовки секций (`uppercase tracking-wide text-sm text-accent`), 14px

| Файл | Строка |
|---|---|
| `components/landing/Care.tsx` | 26 |
| `components/landing/Faq.tsx` | 42 |
| `components/landing/Location.tsx` | 26 |
| `components/landing/Reviews.tsx` | 127 |
| `components/landing/Rooms.tsx` | 13 |
| `components/rooms-catalog/RoomsIntro.tsx` | 30 |
| `components/rooms/OtherRooms.tsx` | 20 |
| `components/rooms/RoomAmenities.tsx` | 17 |
| `components/rooms/RoomFeature.tsx` | 28 |
| `components/rooms/RoomStory.tsx` | 29 |
| `components/services/ServiceCatalog.tsx` | 43 |
| `components/services/ServicesHero.tsx` | 24 |

### Ссылки и кнопки-текст

| Файл | Строка | Кегль |
|---|---|---|
| `components/booking/BookingDrawer.tsx` | 133, 142 | xs, — |
| `components/booking/ConfirmationMessage.tsx` | 97 | sm |
| `components/booking/ContactFields.tsx` | 36, 120 | —, sm |
| `components/booking/DateCheckPanel.tsx` | 50, 59, 365 | — |
| `components/booking/RoomOptionList.tsx` | 159, 173, 182, 211, 232 | —, sm |
| `components/booking/UpsellList.tsx` | 18, 64, 104 | —, sm |
| `components/layout/Breadcrumbs.tsx` | 23 | — |
| `components/layout/ContactCta.tsx` | 173 | — |
| `components/layout/Header.tsx` | 55, 57 | — |
| `components/landing/Faq.tsx` | 59, 95, 104 | base, — |
| `components/landing/Reviews.tsx` | 279, 284 | base, lg |
| `components/landing/RoomCollectionCard.tsx` | 48, 66 | —, sm |
| `components/landing/Rooms.tsx` | 95, 98 | base, lg |
| `components/rooms-catalog/CatalogNotices.tsx` | 55 | — |
| `components/rooms-catalog/RoomCatalogCard.tsx` | 48, 106, 111, 119, 155, 164 | —, sm |
| `components/rooms-catalog/RoomsCatalog.tsx` | 201 | sm |
| `components/rooms-catalog/RoomsIntro.tsx` | 44 | — |
| `components/rooms-catalog/RoomsStickyBar.tsx` | 45 | sm |
| `components/rooms-catalog/RoomsToolbar.tsx` | 51, 110, 154, 205, 253 | —, xs, sm |
| `components/rooms/OtherRoomCard.tsx` | 17, 31 | lg, sm |
| `components/rooms/OtherRooms.tsx` | 25, 28 | base, lg |
| `components/rooms/RoomAmenities.tsx` | 31 | — |
| `components/rooms/RoomConditions.tsx` | 32, 44 | —, sm |
| `components/rooms/RoomIntro.tsx` | 14 | — |
| `components/landing/Care.tsx` | 72, 75 | base, lg |
| `components/services/ServiceCard.tsx` | 100, 107 | — |
| `components/services/ServiceCategory.tsx` | 60 | — |
| `components/landing/Location.tsx` | 37, 64 | — |

`components/landing/Reviews.tsx:279,284` сейчас не рендерятся: блок `allReviews`
на демо отключён. Починить всё равно нужно — поле включают при адаптации.

**Чинится:** `text-accent` → `text-accent-deep` (4,88:1). Цвет производный от `--accent`,
поэтому при реskin под другой отель он поедет вместе с акцентом сам.

---

## 2. `text-accent` на тёмном `surface-warm` — 2,73:1 (и хуже)

Самые низкие значения на сайте после hero.

| Файл | Строка | Что | Контраст |
|---|---|---|---|
| `components/landing/Location.tsx` | 120 | надзаголовок «РЯДОМ С ОТЕЛЕМ», 14px | 2,73 |
| `components/landing/Location.tsx` | 131, 136 | ссылка «Смотреть все места», 16/18px | 2,73 |
| `components/landing/NearbyPlaceCard.tsx` | 23 | `text-accent/90`, надпись «Прогулки · 7 мин», 12px | **2,48** |
| `components/landing/NearbyPlaceCard.tsx` | 38 | ссылка «Подробнее», `text-accent` + `/70` при ховере | 2,73 / 2,00 |

**Чинится не `accent-deep`** — на тёмном фоне он ещё темнее. Нужен либо светлый вариант
акцента для тёмных панелей, либо `text-background` с прозрачностью.

---

## 3. Прозрачность `foreground` ниже 65% на светлом фоне

| Класс | Контраст | Файлы |
|---|---|---|
| `opacity-60` | 4,14 | `booking/BookingDrawer.tsx:142`, `booking/BookingWidget.tsx:244` (xs), `booking/PriceSummary.tsx:43,53,76` (sm/xs), `booking/RoomOptionList.tsx:71,151`, `booking/UpsellList.tsx:71,107` (xs), `landing/Location.tsx:65`, `landing/RoomCollectionCard.tsx:60` (sm), `layout/HeaderLogoLink.tsx:37`, `rooms-catalog/RoomCardPhotos.tsx:43`, `rooms-catalog/RoomCatalogCard.tsx:51,206`, `rooms-catalog/RoomsSearch.tsx:46` (xs), `rooms/OtherRoomCard.tsx:29` (xs), `rooms/RoomConditions.tsx:34` (xs), `rooms/RoomIntro.tsx:17,63` |
| `opacity-55` | 3,58 | `booking/RoomOptionList.tsx:87`, `rooms-catalog/RoomCatalogCard.tsx:175,185,199,210,213` (все xs), `rooms-catalog/RoomsToolbar.tsx:162,184` (xs) |
| `opacity-50` | 3,10 | `rooms/RoomLightbox.tsx:207` |
| `text-foreground/60` | 4,14 | `layout/Breadcrumbs.tsx:15` (sm) — хлебные крошки |
| `text-foreground/40` | 2,38 | `booking/DateCheckPanel.tsx:315` |

Отдельно: `rooms-catalog/RoomCatalogCard.tsx` — **шесть** подписей 12px при 55%. Это
карточка каталога номеров, то есть основной экран выбора.

**Чинится:** `opacity-60` → `opacity-70` (5,66), `opacity-55` → `opacity-70`.

---

## 4. Светлый текст на тёмном и на градиенте

| Файл | Строка | Класс | Кегль | Контраст |
|---|---|---|---|---|
| `components/landing/DirectBooking.tsx` | 27 | `text-background/70` | 14px | **3,24** вверху градиента |
| `components/landing/DirectBooking.tsx` | 81 | `text-background/75` | 14/16px | **3,48** вверху |
| `components/landing/DirectBooking.tsx` | 44 | `text-background/80` | 16/18px | **3,73** вверху |
| `components/landing/ReviewsTransition.tsx` | 22 | `text-background/55` на `surface-warm` | 15px | **4,42** |
| `components/landing/NewsletterForm.tsx` | 22, 38 | `text-background/70`, `/45` | 14px | 7,73 / **3,50** на `surface-dark` |

Градиент идёт сверху вниз от светлого к тёмному, поэтому **верх секции хуже низа**:
`/80` даёт 3,73 вверху и 4,77 внизу. Считать надо по верхней границе.

Футер (`surface-dark`) проходит везде: даже `/55` даёт 5,34. Единственная проблема там —
ховер, см. ниже.

`NewsletterForm` сейчас выключен (`newsletterEnabled: false`), но `text-background/45` в
плейсхолдере поля — 3,50, чинить при включении.

---

## 5. Ховер-состояния

Ховеры не измеряются массово, найдены чтением кода:

| Файл | Строка | Что | Контраст |
|---|---|---|---|
| `components/landing/Footer.tsx` | 10, 102, 138 | `hover:text-accent` на `surface-dark` | **3,71** |
| `components/landing/NearbyPlaceCard.tsx` | 38 | `hover:text-accent/70` на `surface-warm` | **2,00** |

Ховер в футере делает ссылку **хуже** обычного состояния (было 9,65 при `/80`).

---

## 6. Кнопки

| Файл | Строка | Что | Контраст |
|---|---|---|---|
| `components/ui/Button.tsx` | 53 | `bg-accent text-white`, 14–16px | **4,16** |
| `components/ui/Button.tsx` | 54 | вариант `outline`: `text-accent` на светлом | **3,87** |
| `components/ui/Button.tsx` | 54 | рамка `border-accent/40` | **1,64** (порог для рамок 3:1) |
| `components/booking/GuestCounter.tsx` | 24, 34 | `text-accent` на `bg-accent-soft` | **3,31** |

`Button.tsx:53` — основная кнопка сайта («Проверить даты», «Смотреть номера»).
`Button.tsx:40` — `opacity-60` в disabled-состоянии; к недоступным элементам порог
WCAG не применяется, чинить не нужно.

Вариант `inverse` (`bg-card text-accent-deep`, строка 56) проходит: 5,24.

---

## 7. Графика — порог 3:1, а не 4,5:1

Не находки, но пусть будет зафиксировано, чтобы не чинить лишнего:

| Место | Контраст | Вердикт |
|---|---|---|
| `landing/Reviews.tsx:61` — звёзды `text-accent` | 3,87 | проходит |
| `landing/Reviews.tsx:63` — пустые звёзды `opacity-30` | 1,44 | часть индикатора, фон шкалы |
| `booking/GuestCounter.tsx:25` — `opacity-40` | 2,38 | disabled |
| `booking/RoomOptionList.tsx:159` — `opacity-40` | 2,38 | нужно смотреть, текст это или декор |

---

## Что не покрыто этим списком

1. **Hero и шапка в прозрачной фазе.** Белый текст лежит поверх фотографии
   (`next/image`), контраст зависит от пикселя под буквами и от конкретного снимка,
   который меняется при адаптации. Автоматически не считается. Нужен отдельный проход:
   надпись «ЦЕНТР ГОРОДА», подзаголовок, плашки «4,8 на Яндекс Картах / Завтраки /
   Парковка / Wi-Fi», пункты меню и телефон в шапке. Градиент-затемнение снизу вверх
   там есть, но сверху, где стоит меню, он слабее.
2. **Админка** (`app/admin/**`, `components/admin/**`) — не измерялась: она за
   авторизацией и это внутренний интерфейс, не клиентский сайт. Если нужна — отдельно.
3. **Скрытые состояния**: раскрытый аккордеон FAQ, открытый дропдаун гостей, календарь,
   сообщения об ошибках формы, мобильное меню, лайтбокс галереи. Измерялось только то,
   что отрисовано в покое.
4. **Фокус-кольца** (`focus-visible:outline-accent`) — порог 3:1 к соседним цветам,
   не проверялись.
5. **Тёмная тема** — её в проекте нет.

## Как это мерилось

1. Токены разрешены в браузере через canvas (Tailwind v4 отдаёт цвета в `oklab`,
   текстовый разбор строки даёт мусор — это проверено и отброшено).
2. Контрасты сочетаний посчитаны по формуле WCAG для относительной яркости.
3. Адреса собраны grep-ом по `components/**` и `app/**` без `admin`, затем отсеяны
   строки, где единственный размерный класс заведомо крупный.

Ограничение метода: кегль определялся по классу в той же строке. Там, где в таблице
стоит «—», размер наследуется от родителя и его надо проверить глазами — возможно,
текст крупный и порог для него 3:1.
