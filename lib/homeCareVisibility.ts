import { db } from "@/lib/db";
import { getExpandedPromos } from "@/lib/expandedServices";
import { getKeyServiceCards, getOrdinaryServiceCatalog } from "@/lib/showcase";

/**
 * Какие услуги гость видит на сайте сейчас — по ответам существующих публичных читателей, а не по
 * флагам: ключевые (getKeyServiceCards: текст, фото, «0 или 2–4»), обычные (getOrdinaryServiceCatalog:
 * включённая категория) и расширенные (getExpandedPromos: готовность страницы). Своей модели
 * готовности здесь нет: изменится правило читателя — изменится и главная.
 *
 * Тип услуги значения не имеет; `is_active` (форма заявки) не влияет. `title` — публичный заголовок
 * по действующему представлению (карточка ключевой, строка обычной, промо расширенной), `teaser` —
 * публичный короткий текст того же представления (текст карточки, текст промо), у обычной его нет:
 * на сайте у неё только заголовок. Внутреннее описание услуги сюда не попадает.
 */
export interface PublicServiceEntry {
  id: string;
  title: string;
  teaser: string | null;
}

export function getPublicServiceIndex(): Map<string, PublicServiceEntry> {
  const index = new Map<string, PublicServiceEntry>();
  for (const card of getKeyServiceCards()) index.set(card.id, { id: card.id, title: card.title, teaser: card.description });
  for (const category of getOrdinaryServiceCatalog()) {
    for (const item of category.items) index.set(item.id, { id: item.id, title: item.title, teaser: null });
  }
  const promos = getExpandedPromos();
  if (promos.length > 0) {
    const idOfSlug = new Map(
      (db.prepare("SELECT id, slug FROM services WHERE slug IS NOT NULL").all() as { id: string; slug: string }[]).map((row) => [row.slug, row.id])
    );
    for (const promo of promos) {
      const id = idOfSlug.get(promo.slug);
      if (id) index.set(id, { id, title: promo.title, teaser: promo.teaser });
    }
  }
  return index;
}
