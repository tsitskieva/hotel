import { z } from "zod";
import type { LegalDetails } from "@/types";

/**
 * Проверка и приведение реквизитов организации (таблица legal_details). Без базы: правило одно
 * для редактора в админке (PUT /api/admin/legal-details). Перенос из конфига значения не
 * проверяет и не меняет — он сохраняет их как есть (lib/db/legalDetailsHandoff.ts), чтобы ничего
 * не потерять и чтобы открытие базы не падало из-за формата чужого номера.
 *
 * Строгость — ровно та, что защищает сайт: обязательны наименование и ИНН нужной длины (10 цифр
 * у организации, 12 у предпринимателя), остальные номера — необязательны, но если указаны, то
 * цифрами нужной длины. Контрольные суммы не проверяются: формат достаточен, а отказ реальному
 * ИНН из-за нашей ошибки хуже пропущенной опечатки.
 */

export const LEGAL_LIMITS = {
  name: 200,
  formShort: 20,
  formLabel: 100,
  address: 300,
  registryNumber: 60,
  url: 300,
  category: 80,
  bankName: 150,
} as const;

/** Предприниматель: форма не вводится, а задаётся — у неё одно написание */
export const ENTREPRENEUR_FORM = { short: "ИП", label: "Индивидуальный предприниматель" } as const;
/** Что подставить в поля формы организации, пока владелец не ввёл своё */
export const COMPANY_FORM_DEFAULT = { short: "ООО", label: "Общество с ограниченной ответственностью" } as const;

export type LegalField =
  | "form"
  | "formShort"
  | "formLabel"
  | "name"
  | "inn"
  | "kpp"
  | "ogrn"
  | "ogrnip"
  | "legalAddress"
  | "registryNumber"
  | "registryHref"
  | "category"
  | "account"
  | "bankName"
  | "bik"
  | "corrAccount";

/** Значения формы — строки, как их видит владелец */
export interface LegalFormValues {
  form: "company" | "entrepreneur";
  formShort: string;
  formLabel: string;
  name: string;
  inn: string;
  kpp: string;
  ogrn: string;
  ogrnip: string;
  legalAddress: string;
  registryNumber: string;
  registryHref: string;
  category: string;
  account: string;
  bankName: string;
  bik: string;
  corrAccount: string;
}

export type LegalFieldErrors = Partial<Record<LegalField, string>>;

const editText = z.string().max(LEGAL_LIMITS.url + 50);

/**
 * Тело PUT /api/admin/legal-details: все поля формы и версия, с которой она открыта (лишний
 * ключ — отказ). Значения полей другой формы (КПП у предпринимателя) допустимы и отбрасываются.
 */
export const legalDetailsEditSchema = z.strictObject({
  version: z.number().int().min(0),
  form: z.enum(["company", "entrepreneur"]),
  formShort: editText,
  formLabel: editText,
  name: editText,
  inn: editText,
  kpp: editText,
  ogrn: editText,
  ogrnip: editText,
  legalAddress: editText,
  registryNumber: editText,
  registryHref: editText,
  category: editText,
  account: editText,
  bankName: editText,
  bik: editText,
  corrAccount: editText,
});

/** Одна строка без управляющих символов и повторных пробелов */
const tidy = (value: string) => value.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();

/** Номер без пробелов и дефисов, внутри — только цифры */
function parseDigits(input: string, length: number, label: string, required: boolean): { ok: true; value: string } | { ok: false; error: string } {
  const value = input.replace(/[\s-]/g, "");
  if (!value) return required ? { ok: false, error: `Укажите ${label}` } : { ok: true, value: "" };
  if (!/^\d+$/.test(value)) return { ok: false, error: `${label}: только цифры` };
  if (value.length !== length) return { ok: false, error: `${label}: ${length} цифр, сейчас ${value.length}` };
  return { ok: true, value };
}

/** Адрес записи в реестре: http(s); без схемы — дописать https:// */
function parseHref(input: string): { ok: true; value: string } | { ok: false; error: string } {
  const text = input.trim();
  if (!text) return { ok: true, value: "" };
  const candidate = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: "Проверьте ссылку" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "Ссылка должна начинаться с http:// или https://" };
  return { ok: true, value: url.toString() };
}

const BRACKETS_ERROR = "Уберите квадратные скобки: на сайте не должно быть заглушек";

/** Поля, которые форма показывает и сохраняет. Значения полей другой формы отбрасываются, и скобка в них ничему не мешает */
const COMMON_TEXT_FIELDS = ["name", "inn", "legalAddress", "registryNumber", "registryHref", "category", "account", "bankName", "bik", "corrAccount"] as const;
const COMPANY_TEXT_FIELDS = ["formShort", "formLabel", "kpp", "ogrn"] as const;
const ENTREPRENEUR_TEXT_FIELDS = ["ogrnip"] as const;

function limited(value: string, max: number, label: string, errors: LegalFieldErrors, field: LegalField): string {
  if (value.length > max) errors[field] = `${label} длиннее ${max} символов`;
  return value;
}

