import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { insertLegalDetailsForHandoff, readLegalDetails } from "@/lib/db/legalDetails";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import type { LegalDetails } from "@/types";

/**
 * Перенос реквизитов организации из конфига (`siteConfig.legal`) в базу (таблица legal_details).
 * Вызывается из lib/db.ts при каждом открытии базы и по той же причине, что соседние переходы,
 * НЕ ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'legal_details' в legacy_handoff. Она решает, сделан ли перенос:
 * - метка есть — функция выходит, конфиг не читается. Правки владельца и очистка реквизитов
 *   перенос не трогают никогда: очищенные реквизиты не возвращаются из конфига при следующем
 *   открытии базы, заново их вводят в админке;
 * - метки нет, строки нет (новая база или первый запуск этого кода) — один раз, одной транзакцией
 *   BEGIN IMMEDIATE с повторной проверкой метки под блокировкой (базу разом открывают воркеры сборки
 *   и `db:ensure-admin`): строка из конфига, затем метка. Значения переносятся как есть, без правки
 *   и без проверки формата номеров — ничего не теряется и открытие базы не падает из-за чужого ИНН.
 *   В конфиге реквизитов нет — метка ставится без строки: у отеля их просто нет;
 * - метки нет, а строка есть (метку потеряли или реквизиты завёл код без метки) — строка не
 *   переписывается, ставится только метка.
 *
 * Отказ — только когда конфиг не может быть строкой (нет наименования, ИНН или формы): исключение,
 * транзакция откатывается целиком (ни строки, ни метки), открытие базы падает с перечнем причин.
 */

const MARKER_KEY = "legal_details";

export class LegalDetailsHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[legal] перенос реквизитов в базу остановлен, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

function problems(legal: LegalDetails): string[] {
  const reasons: string[] = [];
  const form: string = legal.form;
  if (form !== "company" && form !== "entrepreneur") reasons.push(`legal.form «${form}»: допустимо company или entrepreneur`);
  for (const key of ["formShort", "formLabel", "name", "inn"] as const) {
    if (typeof legal[key] !== "string" || legal[key].trim() === "") reasons.push(`legal.${key}: пусто`);
  }
  return reasons;
}

/** Перенос сделан: метка есть */
export function legalDetailsSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

type HandoffOutcome = { kind: "imported" } | { kind: "empty" } | { kind: "adopted" };

/**
 * Перенести реквизиты в базу, если это ещё не сделано. `seed` — источник для первого переноса;
 * по умолчанию конфиг этого отеля (параметр — для `npm run check:guests`; null — реквизитов в конфиге нет).
 */
export function handoffLegalDetails(database: Database.Database, seed: LegalDetails | null = siteConfig.legal ?? null): void {
  if (legalDetailsSwitched(database)) return;

  const outcome = database
    .transaction((): HandoffOutcome | null => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (legalDetailsSwitched(database)) return null;

      if (readLegalDetails(database)) {
        writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString(), adopted: true });
        return { kind: "adopted" };
      }
      if (!seed) {
        writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString(), empty: true });
        return { kind: "empty" };
      }
      const reasons = problems(seed);
      if (reasons.length > 0) throw new LegalDetailsHandoffRefusal(reasons);
      insertLegalDetailsForHandoff(database, seed);
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString() });
      return { kind: "imported" };
    })
    .immediate();

  if (!outcome) return;
  if (outcome.kind === "imported") console.info("[legal] реквизиты организации перенесены из конфига в базу");
  else if (outcome.kind === "empty") console.info("[legal] в конфиге реквизитов нет: у отеля их пока не указано, владелец вводит их в админке");
  else console.info("[legal] метка переноса реквизитов поставлена: строка в базе уже есть и не переписывается");
}
