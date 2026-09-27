import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";

/**
 * Шаблон заголовка вкладки для всей админки — на уровень выше `(protected)/layout.tsx`
 * намеренно: `title.template`, заданный в layout, не действует на `page.tsx` того же сегмента
 * (в данном случае — на дашборд `(protected)/page.tsx`, который лежит в той же папке, что и
 * `(protected)/layout.tsx`), только на дочерние сегменты. Вынесено сюда, чтобы шаблон
 * применялся и к дашборду тоже. Каждая страница ниже задаёт свой `title`, "%s" подставляет
 * его сюда; название отеля — из данных сайта, не хардкод (задача 7).
 */
export const metadata: Metadata = {
  title: {
    template: `%s — ${siteConfig.business.name} · Админ`,
    default: `${siteConfig.business.name} · Админ`,
  },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
