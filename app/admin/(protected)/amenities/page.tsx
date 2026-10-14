import { redirect } from "next/navigation";

/**
 * Прежний адрес каталога удобств номеров (раздел «Услуги и удобства»): каталог теперь вкладка
 * раздела «Номера» — /admin/rooms/amenities. Старые закладки и ссылки ведут туда же, второй
 * страницы нет.
 */
export default function LegacyAmenitiesPage() {
  redirect("/admin/rooms/amenities");
}
