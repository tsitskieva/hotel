import { getHotelContacts } from "@/lib/hotelContacts";
import type { LegalDetails, PostalAddress } from "@/types";

/** Адрес страницы реквизитов. Ссылка в подвале (строка «ООО · ИНН · ОГРН») и сама страница берут его отсюда. */
export const LEGAL_DETAILS_PATH = "/legal/details";

/**
 * Полный почтовый вид адреса здания: «000000, Город, ул. Центральная, 18».
 *
 * Собирается из того же адреса отеля (HotelContacts.address), который «Расположение» и контакты
 * в подвале показывают коротко. Пустые части выпадают — у отеля без индекса адрес не начнётся
 * с запятой.
 */
export function formatPostalAddress(address: PostalAddress): string {
  return [address.postalCode, address.city, address.street].map((part) => part.trim()).filter(Boolean).join(", ");
}

/** Наименование с формой: «ООО «Панорама»», «ИП Иванов Иван Иванович». */
export function legalName(legal: LegalDetails): string {
  return `${legal.formShort} ${legal.name}`.trim();
}

/** Основной государственный номер: у ООО — ОГРН, у ИП — ОГРНИП. Подпись идёт вместе со значением. */
function primaryStateNumber(legal: LegalDetails): { label: string; value: string } {
  return legal.form === "company"
    ? { label: "ОГРН", value: legal.ogrn }
    : { label: "ОГРНИП", value: legal.ogrnip };
}

/**
 * Строка реквизитов для подвала: наименование, ИНН и ОГРН/ОГРНИП через разделитель.
 * Короткая по делу — полный набор живёт на странице, сюда выносится минимум, который
 * принято показывать на каждой странице.
 */
export function legalFooterLine(legal: LegalDetails): string {
  const state = primaryStateNumber(legal);
  // ОГРН/ОГРНИП владелец может не указать — тогда в строке его нет, а не «ОГРН » с пустым значением
  return [legalName(legal), `ИНН ${legal.inn}`, state.value.trim() ? `${state.label} ${state.value}` : ""]
    .filter(Boolean)
    .join(" · ");
}

export interface LegalRow {
  label: string;
  value: string;
  href?: string;
  external?: boolean;
}

export interface LegalGroup {
  heading: string;
  rows: LegalRow[];
}

export interface RequisiteGroup {
  heading: string;
  rows: { label: string; value: string }[];
}

/**
 * Реквизиты для секции «Реквизиты» на /guests двумя группами: «Юридическая информация» (организация, ИНН, КПП,
 * ОГРН/ОГРНИП, юридический адрес) и «Банковские реквизиты» (расчётный счёт, банк, БИК, корреспондентский счёт).
 * Пустые строки выпадают, группа без строк тоже — ни заголовка, ни пустого места. Юридический адрес показывается только
 * если он указан в реквизитах — адрес отеля вместо него не подставляется (в отличие от строки «Адрес» на /legal/details).
 */
export function legalRequisiteGroups(legal: LegalDetails): RequisiteGroup[] {
  const state = primaryStateNumber(legal);
  const groups: RequisiteGroup[] = [
    {
      heading: "Юридическая информация",
      rows: [
        { label: "Организация", value: legalName(legal) },
        { label: "ИНН", value: legal.inn },
        { label: "КПП", value: legal.form === "company" ? legal.kpp : "" },
        { label: state.label, value: state.value },
        { label: "Юридический адрес", value: legal.legalAddress ?? "" },
      ],
    },
    {
      heading: "Банковские реквизиты",
      rows: [
        { label: "Расчётный счёт", value: legal.account ?? "" },
        { label: "Банк", value: legal.bankName ?? "" },
        { label: "БИК", value: legal.bik ?? "" },
        { label: "Корреспондентский счёт", value: legal.corrAccount ?? "" },
      ],
    },
  ];
  return groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.value.trim() !== "") }))
    .filter((group) => group.rows.length > 0);
}

/** Все показанные строки обеих групп подряд — для «Скопировать реквизиты» */
export function legalRequisiteRows(legal: LegalDetails): { label: string; value: string }[] {
  return legalRequisiteGroups(legal).flatMap((group) => group.rows);
}

/**
 * Те же заполненные строки, что `legalRequisiteRows`, но по смыслу — для блока «Реквизиты» на /contacts: организация и
 * юридический адрес отдельно, затем регистрационные данные (ИНН, ОГРН/ОГРНИП, КПП) и банковские (банк, расчётный и
 * корреспондентский счета, БИК). Значения и правило «пустое не показываем» — те же (строки берутся из `legalRequisiteRows`,
 * а не собираются заново); чего нет — null или пустой список, пустого места и лишних разделителей у вызывающего не будет.
 */
