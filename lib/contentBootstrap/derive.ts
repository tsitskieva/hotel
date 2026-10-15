import type Database from "better-sqlite3";
import type { CareItem, FeaturedService, Room, Service, ServiceCategory } from "@/types";
import {
  HANDOFF_PARTS,
  type ContentDecisions,
  type CoverField,
  type MergeVariant,
  type ModelPart,
  type ServiceLink,
  type ShowcaseBlock,
  type TextFate,
} from "@/lib/contentBootstrap/types";

/**
 * Желаемое состояние новой модели (задача 20, этап 4): из конфига, решений владельца и того,
 * что сейчас лежит в старой таблице services. Ядро категорий (часть `rooms`) удалено на этапе 5:
 * категории создаёт и переключает lib/db/roomCategoriesHandoff.ts; удобства номеров (часть
 * `room_amenities`) — на этапе 7: каталог наполняет lib/db/roomAmenitiesHandoff.ts; «Главное в
 * номере» (часть `room_feature`) — на этапе 8: блок переносит lib/db/roomFeatureHandoff.ts; фото категорий
 * (часть `room_photos`) — в C7: lib/db/roomPhotosHandoff.ts, тем же выводом модели. Витрину услуг,
 * возможности отеля и «Ключевые услуги» (части `service_showcase`, `hotel_amenities`,
 * `placements_featured`) с этапа 9 переносит lib/db/serviceShowcaseHandoff.ts тем же выводом модели. Чистая функция: ничего не
 * пишет, соединение только читает. Не импортирует `@/lib/db` — вызывать её можно и там, где
 * lib/db.ts ещё не готов (правило задачи 19).
 *
 * Всё выводится из источников: число категорий, фото, удобств, пунктов и групп — любое.
 * Противоречие или неоднозначность — отказ со списком причин, а не догадка.
 */

const ROOM_PARTS: readonly ModelPart[] = ["room_photos"];
const PLACEMENT_PARTS: readonly ModelPart[] = ["placements_featured", "placements_catalog", "placements_home"];
const SHOWCASE_PARTS: readonly ModelPart[] = ["service_showcase", "hotel_amenities", ...PLACEMENT_PARTS];
const PLACEMENT_PART: Record<ShowcaseBlock, ModelPart> = {
  services_featured: "placements_featured",
  services_catalog: "placements_catalog",
  home_care: "placements_home",
};

/**
 * Причины отказа вместе с частями, данные которых они портят. Прогон останавливает только
 * причина, касающаяся хотя бы одной его части: неоднозначность в витрине не мешает финальному
 * прогону номеров при их переключении (и наоборот). Полный прогон проверяет всё.
 */
class Refusals {
  readonly list: { parts: readonly ModelPart[]; message: string }[] = [];
  add(parts: readonly ModelPart[], message: string): void {
    this.list.push({ parts, message });
  }
}

export class BootstrapRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`Bootstrap остановлен, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`);
  }
}

export interface ContentSources {
  rooms: Room[];
  /**
   * Услуги из конфига — только их названия, чтобы узнать пункт витрины, который похож на услугу
   * (этап 9). Не названия из базы: владелец меняет их в админке, и переименование не должно
   * менять, как переход понимает конфиг. Существование услуги проверяется по id в базе.
   */
  services: Pick<Service, "id" | "name">[];
  featured: FeaturedService[];
  catalog: ServiceCategory[];
  care: CareItem[];
  decisions: ContentDecisions;
}

export interface LegacyService {
  id: string;
  name: string;
  /** Короткий текст — его ведёт админка, перенос его только читает */
  description: string;
}

export interface LegacySnapshot {
  services: LegacyService[];
}

export interface DesiredMedia {
  path: string;
  alt: string | null;
  focal: string | null;
}

export interface DesiredServiceShowcase {
  serviceId: string;
  display_name: string | null;
  detail_description: string | null;
  card_status: string | null;
  schedule: string | null;
  details: string[];
  note: string | null;
  /** Фото карточки по порядку; подпись — своя у карточки (service_media.alt), не у файла */
  images: { path: string; alt: string | null }[];
}

