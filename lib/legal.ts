import { formatPostalAddress, legalName, primaryStateNumber } from "@/lib/legalFormat";
import type { LegalDetails } from "@/types";

export { formatPostalAddress, legalName };

/**
 * Строка реквизитов для подвала: наименование, ИНН и ОГРН/ОГРНИП через разделитель, только заполненные.
 * Короткая по делу — полный набор живёт в блоке «Реквизиты», сюда выносится минимум, который
 * принято показывать на каждой странице.
 */
export function legalFooterLine(legal: LegalDetails): string {
  const state = primaryStateNumber(legal);
  // Пустое значение не оставляет в строке подпись: нет «ОГРН » и «ИНН » без номера
  return [legalName(legal), legal.inn.trim() ? `ИНН ${legal.inn}` : "", state.value.trim() ? `${state.label} ${state.value}` : ""]
    .filter(Boolean)
    .join(" · ");
}

export interface RequisiteGroup {
  heading: string;
  rows: { label: string; value: string }[];
}

/** Полное наименование: «Общество с ограниченной ответственностью «Панорама»», «Индивидуальный предприниматель Иванов Иван Иванович». Без формы или названия — пусто */
export function legalFullName(legal: LegalDetails): string {
  const form = legal.formLabel.trim();
  const name = legal.name.trim();
  return form && name ? `${form} ${name}` : "";
}

/**
 * Реквизиты для блока «Реквизиты» группами: «Юридическая информация» (организация, полное наименование, ИНН, КПП,
 * ОГРН/ОГРНИП, юридический адрес), «Банковские реквизиты» (расчётный счёт, банк, БИК, корреспондентский счёт) и
 * «Средство размещения» (категория, запись в реестре).
 * Пустые строки выпадают, группа без строк тоже — ни заголовка, ни пустого места. Юридический адрес показывается только
 * если он указан в реквизитах — адрес отеля вместо него не подставляется.
 */
export function legalRequisiteGroups(legal: LegalDetails): RequisiteGroup[] {
  const state = primaryStateNumber(legal);
  const groups: RequisiteGroup[] = [
    {
      heading: "Юридическая информация",
      rows: [
        { label: "Организация", value: legalName(legal) },
        { label: "Полное наименование", value: legalFullName(legal) },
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
    {
      heading: "Средство размещения",
      rows: [
        { label: "Категория", value: legal.category ?? "" },
        { label: "Запись в реестре", value: legal.registry?.number ?? "" },
      ],
    },
  ];
  return groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.value.trim() !== "") }))
    .filter((group) => group.rows.length > 0);
}

/** Все показанные строки всех групп подряд — для «Скопировать реквизиты» */
export function legalRequisiteRows(legal: LegalDetails): { label: string; value: string }[] {
  return legalRequisiteGroups(legal).flatMap((group) => group.rows);
}

/**
 * Те же заполненные строки, что `legalRequisiteRows`, но по смыслу — для блока «Реквизиты»: организация с полным наименованием и
 * юридический адрес отдельно, затем регистрационные данные (ИНН, ОГРН/ОГРНИП, КПП), банковские (банк, расчётный и
 * корреспондентский счета, БИК) и средство размещения (категория, запись в реестре). Значения и правило «пустое не показываем» — те же (строки берутся из `legalRequisiteRows`,
 * а не собираются заново); чего нет — null или пустой список, пустого места и лишних разделителей у вызывающего не будет.
 */
export interface RequisiteLayout {
  organization: { label: string; value: string } | null;
  fullName: { label: string; value: string } | null;
  address: { label: string; value: string } | null;
  registration: { label: string; value: string }[];
  bank: { label: string; value: string }[];
  accommodation: { label: string; value: string }[];
}

const REGISTRATION_LABELS = ["ИНН", "ОГРН", "ОГРНИП", "КПП"] as const;
const BANK_LABELS = ["Банк", "Расчётный счёт", "Корреспондентский счёт", "БИК"] as const;
const ACCOMMODATION_LABELS = ["Категория", "Запись в реестре"] as const;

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
    fullName: one("Полное наименование"),
    address: one("Юридический адрес"),
    registration: many(REGISTRATION_LABELS),
    bank: many(BANK_LABELS),
    accommodation: many(ACCOMMODATION_LABELS),
  };
  // Строка, которой нет в раскладке (появится новое поле реквизитов), не пропадает, а встаёт в последнюю группу
  layout.bank.push(...rows.filter((row) => !placed.has(row.label)));
  return layout;
}

/** Строки раскладки по порядку блоков, пустые блоки выпадают: для текста копирования («Название: значение», блоки через пустую строку) */
export function legalRequisiteColumns(legal: LegalDetails): { label: string; value: string }[][] {
  const { organization, fullName, address, registration, bank, accommodation } = legalRequisiteLayout(legal);
  return [[organization, fullName, address].flatMap((row) => row ?? []), registration, bank, accommodation].filter((block) => block.length > 0);
}
