import { siteConfig } from "@/config/site.config";
import type { DemoStubPage } from "@/types";

/**
 * Правило ссылок шаблона одно: **пустой href означает «раздел не реализован»**.
 *
 * Дальше решает выключатель demoStubs.enabled:
 * - включён — нереализованная ссылка ведёт на /info/<slug>, страницу-заглушку с понятным
 *   заголовком (гость видит, в какой раздел попал, а не безликое «страница не найдена»);
 * - выключен — ссылка не выводится вовсе, и раздела /info на сайте нет.
 *
 * Так при сдаче реальному клиенту ничего не нужно вычищать руками: либо проставляют
 * настоящий href и ссылка работает при любом положении выключателя, либо гасят весь
 * механизм одним значением.
 *
 * "#" считается пустым намеренно: это не адрес, а заглушка, которая прыгает наверх страницы.
 */
export function resolveLinkHref(href?: string, stub?: string): string | null {
  const real = href?.trim();
  if (real && real !== "#") return real;

  if (!stub) return null;
  const { demoStubs } = siteConfig;
  if (!demoStubs.enabled) return null;
  return demoStubs.pages.some((page) => page.slug === stub) ? `/info/${stub}` : null;
}

/** Страницы-заглушки для generateStaticParams. Выключатель выключен — список пуст, страниц нет. */
export function demoStubPages(): DemoStubPage[] {
  return siteConfig.demoStubs.enabled ? siteConfig.demoStubs.pages : [];
}

export function findDemoStubPage(slug: string): DemoStubPage | null {
  return demoStubPages().find((page) => page.slug === slug) ?? null;
}
