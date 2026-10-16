import type Database from "better-sqlite3";
import {
  BootstrapRefusal,
  deriveModel,
  readLegacy,
  type ContentSources,
  type DesiredModel,
  type DesiredPlacement,
} from "@/lib/contentBootstrap/derive";
import { configSources } from "@/lib/contentBootstrap/sources";
import { HANDOFF_PARTS } from "@/lib/contentBootstrap/types";
import { mediaReferenceKeys, type MediaReferenceKey } from "@/lib/db/mediaReferences";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";

/**
 * Переключение витрины услуг на базу (задача 20, этап 9). Вызывается из lib/db.ts при каждом
 * открытии базы, после первого наполнения услуг и переключения категорий, и по той же причине НЕ
 * ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'service_showcase' в legacy_handoff. Она одна решает, сделан ли переход:
 * - метка есть — функция выходит, конфиг витрины (`servicesPage.featured`, решения
 *   config/content-bootstrap.ts) не читается никогда. Правки, скрытие и удаление владельца
 *   переход не трогает. Пустые колонки признаком не служат: на сервере и на новой базе они пусты
 *   и до перехода;
 * - метки нет — один раз, одной транзакцией BEGIN IMMEDIATE (с повторной проверкой метки под
 *   блокировкой: базу разом открывают воркеры сборки и `db:ensure-admin`) приводятся к конфигу:
 *   колонки витрины services и фото карточек (service_media), возможности отеля (hotel_amenities —
 *   все: часть неделима, читает их пока только блок «Ключевые услуги») и строки блока «Ключевые
 *   услуги» (showcase_placements, services_featured). Затем ставится метка. Это финальный прогон
 *   частей `service_showcase`, `hotel_amenities`, `placements_featured` переноса этапа 4: тот же
 *   вывод модели (lib/contentBootstrap/derive.ts), сами части из команды удалены.
 *
 * До метки эти данные писала только команда этапа 4, и только значениями конфига (админки витрины
 * не было, старый код их не пишет), поэтому приведение к конфигу ничего владельца не теряет.
 * Ядро услуги (название, короткий текст, цена, способ расчёта, «предлагается», порядок) переход
 * не трогает: его ведёт админка с первого запуска.
 *
 * Услуги узнаются по id, а не по названию: владелец мог переименовать услугу ещё до этого
 * перехода, и это не должно его ронять (названия для разбора конфига — из конфига, derive.ts).
 *
 * Фото. Строка media — по ключу ('static_demo', путь из конфига): есть — та же (её могут держать
 * галерея категории или блок «Главное в номере»), нет — создаётся. Подпись фото в карточке услуги
 * — своя, на связи (service_media.alt, решение этапа 9: подпись относится к месту показа), поэтому
 * строке media услуга подпись не ставит и чужую не меняет. Возможность отеля связи не имеет — её
 * подпись пока в media.alt (как перенёс этап 4); строку, которую держит кто-то ещё, переход не
 * переподписывает. Дальше строками, на которые ссылаются карточки, прежняя команда
 * `content:bootstrap` (удалена) не распоряжалась.
 *
 * Отказ (противоречие в конфиге или решениях, услуги из карточки или решения нет в базе) —
 * исключение: транзакция откатывается целиком (ни строк, ни метки), открытие базы падает. На
 * сервере это остановит сборку до перезапуска — продолжит работать старый релиз.
 */

const MARKER_KEY = "service_showcase";
const STATIC = "static_demo";
const FEATURED = "services_featured";

const SHOWCASE_COLUMNS = ["display_name", "detail_description", "card_status", "schedule", "details", "note"] as const;
const AMENITY_COLUMNS = ["description", "detail_description", "media_id", "card_status", "schedule", "details", "note"] as const;

type Row = Record<string, unknown>;

