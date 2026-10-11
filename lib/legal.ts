import { siteConfig } from "@/config/site.config";
import { getHotelContacts } from "@/lib/hotelContacts";
import { resolveLinkHref } from "@/lib/links";
import type { LegalDetails, PostalAddress } from "@/types";

/** Адрес страницы реквизитов. Ссылка в подвале и сама страница берут его отсюда. */
export const LEGAL_DETAILS_PATH = "/legal/details";

/**
 * Ссылки группы «Документы» подвала с готовыми адресами.
 *
 * Мёртвый пункт хуже отсутствующего, поэтому выпадают: ссылка без собственного адреса и без
 * доступной заглушки (рубильник demoStubs.enabled выключен) и «Реквизиты» при отсутствии
 * раздела `legal` — страница реквизитов без данных отдаёт 404. Пустой список — нет группы.
 */
export function footerDocumentLinks(): { label: string; href: string }[] {
  const { footer, legal } = siteConfig;
  return footer.documents.links.flatMap((link) => {
    const href = resolveLinkHref(link.href, link.stub);
    if (!href || (href === LEGAL_DETAILS_PATH && !legal)) return [];
    return [{ label: link.label, href }];
  });
}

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
  return [legalName(legal), `ИНН ${legal.inn}`, `${state.label} ${state.value}`].join(" · ");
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
