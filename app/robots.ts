import type { MetadataRoute } from "next";

/**
 * Страницы заявок и админка не должны попадать в поисковую выдачу: на первых видны
 * персональные данные гостя, вторая вообще не для публики.
 *
 * Это второй рубеж, а не единственный. Основной — `robots: { index: false }` в метаданных
 * сегмента (app/(site)/request/layout.tsx): robots.txt лишь просит не обходить адрес, а
 * запрет на индексацию даёт мета-тег. Здесь же — чтобы страницу не тянули без нужды вовсе.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/request/", "/admin/"],
    },
  };
}
