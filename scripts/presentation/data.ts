import { guestsPageConfig } from "@/config/guests-page.config";
import { hotelContactsSeed, siteConfig } from "@/config/site.config";
import { formatPostalAddress, legalName } from "@/lib/legal";
import type { LegalDetails } from "@/types";

/**
 * ПРЕЗЕНТАЦИОННЫЙ НАБОР для демо-стенда «Панорама»: вымышленные реквизиты и четыре документа, чтобы сайт на показе
 * выглядел действующим городским отелем. Это отдельный явный сценарий (`npm run presentation:guests`, scripts/
 * presentation/apply.ts), а НЕ seed: ни `db:ensure-admin`, ни миграции, ни первый запуск, ни сборка его не применяют, пустая
 * база фиктивных документов и реквизитов не получает, существующие реквизиты и документы владельца он не перезаписывает.
 *
 * ПРОИСХОЖДЕНИЕ ДАННЫХ (публичных плашек нет — фиксируется здесь и в документации):
 * - Реквизиты вымышлены. Это не данные какой-либо организации и не взяты из реестров. Коды региона в ИНН и ОГРН — «00»:
 *   такого субъекта не существует, поэтому совпасть с настоящим ИНН или ОГРН набор не может. Контрольные цифры ИНН и ОГРН
 *   рассчитаны по алгоритмам ФНС, ключи расчётного и корреспондентского счетов — по алгоритму ЦБ (ключ по последним трём
 *   цифрам БИК), БИК с кодом региона «00» не существует. Банк назван вымышленным именем.
 * - Название организации — «ООО «Панорама»», как в подвале и в настройках шаблона; юридический адрес — то же здание, что
 *   адрес отеля в настройках шаблона (индекс, город, улица из hotelContactsSeed), с номером помещения.
 * - Условия в документах — только те, что уже стоят на странице «Гостям» и в форме заявки: время заезда и выезда и
 *   дополнительное место берутся из stayPolicy, четыре краткие правила — из конфига страницы. Новых сроков, сумм, штрафов и
 *   процентов нет: что зависит от тарифа, так и сказано. Тексты политики и согласия — краткие общие формулировки для показа,
 *   не юридическая экспертиза.
 */

export const PRESENTATION_LEGAL: LegalDetails = {
  form: "company",
  formShort: "ООО",
  formLabel: "Общество с ограниченной ответственностью",
  name: "«Панорама»",
  inn: "0078062130",
  kpp: "007801001",
  ogrn: "1230078062136",
  legalAddress: `${formatPostalAddress(hotelContactsSeed.location.address)}, помещение 2`,
  category: "Три звезды",
  account: "40702810100001234567",
  bankName: "АО «Береговой банк»",
  bik: "040000771",
  corrAccount: "30101810100000000771",
};

/** Те же реквизиты без банковских полей — для варианта стенда «без банка» */
export const PRESENTATION_LEGAL_NO_BANK: LegalDetails = (() => {
  const { account, bankName, bik, corrAccount, ...rest } = PRESENTATION_LEGAL;
  void account;
  void bankName;
  void bik;
  void corrAccount;
  return rest as LegalDetails;
})();

export interface PresentationDocument {
  /** Имя файла в scripts/presentation/pdf */
  file: string;
  /** Название документа на сайте и в шапке PDF */
  title: string;
  /** Назначение: на этот документ ссылается «Полные правила проживания →» */
  purpose?: "stay_rules";
  /** Разделы документа: заголовок и абзацы / пункты списка */
  sections: { heading: string; paragraphs?: string[]; bullets?: string[] }[];
}

const policy = siteConfig.stayPolicy;
const hotelName = siteConfig.business.name;
const hotelAddress = `${formatPostalAddress(hotelContactsSeed.location.address)}`;

const rulesSection = guestsPageConfig.sections.find((s) => s.kind === "rules");
const rulePoints =
  rulesSection?.kind === "rules"
    ? rulesSection.points.map((p) => (typeof p.text === "function" ? p.text({ checkIn: policy.checkIn, checkOut: policy.checkOut, extraBed: policy.extraBed }) : p.text))
    : [];

const contactNote = "Контакты отеля указаны на сайте.";

