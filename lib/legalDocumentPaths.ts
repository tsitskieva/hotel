/**
 * Адреса проектов документов. Отдельный лёгкий модуль без текстов: его импортируют и клиентские компоненты
 * (форма заявки), а тексты документов (lib/legalDocuments.ts → config/legal-documents.config.ts) в их бандл не попадают.
 */
export const legalDocumentHref = (slug: string): string => `/legal/${slug}`;