export interface DesiredHotelAmenity {
  name: string;
  description: string | null;
  detail_description: string | null;
  mediaPath: string | null;
  card_status: string | null;
  schedule: string | null;
  details: string[];
  note: string | null;
}

export type PlacementRef = { service: string } | { hotelAmenity: string };

export interface DesiredPlacement {
  block: ShowcaseBlock;
  group_key: string;
  ref: PlacementRef;
  sort_order: number;
}

/** Куда попала строка источника — для отчёта человеку */
export interface LedgerEntry {
  where: string;
  text: string;
  entity: string;
  fate: string;
}

export interface DesiredModel {
  photos: { categoryId: string; paths: string[] }[];
  services: DesiredServiceShowcase[];
  hotelAmenities: DesiredHotelAmenity[];
  placements: DesiredPlacement[];
  media: Map<string, DesiredMedia>;
  ledger: LedgerEntry[];
  /** Правки старой базы, которые runtime не применяет: перенос их тоже не применяет */
  notes: string[];
}

/** Снимок старых таблиц — то, что сейчас действует на сайте и в админке */
export function readLegacy(db: Database.Database): LegacySnapshot {
  const services = db.prepare("SELECT id, name, description FROM services ORDER BY sort_order, created_at, id").all() as LegacyService[];
  return { services };
}

/** Сравнение текстов «то же ли это слово»: регистр и пробелы по краям не различают сущности */
export function sameText(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("ru-RU") === b.trim().toLocaleLowerCase("ru-RU");
}

class MediaRegistry {
  readonly items = new Map<string, DesiredMedia>();
  /** Какие части ссылаются на изображение: расхождение подписи касается их всех */
  private users = new Map<string, Set<ModelPart>>();
  /** Пути, подпись которых задана тем, кто держит её в media.alt (фото номеров, возможности отеля) */
  private altClaimed = new Set<string>();
  constructor(private reasons: Refusals) {}

  /**
   * `alt === undefined` — подпись этого показа хранится не на файле, а на связи (карточка услуги,
   * этап 9: service_media.alt). Такой показ не спорит о подписи файла, только о кадрировании:
   * оно пока у файла (media.focal) до этапа 11.
   */
  add(path: string, alt: string | null | undefined, focal: string | null, where: string, part: ModelPart): string {
    const existing = this.items.get(path);
    const users = this.users.get(path) ?? new Set<ModelPart>();
    users.add(part);
    this.users.set(path, users);
    const claims = alt !== undefined;
    if (!existing) {
      this.items.set(path, { path, alt: alt ?? null, focal });
    } else if (existing.focal !== focal || (claims && this.altClaimed.has(path) && existing.alt !== alt)) {
      this.reasons.add(
        [...users],
        `изображение ${path} используется с разными подписями или кадрированием (${where}): одно изображение — одна подпись`
      );
    } else if (claims && !this.altClaimed.has(path)) {
      existing.alt = alt;
    }
    if (claims) this.altClaimed.add(path);
    return path;
  }
}

function deriveRooms(rooms: Room[], media: MediaRegistry, reasons: Refusals) {
  const photos: DesiredModel["photos"] = [];
  const seen = new Set<string>();

  for (const room of rooms) {
    if (seen.has(room.id)) reasons.add(ROOM_PARTS, `категория ${room.id} указана в конфиге дважды`);
    seen.add(room.id);


    // Сайт показывает [photo, ...gallery]; подпись выводится из названия номера — alt пустой
    const paths = [room.photo, ...room.gallery].filter((p) => p);
    const repeated = paths.filter((p, i) => paths.indexOf(p) !== i);
    if (repeated.length > 0) {
      reasons.add(["room_photos"], `категория ${room.id}: фото ${[...new Set(repeated)].join(", ")} стоит в галерее дважды`);
    }
    paths.forEach((p) => media.add(p, null, null, `фото категории ${room.id}`, "room_photos"));
    photos.push({ categoryId: room.id, paths });
  }

  return { photos };
}

