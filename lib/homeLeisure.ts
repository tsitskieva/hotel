import { readHomeLeisureRaw } from "@/lib/db/homeLeisure";
import { getLeisureRecords, getLeisureViews } from "@/lib/leisure";
import { isVisibleToGuests } from "@/lib/leisureView";
import { LEISURE_CATEGORY_LABELS, LEISURE_KIND_LABELS } from "@/lib/leisureFields";
import type { LeisureOrigin, LeisurePlaceView } from "@/types/leisure";

/**
 * Блок «Идеи для вашего отдыха» на главной для гостя и экран выбора в админке. Состав — выбор владельца (home_leisure_places),
 * содержимое — каталог (lib/leisure.ts). Скрытый (не опубликованный) объект гостю не показывается, но остаётся в выборе;
 * остальные сохраняют порядок. Пустой видимый состав — блока нет.
 */

/** Выбранные объекты по порядку владельца; скрытые и недоступные пропускаются */
export function selectHomeLeisure(views: LeisurePlaceView[], placeIds: string[]): LeisurePlaceView[] {
  const byId = new Map(views.map((view) => [view.id, view]));
  return placeIds.flatMap((id) => byId.get(id) ?? []);
}

/** Объекты для главной; пустой список — секция не рисуется */
export function getHomeLeisure(): LeisurePlaceView[] {
  return selectHomeLeisure(getLeisureViews(), readHomeLeisureRaw().placeIds);
}

export interface HomeLeisureCandidate {
  id: string;
  title: string;
  categoryLabel: string;
  kindLabel: string;
  origin: LeisureOrigin;
  /** Опубликован и полон: показывается гостям */
  visible: boolean;
  /** Готовый текст причины, почему объект не показывается гостям; пусто — показывается */
  hiddenReason: string;
  photo: { src: string; alt: string } | null;
}

export interface HomeLeisureAdminState {
  version: string;
  /** Выбранные объекты по порядку, включая скрытые (они остаются в выборе с предупреждением) */
  selectedIds: string[];
  candidates: HomeLeisureCandidate[];
}

export function getHomeLeisureAdminState(): HomeLeisureAdminState {
  const records = getLeisureRecords();
  const raw = readHomeLeisureRaw();
  const known = new Set(records.map((record) => record.id));
  return {
    version: raw.version,
    selectedIds: raw.placeIds.filter((id) => known.has(id)),
    candidates: records.map((record) => {
      const visible = isVisibleToGuests(record);
      return {
        id: record.id,
        title: record.title || "Без названия",
        categoryLabel: LEISURE_CATEGORY_LABELS[record.primaryCategory],
        kindLabel: LEISURE_KIND_LABELS[record.kind],
        origin: record.origin,
        visible,
        hiddenReason: visible ? "" : record.published ? "не заполнено обязательное" : "объект не опубликован",
        photo: record.photos[0] ? { src: record.photos[0].path, alt: record.photos[0].alt ?? record.title } : null,
      };
    }),
  };
}
