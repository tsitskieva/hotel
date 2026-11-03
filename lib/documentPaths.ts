/**
 * Системные документы и адреса документов. Лёгкий модуль без базы и текстов: его импортируют и клиентские компоненты (форма
 * заявки), а тексты в их бандл не попадают.
 *
 * Название и адрес системного документа закреплены здесь, владелец меняет только текст и «Кратко о документе».
 */

export const SYSTEM_DOCUMENT_ROLES = ["privacy", "consent", "booking_terms", "stay_rules", "cookies"] as const;
export type SystemDocumentRole = (typeof SYSTEM_DOCUMENT_ROLES)[number];

export interface SystemDocument {
  role: SystemDocumentRole;
  slug: string;
  title: string;
  /** Прежний адрес заглушки `/info/<stubSlug>` */
  stubSlug: string;
}

/** Порядок — начальный порядок документов на сайте и в админке */
export const SYSTEM_DOCUMENTS: readonly SystemDocument[] = [
  { role: "privacy", slug: "privacy", title: "Политика обработки персональных данных", stubSlug: "privacy" },
  { role: "consent", slug: "personal-data-consent", title: "Согласие на обработку персональных данных", stubSlug: "consent" },
  { role: "booking_terms", slug: "booking", title: "Условия бронирования, оплаты и отмены", stubSlug: "booking" },
  { role: "stay_rules", slug: "stay-rules", title: "Правила проживания", stubSlug: "stay-rules" },
  { role: "cookies", slug: "cookies", title: "Файлы cookie и внешние сервисы", stubSlug: "cookies" },
];

export const systemDocument = (role: SystemDocumentRole): SystemDocument => SYSTEM_DOCUMENTS.find((doc) => doc.role === role) as SystemDocument;

/** Адрес страницы документа */
export const documentHref = (slug: string): string => `/documents/${slug}`;
/** Адрес PDF документа; `?download=1` — скачивание (lib/documentFile.ts) */
export const documentPdfHref = (slug: string): string => `/documents/${slug}/pdf`;
export const systemDocumentHref = (role: SystemDocumentRole): string => documentHref(systemDocument(role).slug);

/** Якоря разделов страницы «Гостям»: на них ведут подвал, крошки документа и прежний адрес реквизитов */
export const GUESTS_DOCUMENTS_ANCHOR = "documents";
export const GUESTS_REQUISITES_ANCHOR = "requisites";
export const GUESTS_DOCUMENTS_HREF = `/guests#${GUESTS_DOCUMENTS_ANCHOR}`;
export const GUESTS_REQUISITES_HREF = `/guests#${GUESTS_REQUISITES_ANCHOR}`;

/** Название системного документа внутри фразы подписи у галочки: «Принимаю условия бронирования, оплаты и отмены» */
export function systemDocumentLinkLabel(role: SystemDocumentRole): string {
  const { title } = systemDocument(role);
  return title.charAt(0).toLocaleLowerCase("ru-RU") + title.slice(1);
}

/** Предпросмотр черновика или старой редакции: страница как у гостя, только под сессией. `preview` занят этим адресом */
export const DOCUMENT_PREVIEW_SEGMENT = "preview";
export const documentPreviewHref = (id: string, edition?: number): string =>
  `/documents/${DOCUMENT_PREVIEW_SEGMENT}/${id}${edition === undefined ? "" : `?edition=${edition}`}`;

/** Редакция, с которой согласился гость по заявке, со значениями полей на тот момент: только под сессией */
export const documentAcceptanceHref = (id: string, requestId: number): string => `/documents/${DOCUMENT_PREVIEW_SEGMENT}/${id}?acceptance=${requestId}`;

/** Системный документ, заменивший заглушку `/info/<stubSlug>`; нет — заглушка остаётся прежней */
export const systemDocumentForStub = (stubSlug: string): SystemDocument | null => SYSTEM_DOCUMENTS.find((doc) => doc.stubSlug === stubSlug) ?? null;
