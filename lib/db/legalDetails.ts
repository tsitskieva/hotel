import type Database from "better-sqlite3";
import type { LegalDetails } from "@/types";

/**
 * Строка реквизитов (таблица legal_details) ⇄ LegalDetails и запись с версией. Соединение —
 * параметр: модуль читает и перенос при открытии базы (lib/db/legalDetailsHandoff.ts), поэтому
 * он НЕ ИМПОРТИРУЕТ `@/lib/db` (цикл импортов на пустой базе — задача 19). Сайт читает через
 * getLegalDetails() (lib/legalDetails.ts), а не отсюда.
 *
 * Пустое необязательное значение хранится как NULL, наружу отдаётся "" (КПП, ОГРН) или поля нет
 * (адрес, реестр, категория) — так их понимают потребители LegalDetails (lib/legal.ts).
 *
 * Версия — строка legal_details_version, а не колонка строки реквизитов: очистка удаляет строку,
 * а версия обязана расти дальше, иначе вкладка, открытая до очистки, совпала бы по версии с
 * заново заведёнными данными и затёрла бы их.
 */

interface LegalRow {
  form: "company" | "entrepreneur";
  form_short: string;
  form_label: string;
  name: string;
  inn: string;
  kpp: string | null;
  ogrn: string | null;
  ogrnip: string | null;
  legal_address: string | null;
  registry_number: string | null;
  registry_href: string | null;
  category: string | null;
  account: string | null;
  bank_name: string | null;
  bik: string | null;
  corr_account: string | null;
}

const COLUMNS: (keyof LegalRow)[] = [
  "form",
  "form_short",
  "form_label",
  "name",
  "inn",
  "kpp",
  "ogrn",
  "ogrnip",
  "legal_address",
  "registry_number",
  "registry_href",
  "category",
  "account",
  "bank_name",
  "bik",
  "corr_account",
];

const orNull = (value: string | undefined): string | null => (value === undefined || value.trim() === "" ? null : value);

function rowToLegal(row: LegalRow): LegalDetails {
  const shared = {
    formShort: row.form_short,
    formLabel: row.form_label,
    name: row.name,
    inn: row.inn,
    ...(row.legal_address !== null ? { legalAddress: row.legal_address } : {}),
    ...(row.registry_number !== null
      ? { registry: { number: row.registry_number, ...(row.registry_href !== null ? { href: row.registry_href } : {}) } }
      : {}),
    ...(row.category !== null ? { category: row.category } : {}),
    ...(row.account !== null ? { account: row.account } : {}),
    ...(row.bank_name !== null ? { bankName: row.bank_name } : {}),
    ...(row.bik !== null ? { bik: row.bik } : {}),
    ...(row.corr_account !== null ? { corrAccount: row.corr_account } : {}),
  };
  return row.form === "company"
    ? { form: "company", ...shared, ogrn: row.ogrn ?? "", kpp: row.kpp ?? "" }
    : { form: "entrepreneur", ...shared, ogrnip: row.ogrnip ?? "" };
}

function legalToRow(legal: LegalDetails): LegalRow {
  return {
    form: legal.form,
    form_short: legal.formShort,
    form_label: legal.formLabel,
    name: legal.name,
    inn: legal.inn,
    kpp: legal.form === "company" ? orNull(legal.kpp) : null,
    ogrn: legal.form === "company" ? orNull(legal.ogrn) : null,
    ogrnip: legal.form === "entrepreneur" ? orNull(legal.ogrnip) : null,
    legal_address: orNull(legal.legalAddress),
    registry_number: orNull(legal.registry?.number),
    registry_href: legal.registry?.number?.trim() ? orNull(legal.registry.href) : null,
    category: orNull(legal.category),
    account: orNull(legal.account),
    bank_name: orNull(legal.bankName),
    bik: orNull(legal.bik),
    corr_account: orNull(legal.corrAccount),
  };
}

