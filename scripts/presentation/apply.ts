import path from "node:path";
import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { normalizeLegal, readLegalDetails, readLegalVersion, saveLegalDetails } from "@/lib/db/legalDetails";
import { PRESENTATION_LEGAL, PRESENTATION_LEGAL_NO_BANK } from "./data";

/**
 * Применение презентационного набора (реквизиты) к базе — только явным вызовом сценария (`npm run presentation:guests`, проверки).
 * Ничто другое его не вызывает: ни миграции, ни первый запуск, ни `db:ensure-admin`, ни сборка — пустая база фиктивных реквизитов не
 * получает. Реквизиты заменяются, только если строка ещё такая, какой её сделал перенос из конфига (владелец её не правил, банковских
 * полей нет); очищенные владельцем реквизиты не восстанавливаются, правленные — не трогаются. Отчёт говорит, применено или пропущено и почему.
 *
 * Документы сайта набор не трогает: они уже в базе (lib/db/documentsHandoff.ts). PDF в scripts/presentation/pdf остаются образцами старых
 * файлов для проверки переноса (`npm run check:documents`).
 */

export const PRESENTATION_PDF_DIR = path.join(process.cwd(), "scripts", "presentation", "pdf");

export interface PresentationReport {
  legal: string;
}

export interface PresentationOptions {
  /** Реквизиты без банковских полей */
  withoutBank?: boolean;
}

export function applyPresentationDataset(db: Database.Database, options: PresentationOptions = {}): PresentationReport {
  const report: PresentationReport = { legal: "" };

  // Реквизиты
  const current = readLegalDetails(db);
  const seed = siteConfig.legal;
  if (!current) {
    report.legal = "пропущено: реквизитов в базе нет (очищены владельцем или не указаны) — не восстанавливаются";
  } else if (!seed || JSON.stringify(current) !== JSON.stringify(normalizeLegal(seed))) {
    report.legal = "пропущено: реквизиты уже изменены владельцем — не перезаписываются";
  } else {
    const saved = saveLegalDetails(db, options.withoutBank ? PRESENTATION_LEGAL_NO_BANK : PRESENTATION_LEGAL, readLegalVersion(db));
    report.legal = saved.ok ? "применено" : "пропущено: реквизиты изменились во время применения";
  }

  return report;
}
