/**
 * Пределы контактов подразделений. Отдельным модулем без зависимостей — как lib/hotelContactLimits.ts: их
 * читает и редактор в браузере (maxLength, предел числа контактов), и проверка на сервере
 * (lib/departmentContactFields.ts), и в бандл админки не попадают zod и метаданные телефонов.
 */

/** Не больше пяти дополнительных контактов */
export const DEPARTMENT_CONTACTS_MAX = 5;

export const DEPARTMENT_CONTACT_LIMITS = {
  name: 80,
  hours: 80,
  /** Предел сырого ввода телефона и почты в теле запроса — как у основных контактов */
  input: 500,
} as const;
