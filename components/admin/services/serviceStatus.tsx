import { Chip } from "@/components/admin/services/ui";
import { SERVICE_REPRESENTATION_LABELS } from "@/lib/serviceFields";
import type { ServiceOverview } from "@/lib/servicesAdminView";

/**
 * Статусы услуги на экранах «Услуг»: «На сайте» — то, что гость видит (ответ публичных читателей),
 * «Скрыта» — не отмечена к показу, «Не готова» — для показа не хватает обязательного. Отдельных
 * сохранённых статусов нет: всё выводится из существующих данных (lib/servicesAdminView.ts).
 */

/** Почему услуга не на сайте или чего ей не хватает — одной строкой; null — сказать нечего */
export function statusReason(service: ServiceOverview): string | null {
  if (service.visible && !service.onSite) return service.notShownReason;
  if (!service.visible && service.problems.length > 0) return `для показа не хватает: ${service.problems.join(", ")}`;
  return null;
}

export function SiteChips({ service }: { service: ServiceOverview }) {
  const reason = statusReason(service);
  if (service.onSite) return <Chip tone="ok">На сайте</Chip>;
  if (service.visible) {
    const label = service.problems.length > 0 ? "Не готова" : service.categoryHidden ? "Категория скрыта" : "Не показывается";
    return (
      <Chip tone="warn" title={reason ?? undefined}>
        {label}
      </Chip>
    );
  }
  return (
    <>
      <Chip>Скрыта</Chip>
      {service.representation !== null && service.problems.length > 0 && (
        <Chip tone="warn" title={reason ?? undefined}>
          Не готова
        </Chip>
      )}
    </>
  );
}

export function RepresentationChip({ service }: { service: ServiceOverview }) {
  if (service.representation === null) return null;
  return <Chip tone="accent">{SERVICE_REPRESENTATION_LABELS[service.representation]}</Chip>;
}

/** Как услуга выглядит сейчас — для выбора существующей услуги */
export function currentStateLabel(service: Pick<ServiceOverview, "visible" | "onSite" | "representation" | "category">, categoryName?: string): string {
  if (service.representation === null) return service.visible ? "На сайте без представления" : "Не показывается на сайте";
  const kind = SERVICE_REPRESENTATION_LABELS[service.representation].toLowerCase();
  const place = service.representation === "ordinary" && categoryName ? ` · ${categoryName}` : "";
  return `Сейчас: ${kind}${place}, ${service.onSite ? "на сайте" : service.visible ? "отмечена к показу, на сайте нет" : "скрыта"}`;
}
