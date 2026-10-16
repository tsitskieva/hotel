import { siteConfig } from "@/config/site.config";
import type { RestaurantMenuSlot } from "@/lib/restaurantMenu";

/**
 * ПРЕЗЕНТАЦИОННЫЙ НАБОР страницы «Ресторан» для демо-стенда «Панорама»: часы (два текстовых поля) и три PDF-меню, чтобы страница на показе
 * выглядела действующей. Это отдельный явный сценарий (`npm run presentation:restaurant`, scripts/presentation/applyRestaurant.ts),
 * а НЕ seed: ни `db:ensure-admin`, ни миграции, ни первый запуск, ни сборка его не применяют, пустая база расписаний и файлов не
 * получает, данные владельца сценарий не перезаписывает.
 *
 * ПРОИСХОЖДЕНИЕ ДАННЫХ (публичных плашек нет — фиксируется здесь и в документации):
 * - Блюда и цены в меню ВЫМЫШЛЕНЫ (так же, как вымышленные реквизиты в наборе «Гостям»): это не меню какого-либо заведения и не
 *   данные реального отеля. Цены круглые, в рублях. Бренды, производители и названия чужих заведений не упоминаются.
 * - В файлах НЕТ расписаний, часов работы и условий завтрака (платный он или включён): часы живут только в расписаниях
 *   владельца, условия — в конфиге студии и данных услуг. Так PDF не становятся третьей копией (проверяет `check:restaurant`).
 * - Часы в сценарии — обычный текст в двух полях: ресторан «Ежедневно 07:30–23:00», завтрак «Ежедневно 07:30–11:00» — завтрак совпадает со
 *   свободными текстами услуги «Завтрак» и блока «Сервис и забота» (7:30–11:00), поэтому на стенде расхождения нет. Часы ресторана —
 *   демо-значение: подтверждённых нет.
 */

export type RestaurantPresentationVariant = "full" | "no-menu" | "weekly" | "empty";

/** Часы — обычный текст, как его вводит владелец (до 80 символов); `empty` — ничего не применяется (владелец ещё ничего не вносил) */
export interface PresentationHours {
  restaurant: string;
  breakfast: string;
}

export const PRESENTATION_HOURS: Record<Exclude<RestaurantPresentationVariant, "empty">, PresentationHours> = {
  full: { restaurant: "Ежедневно 07:30–23:00", breakfast: "Ежедневно 07:30–11:00" },
  "no-menu": { restaurant: "Ежедневно 07:30–23:00", breakfast: "Ежедневно 07:30–11:00" },
  // Разные часы по дням, закрытие после полуночи в пятницу и субботу, выходной в воскресенье; завтрак — каждый день
  weekly: { restaurant: "Пн–Чт 12:00–23:00, Пт–Сб 12:00–01:00, Вс — выходной", breakfast: "Ежедневно 07:30–11:00" },
};

export interface MenuItem {
  name: string;
  /** Состав в одну строку; необязателен */
  note?: string;
  /** Цена в рублях */
  price: number;
}

export interface PresentationMenuDocument {
  slot: RestaurantMenuSlot;
  /** Имя файла в scripts/presentation/pdf/restaurant */
  file: string;
  /** Заголовок в шапке PDF (совпадает с подписью позиции в конфиге студии) */
  title: string;
  sections: { heading: string; items: MenuItem[] }[];
}

