import { legalRequisiteColumns, legalRequisiteLayout } from "@/lib/legal";
import type { LegalDetails } from "@/types";

/** Колонка блока «Реквизиты»: заголовок (если значение есть) и строки «подпись — значение» под ним */
export interface RequisitesColumn {
  title: string | null;
  rows: { label: string; value: string }[];
}

/** Содержание блока «Реквизиты» — общее для /contacts и /guests (components/layout/RequisitesBlock.tsx) */
export interface RequisitesView {
  /** Левая колонка: юридический адрес с подписью (под логотипом отеля); null — адрес не указан */
  address: { label: string; value: string } | null;
  /** Центральная колонка: название юридического лица — заголовок, ниже ИНН, ОГРН/ОГРНИП, КПП; null — нет ни названия, ни номеров */
  entity: RequisitesColumn | null;
  /** Правая колонка: название банка — заголовок, ниже расчётный и корреспондентский счета, БИК; null — банковских полей нет */
  bank: RequisitesColumn | null;
  /** Текст для «Скопировать реквизиты»: «Название: значение» по заполненным полям, группы разделены пустой строкой */
  copyText: string;
}

/**
 * Реквизиты из общего источника (`getLegalDetails()`) в виде трёх колонок. Только заполненные поля: нет названия банка —
 * банковская колонка без заголовка, нет колонки — её места нет; ничего не придумывается. null — показывать нечего.
 */
export function buildRequisitesView(legal: LegalDetails | null): RequisitesView | null {
  const layout = legal ? legalRequisiteLayout(legal) : null;
  const bankName = layout?.bank.find((row) => row.label === "Банк") ?? null;
  const entity: RequisitesColumn | null =
    layout && (layout.organization || layout.registration.length > 0)
      ? { title: layout.organization?.value ?? null, rows: layout.registration }
      : null;
  const bank: RequisitesColumn | null =
    layout && layout.bank.length > 0 ? { title: bankName?.value ?? null, rows: layout.bank.filter((row) => row !== bankName) } : null;
  // Колонка из одного заголовка без строк — тоже колонка (название банка без счетов не теряется)
  if (!legal || !layout || !(layout.address || entity || bank)) return null;
  return {
    address: layout.address,
    entity,
    bank,
    // Состав и порядок текста копирования: организация и адрес, регистрационные данные, банк
    copyText: legalRequisiteColumns(legal)
      .map((block) => block.map((row) => `${row.label}: ${row.value}`).join("\n"))
      .join("\n\n"),
  };
}