interface Occurrence {
  block: ShowcaseBlock;
  group: string;
  index: number;
  where: string;
  title: string;
  description?: string;
  card?: FeaturedService;
}

function occurrences(sources: ContentSources, reasons: Refusals): Occurrence[] {
  const list: Occurrence[] = [];
  sources.featured.forEach((card, index) =>
    list.push({
      block: "services_featured",
      group: "",
      index,
      where: `«Ключевые услуги» №${index + 1}`,
      title: card.title,
      description: card.description,
      card,
    })
  );
  const groupIds = new Set<string>();
  for (const category of sources.catalog) {
    if (groupIds.has(category.id)) reasons.add(["placements_catalog"], `группа списка ${category.id} указана дважды`);
    groupIds.add(category.id);
    category.items.forEach((text, index) =>
      list.push({
        block: "services_catalog",
        group: category.id,
        index,
        where: `«${category.title}» №${index + 1}`,
        title: text,
      })
    );
  }
  sources.care.forEach((item, index) =>
    list.push({
      block: "home_care",
      group: "",
      index,
      where: `«Сервис и забота» №${index + 1}`,
      title: item.title,
      description: item.description,
    })
  );
  return list;
}

function linkKey(block: string, group: string, text: string): string {
  return `${block}|${group}|${text}`;
}

function describeFate(fate: TextFate): string {
  return "store" in fate
    ? `дословно в ${fate.store}`
    : `смысл в ${fate.covered.length > 0 ? fate.covered.join(", ") : "названии"}${fate.note ? ` — ${fate.note}` : ""}`;
}

