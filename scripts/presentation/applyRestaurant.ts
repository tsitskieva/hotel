import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { restaurantConfig } from "@/config/restaurant.config";
import { putMenuFile, readMenuSlot } from "@/lib/db/restaurantMenu";
import { readHours, replaceHours } from "@/lib/db/restaurantHours";
import { PRESENTATION_HOURS, PRESENTATION_MENUS, buildMenuHtml, type RestaurantPresentationVariant } from "./restaurantData";

/**
 * Применение презентационного набора страницы «Ресторан» (часы и три PDF-меню) к базе — только явным вызовом сценария
 * (`npm run presentation:restaurant`, проверки). Ничто другое его не вызывает: ни миграции, ни первый запуск, ни
 * `db:ensure-admin`, ни сборка — пустая база расписаний и файлов не получает. Данные владельца не перезаписываются:
 * - часы применяются, только если их ни разу не сохраняли и не переносили (версия «0»); есть хоть одна версия — ничего не пишется, даже
 *   если поля очищены владельцем («не указано» тоже его решение);
 * - позиция меню заполняется, только если её никто не трогал (версия 0). Позиция, у которой версия больше нуля, нетронутой НЕ
 *   считается: файл уже есть — он не заменяется; файл удалён владельцем (версия растёт и после удаления) — он не возвращается.
 * Каждая часть сообщает, применена она или пропущена и почему. Позиции, которые студия отключила, пропускаются.
 */

export const RESTAURANT_PDF_DIR = path.join(process.cwd(), "scripts", "presentation", "pdf", "restaurant");

export interface RestaurantPresentationReport {
  hours: string;
  /** По позициям меню */
  menu: Record<string, string>;
}

export interface RestaurantPresentationOptions {
  variant?: RestaurantPresentationVariant;
  pdfDir?: string;
}

/** Какие позиции меню показывает вариант стенда */
const VARIANT_MENUS: Record<RestaurantPresentationVariant, readonly string[]> = {
  full: ["main", "breakfast", "bar"],
  "no-menu": [],
  weekly: ["main", "bar"],
  empty: [],
};

interface ManifestEntry {
  file: string;
  slot: string;
  htmlSha256: string;
  pdfSha256: string;
}

const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

export function applyRestaurantPresentation(db: Database.Database, options: RestaurantPresentationOptions = {}): RestaurantPresentationReport {
  const variant = options.variant ?? "full";
  const report: RestaurantPresentationReport = { hours: "", menu: {} };

  // Часы
  if (variant === "empty") {
    report.hours = "не применялись (вариант «пусто»: владелец ещё ничего не вносил)";
  } else if (readHours(db).version !== "0") {
    report.hours = "пропущено: часы уже сохраняли или переносили — не перезаписываются";
  } else {
    const set = PRESENTATION_HOURS[variant];
    const saved = replaceHours(db, { restaurant: set.restaurant, ...(restaurantConfig.breakfast ? { breakfast: set.breakfast } : {}) }, "0");
    report.hours = saved.ok ? "применено" : "пропущено: часы изменились во время применения";
  }

  // Меню
  const dir = options.pdfDir ?? RESTAURANT_PDF_DIR;
  const wanted = VARIANT_MENUS[variant];
  const manifest = fs.existsSync(path.join(dir, "manifest.json"))
    ? (JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8")) as { documents: ManifestEntry[] })
    : null;
  for (const doc of PRESENTATION_MENUS) {
    if (!wanted.includes(doc.slot)) {
      report.menu[doc.slot] = variant === "empty" ? "не применялась (вариант «пусто»)" : "не входит в вариант";
      continue;
    }
    if (!restaurantConfig.menu.items.some((item) => item.slot === doc.slot)) {
      report.menu[doc.slot] = "пропущено: студия не предусмотрела эту позицию";
      continue;
    }
    const state = readMenuSlot(db, doc.slot);
    if (state.revision > 0) {
      report.menu[doc.slot] = state.bytes === null ? "пропущено: файл был удалён владельцем — не возвращается" : "пропущено: файл уже загружен — не заменяется";
      continue;
    }
    const entry = manifest?.documents.find((item) => item.file === doc.file);
    if (!entry) throw new Error(`Нет файла ${doc.file} в манифесте ${dir}. Соберите PDF: npm run presentation:build-restaurant-pdfs`);
    const content = fs.readFileSync(path.join(dir, doc.file));
    if (sha(content) !== entry.pdfSha256 || sha(buildMenuHtml(doc)) !== entry.htmlSha256) {
      throw new Error(`PDF «${doc.title}» не соответствует данным (restaurantData.ts). Пересоберите: npm run presentation:build-restaurant-pdfs`);
    }
    const put = putMenuFile(db, doc.slot, 0, { content, sha256: sha(content) });
    report.menu[doc.slot] = put.ok ? "применено" : "пропущено: позиция изменилась во время применения";
  }
  return report;
}