export function readLegalDetails(database: Database.Database): LegalDetails | null {
  const row = database.prepare(`SELECT ${COLUMNS.join(", ")} FROM legal_details WHERE id = 1`).get() as LegalRow | undefined;
  return row ? rowToLegal(row) : null;
}

/** Версия состояния реквизитов; пока их не записывали ни разу — 0 */
export function readLegalVersion(database: Database.Database): number {
  return (database.prepare("SELECT revision FROM legal_details_version WHERE id = 1").pluck().get() as number | undefined) ?? 0;
}

export interface LegalDetailsForAdmin {
  /** null — реквизитов нет (не указаны или очищены) */
  legal: LegalDetails | null;
  /** Версия, с которой открыта форма: запись сверяет её (saveLegalDetails, clearLegalDetails) */
  version: number;
}

export function readLegalDetailsForAdmin(database: Database.Database): LegalDetailsForAdmin {
  return database.transaction(() => ({ legal: readLegalDetails(database), version: readLegalVersion(database) })).immediate();
}

function setVersion(database: Database.Database, revision: number): void {
  database
    .prepare("INSERT INTO legal_details_version (id, revision) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET revision = excluded.revision")
    .run(revision);
}

function upsertRow(database: Database.Database, legal: LegalDetails): void {
  const row = legalToRow(legal);
  database
    .prepare(
      `INSERT INTO legal_details (id, ${COLUMNS.join(", ")}) VALUES (1, ${COLUMNS.map((c) => `@${c}`).join(", ")})
       ON CONFLICT (id) DO UPDATE SET ${COLUMNS.map((c) => `${c} = excluded.${c}`).join(", ")}`
    )
    .run(row);
}

export type LegalWrite = { ok: true; version: number } | { ok: false; error: "stale" };

/**
 * Записать реквизиты (создать или заменить целиком) одной транзакцией BEGIN IMMEDIATE. `expectedVersion` —
 * версия, с которой открыта форма: состояние успели изменить (другая вкладка, очистка) — отказ `stale`,
 * ничего не пишется. Значения — уже проверенные checkLegalDetails.
 */
export function saveLegalDetails(database: Database.Database, legal: LegalDetails, expectedVersion: number): LegalWrite {
  return database
    .transaction((): LegalWrite => {
      const current = readLegalVersion(database);
      if (current !== expectedVersion) return { ok: false, error: "stale" };
      upsertRow(database, legal);
      setVersion(database, current + 1);
      return { ok: true, version: current + 1 };
    })
    .immediate();
}

/**
 * Очистить реквизиты: строка удаляется, версия растёт. Метка переноса остаётся — конфиг их не вернёт.
 * Реквизитов уже нет (очистили в другой вкладке) — тоже `stale`: владелец решал про данные, которых больше нет.
 */
export function clearLegalDetails(database: Database.Database, expectedVersion: number): LegalWrite {
  return database
    .transaction((): LegalWrite => {
      const current = readLegalVersion(database);
      const exists = database.prepare("SELECT 1 FROM legal_details WHERE id = 1").get() !== undefined;
      if (current !== expectedVersion || !exists) return { ok: false, error: "stale" };
      database.prepare("DELETE FROM legal_details WHERE id = 1").run();
      setVersion(database, current + 1);
      return { ok: true, version: current + 1 };
    })
    .immediate();
}

/** Первая запись при переносе: строка и версия 1. Вызывать в транзакции переноса, когда строки ещё нет */
export function insertLegalDetailsForHandoff(database: Database.Database, legal: LegalDetails): void {
  upsertRow(database, legal);
  setVersion(database, Math.max(readLegalVersion(database), 0) + 1);
}

/** Для проверок: нормализованное представление — как строка вернёт LegalDetails */
export function normalizeLegal(legal: LegalDetails): LegalDetails {
  return rowToLegal(legalToRow(legal));
}