export const PRESENTATION_DOCUMENTS: PresentationDocument[] = [
  {
    file: "pravila-prozhivaniya.pdf",
    title: "Правила проживания",
    purpose: "stay_rules",
    sections: [
      { heading: "Общие положения", paragraphs: [`Настоящие правила действуют для гостей отеля «Панорама», расположенного по адресу: ${hotelAddress}.`] },
      {
        heading: "Заезд и выезд",
        paragraphs: [
          `Заезд ${policy.checkIn}, выезд ${policy.checkOut}.`,
          "Если вам нужен ранний заезд или поздний выезд, сообщите об этом заранее. Возможность зависит от загрузки отеля.",
        ],
      },
      { heading: "Документы при заселении", paragraphs: ["При заселении необходим документ, удостоверяющий личность."] },
      { heading: "Дети и дополнительные места", paragraphs: ["Размещение с детьми доступно.", `Дополнительное место — ${policy.extraBed}.`] },
      { heading: "Животные", paragraphs: ["Возможность проживания с животными необходимо согласовать с отелем заранее."] },
      { heading: "Поведение в отеле", bullets: rulePoints },
      { heading: "Вопросы", paragraphs: [`По вопросам проживания обращайтесь к администратору отеля. ${contactNote}`] },
    ],
  },
  {
    file: "usloviya-bronirovaniya.pdf",
    title: "Условия бронирования, оплаты и отмены",
    sections: [
      {
        heading: "Как забронировать номер",
        paragraphs: [
          "Выберите даты и номер, укажите гостей и телефон и отправьте заявку на сайте. Предварительную стоимость мы показываем до отправки заявки, доступность проверяем при оформлении.",
        ],
      },
      { heading: "Подтверждение бронирования", paragraphs: ["Бронь считается подтверждённой, когда её подтвердил отель. До подтверждения стоимость и наличие номера предварительные."] },
      { heading: "Способы оплаты", paragraphs: ["Оплата на сайте не требуется. Условия оплаты зависят от выбранного тарифа — отель сообщает их отдельно."] },
      { heading: "Предоплата", paragraphs: ["Необходимость предоплаты зависит от выбранного тарифа. Условия оплаты отель сообщает до подтверждения бронирования."] },
      { heading: "Изменение дат", paragraphs: ["Чтобы изменить даты, свяжитесь с отелем по телефону или через мессенджер. Условия изменения зависят от выбранного тарифа."] },
      { heading: "Отмена бронирования и возврат средств", paragraphs: ["Условия отмены бронирования и возврата средств зависят от выбранного тарифа и сообщаются при подтверждении бронирования."] },
    ],
  },
  {
    file: "politika-konfidencialnosti.pdf",
    title: "Политика конфиденциальности",
    sections: [
      {
        heading: "Оператор",
        paragraphs: [`Оператор персональных данных — ${legalName(PRESENTATION_LEGAL)}, ИНН ${PRESENTATION_LEGAL.inn}, ОГРН ${PRESENTATION_LEGAL.form === "company" ? PRESENTATION_LEGAL.ogrn : ""}, адрес: ${PRESENTATION_LEGAL.legalAddress}.`],
      },
      { heading: "Какие данные", paragraphs: ["Данные, которые гость указывает в заявке на бронирование: имя, телефон, даты поездки, состав гостей, выбранные номера и услуги."] },
      { heading: "Цели обработки", paragraphs: ["Рассмотрение заявки, подтверждение бронирования и связь с гостем по заявке."] },
      { heading: "Хранение", paragraphs: ["Данные хранятся не дольше, чем это необходимо для указанных целей."] },
      { heading: "Права гостя", paragraphs: [`Вы можете запросить уточнение или удаление своих данных и отозвать согласие, обратившись к оператору. ${contactNote}`] },
    ],
  },
  {
    file: "soglasie-na-obrabotku-pd.pdf",
    title: "Согласие на обработку персональных данных",
    sections: [
      {
        heading: "Согласие",
        paragraphs: [
          `Я, действуя свободно, своей волей и в своём интересе, даю согласие ${legalName(PRESENTATION_LEGAL)} (ИНН ${PRESENTATION_LEGAL.inn}, ОГРН ${PRESENTATION_LEGAL.form === "company" ? PRESENTATION_LEGAL.ogrn : ""}, адрес: ${PRESENTATION_LEGAL.legalAddress}) на обработку моих персональных данных: имя, телефон, даты поездки, состав гостей и иные сведения, указанные в заявке на бронирование.`,
        ],
      },
      { heading: "Цели", paragraphs: ["Рассмотрение заявки, подтверждение бронирования и связь со мной по заявке."] },
      { heading: "Действия с данными", paragraphs: ["Сбор, запись, хранение, использование и удаление персональных данных."] },
      { heading: "Срок и отзыв", paragraphs: [`Согласие действует до достижения целей обработки либо до его отзыва. Отозвать согласие можно обращением к оператору. ${contactNote}`] },
    ],
  },
];

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Страница документа: HTML, из которого Chrome печатает PDF. Чистая функция данных — манифест хранит её хэш */
export function buildDocumentHtml(doc: PresentationDocument): string {
  const legal = PRESENTATION_LEGAL;
  const requisites = [
    legalName(legal),
    `ИНН ${legal.inn}`,
    legal.form === "company" ? `КПП ${legal.kpp}` : "",
    legal.form === "company" ? `ОГРН ${legal.ogrn}` : "",
    legal.legalAddress ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
  const body = doc.sections
    .map(
      (section, index) => `<section><h2>${index + 1}. ${esc(section.heading)}</h2>${(section.paragraphs ?? []).map((p) => `<p>${esc(p)}</p>`).join("")}${
        section.bullets ? `<ul>${section.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""
      }</section>`
    )
    .join("\n");
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>${esc(doc.title)}</title>
<style>
  @page { size: A4; margin: 18mm 18mm 20mm; }
  * { box-sizing: border-box; }
  body { font-family: "Helvetica Neue", Arial, "Liberation Sans", sans-serif; font-size: 11pt; line-height: 1.5; color: #2b2118; margin: 0; }
  header { border-bottom: 1px solid #c9b8a6; padding-bottom: 8pt; margin-bottom: 18pt; }
  .brand { font-size: 10pt; letter-spacing: .12em; text-transform: uppercase; color: #8a6a4f; }
  h1 { font-size: 20pt; line-height: 1.2; margin: 6pt 0 0; }
  h2 { font-size: 12.5pt; margin: 16pt 0 4pt; }
  p, li { margin: 0 0 5pt; }
  ul { margin: 0 0 5pt; padding-left: 16pt; }
  footer { margin-top: 28pt; padding-top: 8pt; border-top: 1px solid #c9b8a6; font-size: 9pt; color: #6d5a49; }
</style></head><body>
<header><div class="brand">${esc(hotelName)}</div><h1>${esc(doc.title)}</h1></header>
${body}
<footer>${esc(requisites)}</footer>
</body></html>
`;
}
