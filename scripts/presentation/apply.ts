import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { createDocument, listDocuments, reorderDocuments, updateDocument } from "@/lib/db/documents";
import { normalizeLegal, readLegalDetails, readLegalVersion, saveLegalDetails } from "@/lib/db/legalDetails";
import { PRESENTATION_DOCUMENTS, PRESENTATION_LEGAL, PRESENTATION_LEGAL_NO_BANK } from "./data";

/**
 * Применение презентационного набора (реквизиты и четыре документа) к базе — только явным вызовом сценария
 * (`npm run presentation:guests`, проверки). Ничто другое его не вызывает: ни миграции, ни первый запуск, ни
 * `db:ensure-admin`, ни сборка — пустая база фиктивных реквизитов и документов не получает. Данные владельца не
 * перезаписываются:
 * - реквизиты заменяются, только если строка ещё такая, какой её сделал перенос из конфига (владелец её не правил, банковских
 *   полей нет); очищенные владельцем реквизиты не восстанавливаются, правленные — не трогаются;
 * - документы добавляются, только если в базе их нет совсем; есть хоть один — ни один не добавляется, не переименовывается и
 *   не заменяется.
 * Каждая часть сообщает, применена она или пропущена и почему.
 */

export const PRESENTATION_PDF_DIR = path.join(process.cwd(), "scripts", "presentation", "pdf");

export interface PresentationReport {
  legal: string;
  documents: string;
}

export interface PresentationOptions {
  /** Без назначения «Правила проживания» (ссылки «Полные правила» на странице не будет) */
  withoutRulesPurpose?: boolean;
  /** Реквизиты без банковских полей */
  withoutBank?: boolean;
  pdfDir?: string;
}

interface ManifestEntry {
  file: string;
  title: string;
  pdfSha256: string;
}

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export function applyPresentationDataset(db: Database.Database, options: PresentationOptions = {}): PresentationReport {
  const report: PresentationReport = { legal: "", documents: "" };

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

  // Документы
  if (listDocuments(db).length > 0) {
    report.documents = "пропущено: в базе уже есть документы — не добавляются и не меняются";
    return report;
  }
  const dir = options.pdfDir ?? PRESENTATION_PDF_DIR;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8")) as { documents: ManifestEntry[] };
  const ids: string[] = [];
  for (const doc of PRESENTATION_DOCUMENTS) {
    const entry = manifest.documents.find((item) => item.file === doc.file);
    const content = fs.readFileSync(path.join(dir, doc.file));
    if (!entry || entry.pdfSha256 !== sha(content)) {
      throw new Error(`Презентационный PDF ${doc.file} не совпадает с манифестом — пересоберите: npm run presentation:build-pdfs`);
    }
    const created = createDocument(db, { title: doc.title, content, sha256: sha(content) });
    if (!created.ok) throw new Error("не создался презентационный документ (лимит)");
    ids.push(created.document.id);
    const purpose = doc.purpose && !options.withoutRulesPurpose ? doc.purpose : undefined;
    updateDocument(db, created.document.id, 1, { isPublished: true, ...(purpose ? { purpose } : {}) });
  }
  reorderDocuments(db, listDocuments(db).map((d) => d.id), ids);
  report.documents = `применено: ${ids.length} документа, все показаны${options.withoutRulesPurpose ? "" : ", «Правила проживания» назначены"}`;
  return report;
}