export interface RequisiteLayout {
  organization: { label: string; value: string } | null;
  address: { label: string; value: string } | null;
  registration: { label: string; value: string }[];
  bank: { label: string; value: string }[];
}

const REGISTRATION_LABELS = ["ИНН", "ОГРН", "ОГРНИП", "КПП"] as const;
const BANK_LABELS = ["Банк", "Расчётный счёт", "Корреспондентский счёт", "БИК"] as const;

export function legalRequisiteLayout(legal: LegalDetails): RequisiteLayout {
  const rows = legalRequisiteRows(legal);
  const placed = new Set<string>();
  const one = (label: string) => {
    const row = rows.find((candidate) => candidate.label === label);
    if (row) placed.add(label);
    return row ?? null;
  };
  const many = (labels: readonly string[]) => labels.flatMap((label) => one(label) ?? []);
  const layout: RequisiteLayout = {
    organization: one("Организация"),
    address: one("Юридический адрес"),
    registration: many(REGISTRATION_LABELS),
    bank: many(BANK_LABELS),
  };
  // Строка, которой нет в раскладке (появится новое поле реквизитов), не пропадает, а встаёт в последнюю группу
  layout.bank.push(...rows.filter((row) => !placed.has(row.label)));
  return layout;
}

/** Строки раскладки по порядку блоков, пустые блоки выпадают: для текста копирования («Название: значение», блоки через пустую строку) */
export function legalRequisiteColumns(legal: LegalDetails): { label: string; value: string }[][] {
  const { organization, address, registration, bank } = legalRequisiteLayout(legal);
  return [[...(organization ? [organization] : []), ...(address ? [address] : [])], registration, bank].filter((block) => block.length > 0);
}

const digits = (value: string) => value.replace(/[^+\d]/g, "");

/**
 * Содержание страницы реквизитов группами.
 *
 * Строка без значения и группа без строк выбрасываются: отсутствие категории или записи
 * в реестре не должно оставлять на справочной странице пустую подпись. Поэтому страница
 * ничего не проверяет сама — она рисует то, что пришло.
 */
export function legalGroups(legal: LegalDetails): LegalGroup[] {
  // Фактический адрес и связь — контакты отеля из базы; юридический адрес — из реквизитов (legal)
  const contact = getHotelContacts();
  const state = primaryStateNumber(legal);
  const postalAddress = formatPostalAddress(contact.address);

  const groups: LegalGroup[] = [
    {
      heading: "Организация",
      rows: [
        // Организационная форма не отдельной строкой: она и так стоит первым словом полного
        // наименования, а два одинаковых длинных значения подряд читаются как ошибка вёрстки.
        { label: "Полное наименование", value: `${legal.formLabel} ${legal.name}`.trim() },
        { label: "Сокращённое наименование", value: legalName(legal) },
        { label: "ИНН", value: legal.inn },
        { label: "КПП", value: legal.form === "company" ? legal.kpp : "" },
        { label: state.label, value: state.value },
      ],
    },
    {
      heading: "Адреса",
      // Юридический адрес совпадает с фактическим у большинства ИП и части ООО: поля нет —
      // одна строка «Адрес» вместо пары одинаковых.
      rows: legal.legalAddress
        ? [
            { label: "Юридический адрес", value: legal.legalAddress },
            { label: "Фактический адрес", value: postalAddress },
          ]
        : [{ label: "Адрес", value: postalAddress }],
    },
    {
      // Подвал банковских реквизитов не выводит — они только здесь и на странице «Гостям»
      heading: "Банковские реквизиты",
      rows: [
        { label: "Расчётный счёт", value: legal.account ?? "" },
        { label: "Банк", value: legal.bankName ?? "" },
        { label: "БИК", value: legal.bik ?? "" },
        { label: "Корреспондентский счёт", value: legal.corrAccount ?? "" },
      ],
    },
    {
      heading: "Связь",
      rows: [
        { label: "Телефон", value: contact.phone, href: contact.phone ? `tel:${digits(contact.phone)}` : undefined },
        {
          label: "Электронная почта",
          value: contact.email,
          href: contact.email ? `mailto:${contact.email}` : undefined,
        },
      ],
    },
    {
      heading: "Средство размещения",
      rows: [
        {
          label: "Номер записи в реестре средств размещения",
          value: legal.registry?.number ?? "",
          href: legal.registry?.href || undefined,
          external: Boolean(legal.registry?.href),
        },
        { label: "Категория объекта", value: legal.category ?? "" },
      ],
    },
  ];

  return groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.value.trim() !== "") }))
    .filter((group) => group.rows.length > 0);
}