function deriveShowcase(sources: ContentSources, legacy: LegacySnapshot, media: MediaRegistry, reasons: Refusals) {
  // Сам файл решений противоречив или устарел — под вопросом вся витрина
  const decisionError = (message: string) => reasons.add(SHOWCASE_PARTS, message);
  const { decisions } = sources;
  const servicesById = new Map(legacy.services.map((s) => [s.id, s]));
  const ledger: LedgerEntry[] = [];

  // ── решения владельца: сами по себе непротиворечивы ──
  const canonicalOf = new Map<string, string>();
  const variantOf = new Map<string, MergeVariant>();
  for (const merge of decisions.hotelAmenityMerges) {
    if (canonicalOf.has(merge.name)) decisionError(`«${merge.name}» встречается в сведениях дважды`);
    canonicalOf.set(merge.name, merge.name);
    for (const variant of merge.variants) {
      if (canonicalOf.has(variant.text)) {
        decisionError(`формулировка «${variant.text}» сведена в несколько возможностей или сама названа возможностью`);
      }
      canonicalOf.set(variant.text, merge.name);
      variantOf.set(variant.text, variant);
    }
  }
  const links = new Map<string, ServiceLink>();
  for (const link of decisions.serviceLinks) {
    const key = linkKey(link.block, link.group ?? "", link.text);
    if (links.has(key)) decisionError(`пункт «${link.text}» связан с услугой дважды`);
    links.set(key, link);
    if (!servicesById.has(link.serviceId)) {
      decisionError(`решение связывает «${link.text}» с услугой ${link.serviceId}, которой нет в базе`);
    }
    if (canonicalOf.has(link.text)) decisionError(`«${link.text}» одновременно услуга и возможность отеля в решениях`);
  }

  const all = occurrences(sources, reasons);

  // Устаревшие решения: ссылаются на пункт, которого в конфиге больше нет
  for (const link of decisions.serviceLinks) {
    if (!all.some((o) => o.block === link.block && o.group === (link.group ?? "") && o.title === link.text)) {
      decisionError(`решение про «${link.text}» (${link.block}${link.group ? `/${link.group}` : ""}) — такого пункта в конфиге нет`);
    }
  }
  for (const variant of variantOf.keys()) {
    if (!all.some((o) => o.title === variant)) decisionError(`сведение формулировки «${variant}» — такого пункта в конфиге нет`);
  }

  // ── карточки услуг ──
  const showcase = new Map<string, DesiredServiceShowcase>(
    legacy.services.map((s) => [
      s.id,
      {
        serviceId: s.id,
        display_name: null,
        detail_description: null,
        card_status: null,
        schedule: null,
        details: [],
        note: null,
        images: [],
      },
    ])
  );
  // Названия, под которыми услуга видна на витрине или в бронировании — для поиска совпадений.
  // Из конфига, а не из базы: переименование в админке не должно менять, как понят конфиг
  // (этап 9 — переход на сервере не падает от того, что владелец назвал услугу по-своему)
  const configName = new Map(sources.services.map((s) => [s.id, s.name]));
  const serviceTexts = sources.services.map((s) => ({ id: s.id, text: s.name }));

  for (const o of all) {
    const card = o.card;
    if (!card?.serviceId) continue;
    const target = showcase.get(card.serviceId);
    if (!target) {
      reasons.add(
        ["service_showcase", "placements_featured"],
        `${o.where} «${card.title}»: услуги ${card.serviceId} нет в базе — карточку не к чему привязать`
      );
      continue;
    }
    if (target.display_name !== null) {
      reasons.add(["service_showcase", "placements_featured"], `услуга ${card.serviceId} — у двух карточек «Ключевых услуг»`);
    }
    if (card.image) media.add(card.image.src, undefined, card.image.focal ?? null, o.where, "service_showcase");
    Object.assign(target, {
      // Карточка показывает свой заголовок независимо от названия услуги в БД — так и остаётся
      display_name: card.title,
      detail_description: card.description,
      card_status: card.status ?? null,
      schedule: card.schedule ?? null,
      details: [...(card.details ?? [])],
      note: card.note ?? null,
      images: card.image ? [{ path: card.image.src, alt: card.image.alt }] : [],
    });
    serviceTexts.push({ id: card.serviceId, text: card.title });
    ledger.push({ where: o.where, text: card.title, entity: `услуга ${card.serviceId}`, fate: "витринное название" });
    ledger.push({ where: o.where, text: card.description, entity: `услуга ${card.serviceId}`, fate: "полный текст" });
  }

  // ── разрешение пунктов в сущности ──
  const placements: DesiredPlacement[] = [];
  const amenities = new Map<string, DesiredHotelAmenity & { sources: Record<string, string> }>();
  const coverChecks: {
    entity: () => Record<CoverField, unknown> | undefined;
    fate: TextFate;
    where: string;
    text: string;
    parts: readonly ModelPart[];
  }[] = [];
  const counters = new Map<string, number>();

  const setField = (
    entity: DesiredHotelAmenity & { sources: Record<string, string> },
    field: "description" | "detail_description" | "card_status" | "schedule" | "note",
    value: string | undefined,
    where: string
  ) => {
    if (value === undefined || value === "") return;
    const current = entity[field];
    if (current !== null && current !== value) {
      reasons.add(
        ["hotel_amenities"],
        `«${entity.name}»: ${field} задан в двух местах по-разному (${entity.sources[field]} и ${where}) — какой оставить, решает владелец`
      );
      return;
    }
    entity[field] = value;
    entity.sources[field] = where;
  };

  for (const o of all) {
    const groupKey = `${o.block}|${o.group}`;
    const sortOrder = counters.get(groupKey) ?? 0;
    counters.set(groupKey, sortOrder + 1);

    const placementPart = PLACEMENT_PART[o.block];
    let ref: PlacementRef;
    const link = o.block === "services_featured" ? undefined : links.get(linkKey(o.block, o.group, o.title));

    if (o.card?.serviceId) {
      ref = { service: o.card.serviceId };
    } else if (link) {
      ref = { service: link.serviceId };
      const service = servicesById.get(link.serviceId);
      const target = showcase.get(link.serviceId);
      if (!service || !target) continue;
      // Текст пункта: совпадает с названием услуги — места не нужно; иначе решение обязательно.
      // Название — из конфига (см. serviceTexts): правка владельца не делает пункт «чужим»
      const ownName = configName.get(service.id);
      const named =
        (ownName !== undefined && sameText(o.title, ownName)) ||
        (target.display_name !== null && sameText(o.title, target.display_name));
      if (link.title) {
        applyServiceFate(link.title, o.title, target, o.where, reasons, placementPart);
        coverChecks.push({
          entity: () => serviceFields(service, target),
          fate: link.title,
          where: o.where,
          text: o.title,
          parts: ["service_showcase", placementPart],
        });
        ledger.push({ where: o.where, text: o.title, entity: `услуга ${service.id}`, fate: describeFate(link.title) });
      } else if (named) {
        ledger.push({ where: o.where, text: o.title, entity: `услуга ${service.id}`, fate: "название услуги" });
      } else {
        reasons.add(
          ["service_showcase", placementPart],
          `${o.where} «${o.title}»: не совпадает с названием услуги ${service.id} — нужно решение, где хранить текст`
        );
      }
      if (o.description) {
        if (!link.description) {
          reasons.add(
            ["service_showcase", placementPart],
            `${o.where}: короткий текст «${o.description}» услуги ${service.id} некуда положить — нужно решение`
          );
        } else {
          applyServiceFate(link.description, o.description, target, o.where, reasons, placementPart);
          coverChecks.push({
            entity: () => serviceFields(service, target),
            fate: link.description,
            where: o.where,
            text: o.description,
            parts: ["service_showcase", placementPart],
          });
          ledger.push({ where: o.where, text: o.description, entity: `услуга ${service.id}`, fate: describeFate(link.description) });
        }
      }
    } else {
      const name = canonicalOf.get(o.title) ?? o.title;
      ref = { hotelAmenity: name };
      // Похоже на услугу, но решения нет — не угадываем
      const lookalike = serviceTexts.find((s) => sameText(s.text, o.title) || sameText(s.text, name));
      if (lookalike) {
        reasons.add(
          ["hotel_amenities", placementPart],
          `${o.where} «${o.title}» совпадает с названием услуги ${lookalike.id}, а решения в config/content-bootstrap.ts нет: услуга это или возможность отеля?`
        );
      }
      let entity = amenities.get(name);
      if (!entity) {
        entity = {
          name,
          description: null,
          detail_description: null,
          mediaPath: null,
          card_status: null,
          schedule: null,
          details: [],
          note: null,
          sources: {},
        };
        amenities.set(name, entity);
      }
      const card = o.card;
      if (card) {
        if (entity.sources.card) reasons.add(["hotel_amenities"], `«${name}»: две карточки «Ключевых услуг» на одну возможность`);
        entity.sources.card = o.where;
        setField(entity, "detail_description", card.description, o.where);
        setField(entity, "card_status", card.status, o.where);
        setField(entity, "schedule", card.schedule, o.where);
        setField(entity, "note", card.note, o.where);
        entity.details.push(...(card.details ?? []));
        if (card.image) {
          entity.mediaPath = media.add(card.image.src, card.image.alt, card.image.focal ?? null, o.where, "hotel_amenities");
        }
        if (card.description) {
          ledger.push({ where: o.where, text: card.description, entity: name, fate: "полный текст" });
        }
      } else if (o.description) {
        setField(entity, "description", o.description, o.where);
        ledger.push({ where: o.where, text: o.description, entity: name, fate: "короткий текст" });
      }

      const variant = variantOf.get(o.title);
      if (o.title === name) {
        ledger.push({ where: o.where, text: o.title, entity: name, fate: "название" });
      } else if (variant) {
        if ("store" in variant) {
          if (variant.store === "description") setField(entity, "description", o.title, o.where);
          else entity.details.push(o.title);
        }
        const e = entity;
        coverChecks.push({ entity: () => amenityFields(e), fate: variant, where: o.where, text: o.title, parts: ["hotel_amenities"] });
        ledger.push({ where: o.where, text: o.title, entity: name, fate: describeFate(variant) });
      }
    }

    const duplicate = placements.find(
      (p) => p.block === o.block && p.group_key === o.group && JSON.stringify(p.ref) === JSON.stringify(ref)
    );
    if (duplicate) {
      reasons.add([placementPart], `${o.where}: одна и та же сущность дважды в одной группе блока ${o.block}`);
      continue;
    }
    placements.push({ block: o.block, group_key: o.group, ref, sort_order: sortOrder });
  }

  // «Смысл уже есть в полях X» — поля обязаны быть заполнены, иначе текст пропал бы молча
  for (const check of coverChecks) {
    if (!("covered" in check.fate)) continue;
    const fields = check.entity();
    for (const field of check.fate.covered) {
      const value = fields?.[field];
      if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
        reasons.add(check.parts, `${check.where} «${check.text}»: решение ссылается на поле ${field}, а оно пустое — текст пропал бы`);
      }
    }
  }

  const hotelAmenities = [...amenities.values()].map((entity) => {
    const { sources, ...fields } = entity;
    void sources;
    // Возможность, совпадающая с услугой по названию, — дубль сущности
    const clash = serviceTexts.find((s) => sameText(s.text, fields.name));
    if (clash) reasons.add(["hotel_amenities", ...PLACEMENT_PARTS], `возможность отеля «${fields.name}» совпадает с услугой ${clash.id}`);
    return fields;
  });
  const lowered = hotelAmenities.map((a) => a.name.trim().toLocaleLowerCase("ru-RU"));
  lowered.forEach((n, i) => {
    if (lowered.indexOf(n) !== i) {
      reasons.add(["hotel_amenities", ...PLACEMENT_PARTS], `две возможности отеля с одним названием «${hotelAmenities[i]!.name}»`);
    }
  });

  return { services: [...showcase.values()], hotelAmenities, placements, ledger };
}

