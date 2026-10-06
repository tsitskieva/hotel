import { redirect } from "next/navigation";

/**
 * Прежний адрес каталога удобств: каталог переехал в раздел «Услуги и удобства»
 * (/admin/amenities). Старые закладки и ссылки ведут туда же — второй страницы нет.
 */
export default function LegacyAmenitiesPage() {
  redirect("/admin/amenities");
}
