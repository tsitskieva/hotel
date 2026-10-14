import type { ServiceOverview } from "@/lib/servicesAdminView";

/**
 * Экран «Форма заявки»: кандидаты на добавление и их готовность. Чистые функции без разметки и базы,
 * чтобы экран и проверка (scripts/services-ux-check.ts) считали одним кодом.
 *
 * Кандидат — любая существующая услуга, ещё не в заявке, независимо от представления и показа на сайте.
 * Готовность — ровно то правило записи, что и при включении (updateService): у непредлагаемой услуги цена 0
 * значит «стоимость не выбрана» (`price_choice_required`), а не «бесплатно». Больше ничего экран не
 * требует и не придумывает: способ расчёта у услуги есть всегда, цену экран никому не назначает.
 */

export type BookingReadiness = { ready: true } | { ready: false; reason: "Не настроена стоимость" };

export function bookingReadiness(service: Pick<ServiceOverview, "costUndecided">): BookingReadiness {
  return service.costUndecided ? { ready: false, reason: "Не настроена стоимость" } : { ready: true };
}

export type BookingReadyFilter = "all" | "ready" | "setup";

/**
 * Услуги не в заявке; поиск — по названию, под которым услугу видят в заявке (без учёта регистра и краёв);
 * фильтр — по той же готовности, что разрешает кнопку «Добавить» (`bookingReadiness`). Сначала готовые к
 * добавлению, затем требующие настройки; внутри группы — прежний порядок. Это только показ кандидатов:
 * сохранённый порядок услуг в заявке не затрагивается.
 */
export function bookingCandidates(services: ServiceOverview[], query: string, filter: BookingReadyFilter = "all"): ServiceOverview[] {
  const needle = query.trim().toLocaleLowerCase("ru-RU");
  const found = services.filter((service) => {
    if (service.isActive) return false;
    if (needle !== "" && !service.name.toLocaleLowerCase("ru-RU").includes(needle)) return false;
    const ready = bookingReadiness(service).ready;
    return filter === "all" || (filter === "ready" ? ready : !ready);
  });
  // Сортировка устойчивая: порядок внутри группы сохраняется
  return found.sort((a, b) => Number(bookingReadiness(b).ready) - Number(bookingReadiness(a).ready));
}