function serviceFields(service: LegacyService, target: DesiredServiceShowcase): Record<CoverField, unknown> {
  return {
    name: service.name,
    description: service.description,
    detail_description: target.detail_description,
    schedule: target.schedule,
    details: target.details,
    note: target.note,
  };
}

function amenityFields(entity: DesiredHotelAmenity): Record<CoverField, unknown> {
  return {
    name: entity.name,
    description: entity.description,
    detail_description: entity.detail_description,
    schedule: entity.schedule,
    details: entity.details,
    note: entity.note,
  };
}

function applyServiceFate(
  fate: TextFate,
  text: string,
  target: DesiredServiceShowcase,
  where: string,
  reasons: Refusals,
  placementPart: ModelPart
) {
  if (!("store" in fate)) return;
  if (fate.store === "description") {
    // Короткий текст услуги ведёт администратор — витринным текстом его не перезаписываем
    reasons.add(
      ["service_showcase", placementPart],
      `${where} «${text}»: короткий текст услуги ведёт админка, положить туда текст из конфига нельзя`
    );
    return;
  }
  if (!target.details.includes(text)) target.details.push(text);
}

/**
 * Желаемая модель для частей `parts`. Отказывает только по причинам, которые касаются хотя бы
 * одной из них; данные остальных частей в модели при этом могут быть неполными — их и не пишут.
 */
export function deriveModel(sources: ContentSources, legacy: LegacySnapshot, parts: Iterable<ModelPart> = HANDOFF_PARTS): DesiredModel {
  const selected = new Set(parts);
  const reasons = new Refusals();
  const notes: string[] = [];
  const media = new MediaRegistry(reasons);

  const rooms = deriveRooms(sources.rooms, media, reasons);
  const showcase = deriveShowcase(sources, legacy, media, reasons);

  const blocking = reasons.list.filter((r) => r.parts.some((p) => selected.has(p))).map((r) => r.message);
  if (blocking.length > 0) throw new BootstrapRefusal([...new Set(blocking)]);

  return {
    ...rooms,
    ...showcase,
    media: media.items,
    notes,
  };
}
