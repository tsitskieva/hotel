import { z } from "zod";

/**
 * Тело сохранения часов `POST /api/admin/restaurant/hours`: версия, с которой открыт экран, и два текстовых поля. Лишний ключ — 400.
 * Верхняя граница длины здесь — только защита от мусора в теле; настоящий лимит (80 символов, с исключением для перенесённого
 * неизменённого значения) проверяет запись под блокировкой (lib/db/restaurantHours.ts). `breakfast` не передан — часы завтрака не
 * меняются. Текст не интерпретируется.
 */
export const hoursSaveSchema = z.strictObject({
  version: z.string().max(20),
  restaurant: z.string().max(2000),
  breakfast: z.string().max(2000).optional(),
});
