import { legalRequisiteColumns, legalRequisiteLayout } from "@/lib/legal";
import type { LegalDetails } from "@/types";

export interface RequisiteValue {
  label: string;
  value: string;
}

/** Колонка блока «Реквизиты»: заголовок (если значение есть) и строки «подпись — значение» под ним */
export interface RequisitesColumn {
  title: RequisiteValue | null;
  /** Полное наименование под заголовком; есть только у колонки организации */
  subtitle: RequisiteValue | null;
  rows: RequisiteValue[];
}

/** Содержание блока «Реквизиты» — общее для /contacts и /guests (components/layout/RequisitesBlock.tsx) */
export interface RequisitesView {
  /** Левая колонка: юридический адрес с подписью (под логотипом отеля); null — адрес не указан */
  address: RequisiteValue | null;
  /** Центральная колонка: название юридического лица — заголовок, ниже полное наименование, ИНН, ОГРН/ОГРНИП, КПП; null — нет ни названия, ни номеров */
  entity: RequisitesColumn | null;
  /** Правая колонка: название банка — заголовок, ниже расчётный и корреспондентский счета, БИК; null — банковских полей нет */
  bank: RequisitesColumn | null;
  /** Строка под колонками: «Категория: … · Запись в реестре № …»; null — обоих полей нет */
  accommodation: {
    category: string | null;
    /** `href` — адрес записи, если владелец его указал */
    registry: { number: string; href: string | null } | null;
  } | null;
  /** Текст для «Скопировать реквизиты»: «Название: значение» по заполненным полям, группы разделены пустой строкой */
  copyText: string;
}

/**
 * Реквизиты из общего источника (`getLegalDetails()`) в виде трёх колонок и строки средства размещения. Только заполненные поля: нет
 * названия банка — банковская колонка без заголовка, нет колонки — её места нет; ничего не придумывается. null — показывать нечего.
 */
export function buildRequisitesView(legal: LegalDetails | null): RequisitesView | null {
  const layout = legal ? legalRequisiteLayout(legal) : null;
  const bankName = layout?.bank.find((row) => row.label === "Банк") ?? null;
  const entity: RequisitesColumn | null =
    layout && (layout.organization || layout.registration.length > 0)
      ? { title: layout.organization, subtitle: layout.fullName, rows: layout.registration }
      : null;
  const bank: RequisitesColumn | null =
    layout && layout.bank.length > 0 ? { title: bankName, subtitle: null, rows: layout.bank.filter((row) => row !== bankName) } : null;
  const category = legal?.category?.trim() || null;
  const registryNumber = legal?.registry?.number.trim() || null;
  const accommodation =
    category || registryNumber ? { category, registry: registryNumber ? { number: registryNumber, href: legal?.registry?.href?.trim() || null } : null } : null;
  // Колонка из одного заголовка без строк — тоже колонка (название банка без счетов не теряется)
  if (!legal || !layout || !(layout.address || entity || bank || accommodation)) return null;
  return {
    address: layout.address,
    entity,
    bank,
    accommodation,
    // Состав и порядок текста копирования: организация и адрес, регистрационные данные, банк, средство размещения
    copyText: legalRequisiteColumns(legal)
      .map((block) => block.map((row) => `${row.label}: ${row.value}`).join("\n"))
      .join("\n\n"),
  };
}
