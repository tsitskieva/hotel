/**
 * PDF-документы страницы «Гостям»: пределы, проверка файла, адрес и безопасное имя при скачивании.
 * Без базы и без Node-API — файл читают и сервер, и браузер (подсказки формы).
 */

/** Размер одного документа, байт */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** Документов на сайте всего, скрытые тоже */
export const MAX_DOCUMENTS = 20;
/** Название, символов */
export const MAX_DOCUMENT_TITLE = 120;

/** Общий срок чтения тела, мс (10 МБ по медленному каналу) */
export const DOCUMENT_READ_TOTAL_MS = 120_000;
/** Простой клиента без новых байтов, мс */
export const DOCUMENT_READ_IDLE_MS = 20_000;
/** Загрузок документов одновременно; сверх — сразу 503, тело не читается */
export const DOCUMENT_UPLOAD_SLOTS = 2;

/**
 * Назначение документа. Единственное значение — «Правила проживания»: на него ссылается
 * «Полные правила проживания →» на /guests. Назначение уникально среди всех документов, скрытых тоже.
 */
export const DOCUMENT_PURPOSES = ["stay_rules"] as const;
export type DocumentPurpose = (typeof DOCUMENT_PURPOSES)[number];
export const DOCUMENT_PURPOSE_LABELS: Record<DocumentPurpose, string> = {
  stay_rules: "Правила проживания",
};

/** Публичный адрес документа: /documents/<id>.pdf. id — 24 hex, строка проверяется до обращения к базе */
export const DOCUMENT_URL_PREFIX = "/documents/";
export const DOCUMENT_FILE_NAME = /^([0-9a-f]{24})\.pdf$/;
export const DOCUMENT_ID = /^[0-9a-f]{24}$/;

export const documentUrl = (id: string): string => `${DOCUMENT_URL_PREFIX}${id}.pdf`;

/**
 * Режимы выдачи одного и того же адреса: без параметра — просмотр (`Content-Disposition: inline`), с `?download=1` —
 * явное скачивание (`attachment`). Любое другое значение параметра — просмотр. Адрес документа от режима не зависит
 * и при замене файла не меняется.
 */
export const DOCUMENT_DOWNLOAD_QUERY = "download=1";
export const documentDownloadHref = (href: string): string => `${href}?${DOCUMENT_DOWNLOAD_QUERY}`;
export const isDownloadRequest = (searchParams: URLSearchParams): boolean => searchParams.get("download") === "1";

/** «245 КБ», «1,2 МБ»: размер для списка документов */
export function formatDocumentSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} МБ`;
}

export type PdfCheck = { ok: true } | { ok: false; code: "not_pdf" | "truncated" };

/**
 * Поверхностная проверка формата по содержимому, а не по имени и заявленному типу:
 * файл начинается с `%PDF-1.x` / `%PDF-2.x`, а в последних 1024 байтах есть `startxref <число> %%EOF` с
 * числом не дальше конца файла. Это отсекает не-PDF с расширением .pdf и обрезанные при передаче файлы.
 *
 * Чего проверка НЕ делает: не разбирает структуру, не гарантирует, что файл откроется, не ищет
 * скрипты и вложения, не обезвреживает и не заменяет антивирус. Файл, прошедший проверку, но не
 * открывающийся, владелец увидит сам — кнопкой «Открыть» в админке. Разбор PDF библиотекой
 * (pdf-lib, pdfjs) не подключён намеренно: это тяжёлая зависимость и разбор чужого файла внутри
 * сервера, а выигрыш для файла, который загружает сам владелец, невелик.
 */
export function checkPdfBytes(data: Uint8Array): PdfCheck {
  const head = Buffer.from(data.subarray(0, 8)).toString("latin1");
  if (!/^%PDF-[12]\.\d/.test(head)) return { ok: false, code: "not_pdf" };
  const tail = Buffer.from(data.subarray(Math.max(0, data.length - 1024))).toString("latin1");
  const matches = [...tail.matchAll(/startxref\s+(\d+)\s*%%EOF/g)];
  const last = matches.at(-1);
  if (!last || Number(last[1]) >= data.length) return { ok: false, code: "truncated" };
  return { ok: true };
}

/** Название документа из ввода: пробелы сжаты, управляющие символы убраны. null — пусто или длиннее предела */
export function parseDocumentTitle(input: string): string | null {
  const title = input.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
  if (!title || [...title].length > MAX_DOCUMENT_TITLE) return null;
  return title;
}

/**
 * Имя для скачивания из названия документа: без путей, управляющих и направляющих символов, без точек
 * в начале. Путь файла от пользователя нигде не используется — файла на диске нет вовсе.
 */
export function documentFileName(title: string): string {
  const base = title
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    // Ведущие точки и пробелы — до упора: «.. ..» после замены слэшей остался бы скрытым именем «..»
    .replace(/^[.\s]+/, "");
  const clipped = [...base].slice(0, 100).join("").trim();
  return `${clipped || "Документ"}.pdf`;
}

/** RFC 5987: всё, кроме attr-char, — процентами */
const encodeRfc5987 = (value: string) =>
  encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * Заголовок Content-Disposition: запасное ASCII-имя (для старых клиентов) и `filename*` с настоящим
 * названием. В заголовок попадают только безопасные символы: кавычки, переводы строк и слэши исключены.
 */
export function contentDisposition(title: string, kind: "inline" | "attachment" = "inline"): string {
  const name = documentFileName(title);
  const asciiBase = name.slice(0, -".pdf".length).replace(/[^A-Za-z0-9._ -]+/g, "_").replace(/^[._ ]+/, "").trim();
  // Название целиком не латиницей («Правила проживания») — запасное имя нейтральное
  const ascii = /[A-Za-z0-9]/.test(asciiBase) ? `${asciiBase}.pdf` : "document.pdf";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(name)}`;
}
