/**
 * Пределы длины полей контактов отеля. Отдельным модулем без зависимостей: их читает и редактор в
 * браузере (maxLength полей), и проверка на сервере (lib/hotelContactFields.ts) — так в бандл
 * админки не попадают zod и метаданные телефонов.
 */
export const HOTEL_CONTACT_LIMITS = {
  email: 200,
  postalCode: 20,
  city: 120,
  street: 200,
  district: 120,
  url: 500,
} as const;