export class ShowcaseHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`[showcase] переключение витрины услуг на базу остановлено, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

/** Кто, кроме `except`, ссылается на строку media */
function mediaUsers(database: Database.Database, mediaId: number, except: "service" | "amenity"): string[] {
  const skip: MediaReferenceKey = except === "service" ? "service" : "hotel_amenity";
  return mediaReferenceKeys(database, mediaId)
    .filter((key) => key !== skip)
    .map((key) => MEDIA_USER_OF[key]);
}

/** Подпись для каждого места из реестра (lib/db/mediaReferences.ts) */
const MEDIA_USER_OF: Record<MediaReferenceKey, string> = {
  room_gallery: "галерея категории",
  room_feature: "«Главное в номере»",
  service: "карточка услуги",
  hotel_amenity: "возможность отеля",
  service_page: "страница расширенной услуги",
  service_feature: "пункт расширенной услуги",
  home_care: "«Сервис и забота» на главной",
  leisure_place: "объект каталога «Чем заняться»",
};

class Apply {
  readonly log: string[] = [];
  readonly counts = { services: 0, links: 0, amenities: 0, placements: 0, media: 0 };
  constructor(readonly db: Database.Database, readonly model: DesiredModel) {}

  private find(path: string): { id: number; alt: string | null; focal: string | null } | undefined {
    return this.db.prepare("SELECT id, alt, focal FROM media WHERE source = ? AND path = ?").get(STATIC, path) as
      | { id: number; alt: string | null; focal: string | null }
      | undefined;
  }

  /** Фото карточки услуги: строка по пути; подпись — на связи, строку не переподписываем */
  serviceMedia(path: string): number {
    const row = this.find(path);
    if (row) return row.id;
    const focal = this.model.media.get(path)?.focal ?? null;
    this.counts.media += 1;
    return Number(this.db.prepare("INSERT INTO media (source, path, alt, focal) VALUES (?, ?, NULL, ?)").run(STATIC, path, focal).lastInsertRowid);
  }

  /** Фото возможности отеля: подпись в media.alt; строку, которую держит кто-то ещё, не меняем */
  amenityMedia(path: string): number {
    const desired = this.model.media.get(path)!;
    const row = this.find(path);
    if (!row) {
      this.counts.media += 1;
      return Number(
        this.db.prepare("INSERT INTO media (source, path, alt, focal) VALUES (?, ?, ?, ?)").run(STATIC, path, desired.alt, desired.focal)
          .lastInsertRowid
      );
    }
    if (row.alt !== desired.alt || row.focal !== desired.focal) {
      const others = mediaUsers(this.db, row.id, "amenity");
      if (others.length > 0) {
        this.log.push(`подпись фото ${path} не меняю: его держит ${others.join(", ")}`);
      } else {
        this.db.prepare("UPDATE media SET alt = ?, focal = ? WHERE id = ?").run(desired.alt, desired.focal, row.id);
      }
    }
    return row.id;
  }

  services() {
    const read = this.db.prepare(`SELECT ${SHOWCASE_COLUMNS.join(", ")} FROM services WHERE id = ?`);
    for (const service of this.model.services) {
      const row = read.get(service.serviceId) as Row | undefined;
      // Список услуг вывод модели прочитал из этой же базы в этой же транзакции
      if (!row) continue;
      const desired: Row = { ...service, details: JSON.stringify(service.details) };
      const differ = SHOWCASE_COLUMNS.filter((c) => row[c] !== desired[c]);
      if (differ.length > 0) {
        // updated_at не трогаем: это момент правки администратором, а не переноса
        this.db
          .prepare(`UPDATE services SET ${differ.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`)
          .run({ id: service.serviceId, ...Object.fromEntries(differ.map((c) => [c, desired[c]])) });
        this.counts.services += 1;
      }
      this.links(service.serviceId, service.images.map((image) => ({ mediaId: this.serviceMedia(image.path), alt: image.alt })));
    }
  }

  /** Фото карточки по порядку с подписью на связи — ровно как в конфиге */
  private links(serviceId: string, wanted: { mediaId: number; alt: string | null }[]) {
    const current = this.db.prepare("SELECT media_id, sort_order, alt FROM service_media WHERE service_id = ?").all(serviceId) as {
      media_id: number;
      sort_order: number;
      alt: string | null;
    }[];
    const wantedIds = new Set(wanted.map((w) => w.mediaId));
    for (const link of current) {
      if (wantedIds.has(link.media_id)) continue;
      this.db.prepare("DELETE FROM service_media WHERE service_id = ? AND media_id = ?").run(serviceId, link.media_id);
      this.counts.links += 1;
    }
    wanted.forEach(({ mediaId, alt }, sortOrder) => {
      const was = current.find((link) => link.media_id === mediaId);
      if (!was) {
        this.db
          .prepare("INSERT INTO service_media (service_id, media_id, sort_order, alt) VALUES (?, ?, ?, ?)")
          .run(serviceId, mediaId, sortOrder, alt);
        this.counts.links += 1;
      } else if (was.sort_order !== sortOrder || was.alt !== alt) {
        this.db
          .prepare("UPDATE service_media SET sort_order = ?, alt = ? WHERE service_id = ? AND media_id = ?")
          .run(sortOrder, alt, serviceId, mediaId);
        this.counts.links += 1;
      }
    });
  }

  amenityId(name: string): number | undefined {
    const row = this.db.prepare("SELECT id FROM hotel_amenities WHERE name = ? ORDER BY id LIMIT 1").get(name) as { id: number } | undefined;
    return row?.id;
  }

  amenities() {
    for (const amenity of this.model.hotelAmenities) {
      const desired: Row = {
        description: amenity.description,
        detail_description: amenity.detail_description,
        media_id: amenity.mediaPath ? this.amenityMedia(amenity.mediaPath) : null,
        card_status: amenity.card_status,
        schedule: amenity.schedule,
        details: JSON.stringify(amenity.details),
        note: amenity.note,
      };
      const id = this.amenityId(amenity.name);
      if (id === undefined) {
        this.db
          .prepare(
            `INSERT INTO hotel_amenities (name, ${AMENITY_COLUMNS.join(", ")}) VALUES (@name, ${AMENITY_COLUMNS.map((c) => `@${c}`).join(", ")})`
          )
          .run({ name: amenity.name, ...desired });
        this.counts.amenities += 1;
        continue;
      }
      const row = this.db.prepare("SELECT * FROM hotel_amenities WHERE id = ?").get(id) as Row;
      const differ = AMENITY_COLUMNS.filter((c) => row[c] !== desired[c]);
      if (differ.length > 0) {
        this.db
          .prepare(`UPDATE hotel_amenities SET ${differ.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`)
          .run({ id, ...Object.fromEntries(differ.map((c) => [c, desired[c]])) });
        this.counts.amenities += 1;
      }
    }
  }

  /** Строки «Ключевых услуг» — ровно как карточки конфига, в их порядке */
  featured() {
    const wanted = this.model.placements
      .filter((p): p is DesiredPlacement => p.block === FEATURED)
      .map((p) => {
        if ("service" in p.ref) return { service_id: p.ref.service, hotel_amenity_id: null, sort_order: p.sort_order };
        const id = this.amenityId(p.ref.hotelAmenity);
        if (id === undefined) throw new ShowcaseHandoffRefusal([`нет возможности отеля «${p.ref.hotelAmenity}» для «Ключевых услуг»`]);
        return { service_id: null, hotel_amenity_id: id, sort_order: p.sort_order };
      });
    const key = (p: { service_id: string | null; hotel_amenity_id: number | null }) => `${p.service_id ?? ""}|${p.hotel_amenity_id ?? ""}`;
    const current = this.db
      .prepare("SELECT id, service_id, hotel_amenity_id, sort_order FROM showcase_placements WHERE block = ? AND group_key = ''")
      .all(FEATURED) as { id: number; service_id: string | null; hotel_amenity_id: number | null; sort_order: number }[];
    const wantedKeys = new Set(wanted.map(key));
    for (const row of current) {
      if (wantedKeys.has(key(row))) continue;
      this.db.prepare("DELETE FROM showcase_placements WHERE id = ?").run(row.id);
      this.counts.placements += 1;
    }
    for (const p of wanted) {
      const row = current.find((r) => key(r) === key(p));
      if (!row) {
        this.db
          .prepare("INSERT INTO showcase_placements (block, group_key, service_id, hotel_amenity_id, sort_order) VALUES (?, '', ?, ?, ?)")
          .run(FEATURED, p.service_id, p.hotel_amenity_id, p.sort_order);
        this.counts.placements += 1;
      } else if (row.sort_order !== p.sort_order) {
        this.db.prepare("UPDATE showcase_placements SET sort_order = ? WHERE id = ?").run(p.sort_order, row.id);
        this.counts.placements += 1;
      }
    }
  }

  /** Возможности, которых нет в конфиге (хвосты прежних прогонов команды): нигде не показаны — удалить */
  pruneAmenities() {
    const keep = new Set(this.model.hotelAmenities.map((a) => this.amenityId(a.name)));
    const rows = this.db.prepare("SELECT id, name FROM hotel_amenities").all() as { id: number; name: string }[];
    for (const { id, name } of rows) {
      if (keep.has(id)) continue;
      if (this.db.prepare("SELECT 1 FROM showcase_placements WHERE hotel_amenity_id = ?").get(id)) {
        this.log.push(`возможности «${name}» нет в конфиге, но её показывает список или главная — оставлена`);
        continue;
      }
      this.db.prepare("DELETE FROM hotel_amenities WHERE id = ?").run(id);
      this.counts.amenities += 1;
    }
  }
}

/** Желаемая витрина из конфига; отказ — исключение без записи */
function derive(database: Database.Database, sources: ContentSources): DesiredModel {
  try {
    // Фото категорий переносит свой переход (roomPhotosHandoff.ts): его отказ витрину не останавливает
    return deriveModel(sources, readLegacy(database), HANDOFF_PARTS.filter((part) => part !== "room_photos"));
  } catch (error) {
    if (error instanceof BootstrapRefusal) throw new ShowcaseHandoffRefusal(error.reasons);
    throw error;
  }
}

/** Переход сделан: метка есть */
export function showcaseSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

/**
 * Переключить витрину услуг на базу, если это ещё не сделано. `sources` — источник для первого
 * переключения; по умолчанию конфиг этого отеля (параметр — для проверок).
 */
export function handoffServiceShowcase(database: Database.Database, sources: ContentSources = configSources): void {
  if (showcaseSwitched(database)) return;

  const log = database
    .transaction(() => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (showcaseSwitched(database)) return [];
      const run = new Apply(database, derive(database, sources));
      run.services();
      run.amenities();
      run.featured();
      run.pruneAmenities();
      const broken = database.pragma("foreign_key_check") as unknown[];
      if (broken.length > 0) throw new ShowcaseHandoffRefusal([`нарушены внешние ключи (${broken.length})`]);
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString() });
      const c = run.counts;
      return [
        "переключение витрины услуг на базу",
        `изменено услуг: ${c.services}, связей фото: ${c.links}, возможностей: ${c.amenities}, строк «Ключевых услуг»: ${c.placements}, новых изображений: ${c.media}`,
        ...run.log,
      ];
    })
    .immediate();

  if (log.length > 0) console.info(`[showcase] ${log.join("; ")}`);
}