export const PRESENTATION_MENUS: PresentationMenuDocument[] = [
  {
    slot: "main",
    file: "osnovnoe-menyu.pdf",
    title: "Основное меню",
    sections: [
      {
        heading: "Закуски",
        items: [
          { name: "Салат с печёной свёклой и козьим сыром", note: "руккола, грецкий орех, медово-горчичная заправка", price: 480 },
          { name: "Тартар из лосося", note: "авокадо, каперсы, ржаные крутоны", price: 690 },
          { name: "Паштет из куриной печени", note: "брусничный конфитюр, тосты из бриоши", price: 420 },
          { name: "Сырная тарелка", note: "три сорта сыра, мёд, виноград, орехи", price: 760 },
        ],
      },
      {
        heading: "Супы",
        items: [
          { name: "Крем-суп из тыквы", note: "имбирь, тыквенные семечки, сливки", price: 380 },
          { name: "Куриный бульон с лапшой", note: "домашняя лапша, зелень", price: 340 },
          { name: "Борщ с говядиной", note: "сметана, чёрный хлеб с чесноком", price: 420 },
        ],
      },
      {
        heading: "Горячие блюда",
        items: [
          { name: "Филе судака с картофельным пюре", note: "соус из белого вина, укроп", price: 890 },
          { name: "Говяжья щека, томлённая в красном вине", note: "пюре из сельдерея, жареный лук", price: 960 },
          { name: "Куриная грудка с травами", note: "овощи на гриле, соус из лимона", price: 640 },
          { name: "Паста с грибами и сливками", note: "белые грибы, пармезан", price: 560 },
          { name: "Овощное рагу с булгуром", note: "сезонные овощи, зелёное масло", price: 520 },
        ],
      },
      {
        heading: "Десерты",
        items: [
          { name: "Чизкейк с ягодным соусом", price: 360 },
          { name: "Шоколадный фондан с мороженым", price: 420 },
          { name: "Яблочный штрудель", note: "ванильный соус", price: 340 },
        ],
      },
    ],
  },
  {
    slot: "breakfast",
    file: "zavtraki.pdf",
    title: "Завтраки",
    sections: [
      {
        heading: "Каши",
        items: [
          { name: "Овсяная каша на молоке", note: "ягоды, мёд, орехи", price: 240 },
          { name: "Гречневая каша с маслом", price: 220 },
          { name: "Рисовая каша с тыквой", note: "корица, изюм", price: 250 },
        ],
      },
      {
        heading: "Яйца и горячее",
        items: [
          { name: "Омлет с сыром и зеленью", price: 320 },
          { name: "Яйца пашот на тосте", note: "авокадо, голландский соус", price: 420 },
          { name: "Сырники со сметаной", note: "варенье на выбор", price: 340 },
          { name: "Блинчики с творогом", note: "сметана или джем", price: 320 },
        ],
      },
      {
        heading: "Выпечка и холодное",
        items: [
          { name: "Круассан с маслом и джемом", price: 180 },
          { name: "Тарелка свежих фруктов", price: 360 },
          { name: "Йогурт с гранолой и ягодами", price: 290 },
        ],
      },
      {
        heading: "Напитки",
        items: [
          { name: "Кофе: эспрессо, американо, капучино, латте", price: 190 },
          { name: "Чай чёрный, зелёный, травяной", note: "чайник", price: 220 },
          { name: "Свежевыжатый апельсиновый сок", price: 280 },
        ],
      },
    ],
  },
  {
    slot: "bar",
    file: "barnaya-karta.pdf",
    title: "Барная карта",
    sections: [
      {
        heading: "Кофе и чай",
        items: [
          { name: "Эспрессо", price: 150 },
          { name: "Капучино", price: 210 },
          { name: "Флэт уайт", price: 230 },
          { name: "Чай с облепихой и имбирём", note: "чайник", price: 320 },
        ],
      },
      {
        heading: "Лимонады и морсы",
        items: [
          { name: "Домашний лимонад с базиликом", price: 280 },
          { name: "Морс клюквенный", note: "кувшин 0,5 л", price: 330 },
          { name: "Имбирный лимонад с цитрусами", price: 290 },
        ],
      },
      {
        heading: "Вино",
        items: [
          { name: "Белое сухое, домашнее", note: "бокал 150 мл", price: 420 },
          { name: "Красное полусухое, домашнее", note: "бокал 150 мл", price: 420 },
          { name: "Игристое брют", note: "бокал 125 мл", price: 520 },
        ],
      },
      {
        heading: "Коктейли",
        items: [
          { name: "Лимонный шорли", note: "лимонный сок, содовая, мята", price: 380 },
          { name: "Ягодный спритц", note: "игристое, ягодный сироп, апельсин", price: 540 },
        ],
      },
    ],
  },
];

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const price = (value: number) => `${value.toLocaleString("ru-RU").replace(/ /g, " ")} ₽`;

/** HTML позиции меню; его хэш хранит манифест, поэтому правка данных без пересборки PDF видна проверке */
export function buildMenuHtml(doc: PresentationMenuDocument): string {
  const body = doc.sections
    .map(
      (section) => `<section><h2>${esc(section.heading)}</h2>${section.items
        .map((item) => `<div class="row"><div class="name">${esc(item.name)}${item.note ? `<span class="note">${esc(item.note)}</span>` : ""}</div><div class="dots"></div><div class="price">${price(item.price)}</div></div>`)
        .join("")}</section>`
    )
    .join("\n");
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>${esc(doc.title)}</title>
<style>
  @page { size: A4; margin: 16mm 20mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: "Helvetica Neue", Arial, "Liberation Sans", sans-serif; font-size: 10.5pt; line-height: 1.35; color: #2b2118; margin: 0; }
  header { border-bottom: 1px solid #c9b8a6; padding-bottom: 10pt; margin-bottom: 14pt; text-align: center; }
  .brand { font-size: 10pt; letter-spacing: .16em; text-transform: uppercase; color: #8a6a4f; }
  h1 { font-family: Georgia, "Times New Roman", serif; font-size: 26pt; line-height: 1.15; margin: 6pt 0 0; font-weight: 600; }
  h2 { font-family: Georgia, "Times New Roman", serif; font-size: 14pt; margin: 14pt 0 5pt; color: #8a4a2c; font-weight: 600; }
  .row { display: flex; align-items: baseline; gap: 6pt; margin: 0 0 5pt; break-inside: avoid; }
  .name { flex: 0 1 72%; font-weight: 500; }
  .note { display: block; font-weight: 400; font-size: 9.5pt; color: #6d5a49; margin-top: 1pt; }
  .dots { flex: 1 1 auto; border-bottom: 1px dotted #c9b8a6; transform: translateY(-3pt); min-width: 12pt; }
  .price { flex: 0 0 auto; font-variant-numeric: tabular-nums; font-weight: 600; }
  footer { margin-top: 14pt; padding-top: 8pt; border-top: 1px solid #c9b8a6; font-size: 9pt; color: #6d5a49; text-align: center; }
</style></head><body>
<header><div class="brand">Ресторан отеля «${esc(siteConfig.business.name.replace(/^Отель\s*«?|»$/g, ""))}»</div><h1>${esc(doc.title)}</h1></header>
${body}
<footer>Цены указаны в рублях. Состав блюд можно уточнить у официанта.</footer>
</body></html>
`;
}
