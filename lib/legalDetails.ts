import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import {
  clearLegalDetails,
  readLegalDetails,
  readLegalDetailsForAdmin,
  saveLegalDetails,
  type LegalDetailsForAdmin,
  type LegalWrite,
} from "@/lib/db/legalDetails";
import type { LegalDetails } from "@/types";

/**
 * Реквизиты организации — единственный источник для подвала, страницы /legal/details и секции
 * «Реквизиты» на /guests (таблица legal_details). Серверные компоненты зовут getLegalDetails();
 * из конфига (`siteConfig.legal`) они не читаются: там лежат только исходные значения для переноса
 * (lib/db/legalDetailsHandoff.ts).
 *
 * null — реквизитов нет (не указаны или очищены владельцем): подвал не выводит строку,
 * `/legal/details` отдаёт 404, секции на /guests нет. Контакты отеля вместо них не подставляются.
 */
export function getLegalDetails(): LegalDetails | null {
  return readLegalDetails(db);
}

/** Реквизиты для редактора в админке — с версией, которую форма пришлёт при сохранении */
export function getLegalDetailsForAdmin(): LegalDetailsForAdmin {
  return readLegalDetailsForAdmin(db);
}

/**
 * Сохранить реквизиты владельца (значения уже проверены checkLegalDetails) и обновить сайт.
 *
 * Строка реквизитов стоит в подвале каждой страницы, а часть страниц собрана заранее
 * (`/legal/details`, `/info/*`, `/_not-found`): без сброса они показывали бы старые данные до
 * следующей сборки. Поэтому после записи сбрасывается весь кеш страниц — как после контактов.
 */
export function saveLegal(legal: LegalDetails, expectedVersion: number): LegalWrite {
  const result = saveLegalDetails(db, legal, expectedVersion);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Очистить реквизиты целиком и обновить сайт */
export function clearLegal(expectedVersion: number): LegalWrite {
  const result = clearLegalDetails(db, expectedVersion);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