export function checkLegalDetails(
  input: LegalFormValues
): { ok: true; value: LegalDetails } | { ok: false; errors: LegalFieldErrors } {
  const errors: LegalFieldErrors = {};
  const company = input.form === "company";

  const name = limited(tidy(input.name), LEGAL_LIMITS.name, "Наименование", errors, "name");
  if (!name) errors.name = company ? "Укажите наименование организации" : "Укажите фамилию, имя и отчество";

  let formShort: string = ENTREPRENEUR_FORM.short;
  let formLabel: string = ENTREPRENEUR_FORM.label;
  if (company) {
    formShort = limited(tidy(input.formShort), LEGAL_LIMITS.formShort, "Форма", errors, "formShort");
    formLabel = limited(tidy(input.formLabel), LEGAL_LIMITS.formLabel, "Форма", errors, "formLabel");
    if (!formShort) errors.formShort = "Укажите форму, например «ООО»";
    if (!formLabel) errors.formLabel = "Укажите форму полностью";
  }

  const inn = parseDigits(input.inn, company ? 10 : 12, "ИНН", true);
  if (!inn.ok) errors.inn = inn.error;
  const kpp = company ? parseDigits(input.kpp, 9, "КПП", false) : { ok: true as const, value: "" };
  if (!kpp.ok) errors.kpp = kpp.error;
  const ogrn = company ? parseDigits(input.ogrn, 13, "ОГРН", false) : { ok: true as const, value: "" };
  if (!ogrn.ok) errors.ogrn = ogrn.error;
  const ogrnip = company ? { ok: true as const, value: "" } : parseDigits(input.ogrnip, 15, "ОГРНИП", false);
  if (!ogrnip.ok) errors.ogrnip = ogrnip.error;

  const legalAddress = limited(tidy(input.legalAddress), LEGAL_LIMITS.address, "Адрес", errors, "legalAddress");
  const registryNumber = limited(tidy(input.registryNumber), LEGAL_LIMITS.registryNumber, "Номер", errors, "registryNumber");
  const category = limited(tidy(input.category), LEGAL_LIMITS.category, "Категория", errors, "category");
  // Банковские реквизиты: необязательные, строками (ведущие нули сохраняются); без справочников и сверок
  const account = parseDigits(input.account, 20, "Расчётный счёт", false);
  if (!account.ok) errors.account = account.error;
  const bik = parseDigits(input.bik, 9, "БИК", false);
  if (!bik.ok) errors.bik = bik.error;
  const corrAccount = parseDigits(input.corrAccount, 20, "Корреспондентский счёт", false);
  if (!corrAccount.ok) errors.corrAccount = corrAccount.error;
  const bankName = limited(tidy(input.bankName), LEGAL_LIMITS.bankName, "Название банка", errors, "bankName");
  const href = parseHref(input.registryHref);
  if (!href.ok) errors.registryHref = href.error;
  else if (href.value.length > LEGAL_LIMITS.url) errors.registryHref = `Ссылка длиннее ${LEGAL_LIMITS.url} символов`;
  else if (href.value && !registryNumber) errors.registryHref = "Ссылка без номера записи не показывается — укажите номер или очистите ссылку";

  // Заглушка вида «[Название]» не должна попасть на сайт. Важнее других ошибок поля: у ИНН иначе было бы «только цифры»
  for (const field of [...COMMON_TEXT_FIELDS, ...(company ? COMPANY_TEXT_FIELDS : ENTREPRENEUR_TEXT_FIELDS)]) {
    if (/[[\]]/.test(input[field])) errors[field] = BRACKETS_ERROR;
  }

  if (
    Object.keys(errors).length > 0 ||
    !inn.ok ||
    !kpp.ok ||
    !ogrn.ok ||
    !ogrnip.ok ||
    !href.ok ||
    !account.ok ||
    !bik.ok ||
    !corrAccount.ok
  ) {
    return { ok: false, errors };
  }

  const shared = {
    formShort,
    formLabel,
    name,
    inn: inn.value,
    ...(legalAddress ? { legalAddress } : {}),
    ...(registryNumber ? { registry: { number: registryNumber, ...(href.value ? { href: href.value } : {}) } } : {}),
    ...(category ? { category } : {}),
    ...(account.value ? { account: account.value } : {}),
    ...(bankName ? { bankName } : {}),
    ...(bik.value ? { bik: bik.value } : {}),
    ...(corrAccount.value ? { corrAccount: corrAccount.value } : {}),
  };
  return {
    ok: true,
    value: company
      ? { form: "company", ...shared, ogrn: ogrn.value, kpp: kpp.value }
      : { form: "entrepreneur", ...shared, ogrnip: ogrnip.value },
  };
}

/** Значения формы по сохранённым реквизитам; нет реквизитов — пустая форма организации с типовой формой */
export function legalToFormValues(legal: LegalDetails | null): LegalFormValues {
  if (!legal) {
    return {
      form: "company",
      formShort: COMPANY_FORM_DEFAULT.short,
      formLabel: COMPANY_FORM_DEFAULT.label,
      name: "",
      inn: "",
      kpp: "",
      ogrn: "",
      ogrnip: "",
      legalAddress: "",
      registryNumber: "",
      registryHref: "",
      category: "",
      account: "",
      bankName: "",
      bik: "",
      corrAccount: "",
    };
  }
  const company = legal.form === "company";
  return {
    form: legal.form,
    formShort: company ? legal.formShort : COMPANY_FORM_DEFAULT.short,
    formLabel: company ? legal.formLabel : COMPANY_FORM_DEFAULT.label,
    name: legal.name,
    inn: legal.inn,
    kpp: company ? legal.kpp : "",
    ogrn: company ? legal.ogrn : "",
    ogrnip: company ? "" : legal.ogrnip,
    legalAddress: legal.legalAddress ?? "",
    registryNumber: legal.registry?.number ?? "",
    registryHref: legal.registry?.href ?? "",
    category: legal.category ?? "",
    account: legal.account ?? "",
    bankName: legal.bankName ?? "",
    bik: legal.bik ?? "",
    corrAccount: legal.corrAccount ?? "",
  };
}
