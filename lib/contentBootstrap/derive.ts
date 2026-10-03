import type Database from "better-sqlite3";
import type { CareItem, FeaturedService, Room, ServiceCategory } from "@/types";
import {
  PARTS,
  type ContentDecisions,
  type CoverField,
  type MergeVariant,
  type Part,
  type ServiceLink,
  type ShowcaseBlock,
  type TextFate,
} from "@/lib/contentBootstrap/types";

/**
 * Желаемое состояние новой модели (задача 20, этап 4): из конфига, решений владельца и того,
 * что сейчас лежит в старых таблицах (room_overrides, services). Чистая функция: ничего не
 * пишет, соединение только читает. Не импортирует `@/lib/db` — вызывать её можно и там, где
 * lib/db.ts ещё не готов (правило задачи 19).
 *
 * Всё выводится из источников: число категорий, фото, удобств, пунктов и групп — любое.
 * Противоречие или неоднозначность — отказ со списком причин, а не догадка.
 */

/** Ключи групп удобств номера: фиксированный набор первой версии (этап 2) */
const AMENITY_GROUP_KEYS = ["comfort", "bathroom", "tech", "service"] as const;

const ROOM_PARTS: readonly Part[] = ["rooms", "room_photos", "room_feature", "room_amenities"];
const PLACEMENT_PARTS: readonly Part[] = ["placements_featured", "placements_catalog", "placements_home"];
const SHOWCASE_PARTS: readonly Part[] = ["service_showcase", "hotel_amenities", ...PLACEMENT_PARTS];
const PLACEMENT_PART: Record<ShowcaseBlock, Part> = {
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
  readonly list: { parts: readonly Part[]; message: string }[] = [];
  add(parts: readonly Part[], message: string): void {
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
  featured: FeaturedService[];
  catalog: ServiceCategory[];
  care: CareItem[];
  decisions: ContentDecisions;
}

export interface LegacyOverride {
  pricePerNight: number | null;
  description: string | null;
  isActive: boolean;
}

export interface LegacyService {
  id: string;
  name: string;
  /** Короткий текст — его ведёт админка, перенос его только читает */
  description: string;
}

export interface LegacySnapshot {
  overrides: Map<string, LegacyOverride>;
  services: LegacyService[];
}

export interface DesiredMedia {
  path: string;
  alt: string | null;
  focal: string | null;
}

/** Колонки room_categories, которыми владеет часть `rooms` (всё, кроме feature_*) */
export interface DesiredCategory {
  id: string;
  slug: string;
  status: "published";
  is_active: 0 | 1;
  published_at: null;
  name: string;
  description: string;
  long_description: string;
  additional_note: string;
  tagline: string;
  story_heading: string;
  capacity: number;
  area: number;
  layout_detail: string;
  layout_label: string;
  highlight: string;
  signature_value: string;
  signature_label: string;
  context_label: string;
  key_features: string;
  catalog_group: string | null;
  sort_priority: number | null;
  price_per_night: number;
  units_count: number;
}

export interface DesiredFeature {
  categoryId: string;
  enabled: 0 | 1;
  eyebrow: string | null;
  heading: string | null;
  text: string | null;
  mediaPath: string | null;
}

export interface DesiredAmenity {
  name: string;
  group_key: string;
  icon: null;
  sort_order: number;
}

export interface DesiredServiceShowcase {
  serviceId: string;
  display_name: string | null;
  detail_description: string | null;
  card_status: string | null;
  schedule: string | null;
  details: string[];
  note: string | null;
  mediaPaths: string[];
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
  categories: DesiredCategory[];
  photos: { categoryId: string; paths: string[] }[];
  features: DesiredFeature[];
  amenities: DesiredAmenity[];
  amenityLinks: { categoryId: string; names: string[] }[];
  services: DesiredServiceShowcase[];
  hotelAmenities: DesiredHotelAmenity[];
  placements: DesiredPlacement[];
  media: Map<string, DesiredMedia>;
  ledger: LedgerEntry[];
  /** Правки старой базы, которые runtime не применяет: перенос их тоже не применяет */
  notes: string[];
}

interface OverrideRow {
  room_id: string;
  price_per_night: number | null;
  description: string | null;
  is_active: number;
}

/** Снимок старых таблиц — то, что сейчас действует на сайте и в админке */
export function readLegacy(db: Database.Database): LegacySnapshot {
  const overrides = db.prepare("SELECT room_id, price_per_night, description, is_active FROM room_overrides").all() as OverrideRow[];
  const services = db.prepare("SELECT id, name, description FROM services ORDER BY sort_order, created_at, id").all() as LegacyService[];
  return {
    overrides: new Map(
      overrides.map((row) => [
        row.room_id,
        { pricePerNight: row.price_per_night, description: row.description, isActive: Boolean(row.is_active) },
      ])
    ),
    services,
  };
}

/** Сравнение текстов «то же ли это слово»: регистр и пробелы по краям не различают сущности */
export function sameText(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("ru-RU") === b.trim().toLocaleLowerCase("ru-RU");
}

/**
 * Общий порядок, согласованный со всеми последовательностями: A раньше B в одной из них —
 * A раньше B в результате. Равные — по первому появлению. Противоречие (A раньше B в одной и
 * B раньше A в другой) общим порядком не выразить — это отказ, а не молча выбранный вариант.
 */
function mergeOrder(sequences: string[][], label: string, reasons: Refusals): string[] {
  const firstSeen = new Map<string, number>();
  const after = new Map<string, Set<string>>();
  for (const sequence of sequences) {
    sequence.forEach((item, index) => {
      if (!firstSeen.has(item)) firstSeen.set(item, firstSeen.size);
      if (!after.has(item)) after.set(item, new Set());
      if (index > 0) after.get(sequence[index - 1]!)!.add(item);
    });
  }
  const indegree = new Map([...firstSeen.keys()].map((item) => [item, 0]));
  for (const targets of after.values()) for (const t of targets) indegree.set(t, indegree.get(t)! + 1);

  const result: string[] = [];
  const ready = () =>
    [...indegree].filter(([, d]) => d === 0).map(([item]) => item).sort((a, b) => firstSeen.get(a)! - firstSeen.get(b)!);
  for (let next = ready(); next.length > 0; next = ready()) {
    const item = next[0]!;
    result.push(item);
    indegree.delete(item);
    for (const t of after.get(item)!) if (indegree.has(t)) indegree.set(t, indegree.get(t)! - 1);
  }
  if (indegree.size > 0) {
    reasons.add(["room_amenities"], `${label}: порядок в разных категориях противоречит друг другу (${[...indegree.keys()].join(", ")})`);
  }
  return result;
}

class MediaRegistry {
  readonly items = new Map<string, DesiredMedia>();
  /** Какие части ссылаются на изображение: расхождение подписи касается их всех */
  private users = new Map<string, Set<Part>>();
  constructor(private reasons: Refusals) {}

  add(path: string, alt: string | null, focal: string | null, where: string, part: Part): string {
    const existing = this.items.get(path);
    const users = this.users.get(path) ?? new Set<Part>();
    users.add(part);
    this.users.set(path, users);
    if (!existing) {
      this.items.set(path, { path, alt, focal });
    } else if (existing.alt !== alt || existing.focal !== focal) {
      this.reasons.add(
        [...users],
        `изображение ${path} используется с разными подписями или кадрированием (${where}): одно изображение — одна подпись`
      );
    }
    return path;
  }
}

function deriveRooms(rooms: Room[], legacy: LegacySnapshot, media: MediaRegistry, reasons: Refusals, notes: string[]) {
  const categories: DesiredCategory[] = [];
  const photos: DesiredModel["photos"] = [];
  const features: DesiredFeature[] = [];
  const seen = new Set<string>();

  for (const room of rooms) {
    if (seen.has(room.id)) reasons.add(ROOM_PARTS, `категория ${room.id} указана в конфиге дважды`);
    seen.add(room.id);

    // Действующее значение — как в lib/rooms.ts: правка администратора, иначе конфиг
    const override = legacy.overrides.get(room.id);
    categories.push({
      id: room.id,
      // Публичный адрес сейчас /rooms/<id>: slug равен id, чтобы он не изменился
      slug: room.id,
      status: "published",
      is_active: (override?.isActive ?? true) ? 1 : 0,
      // Момент публикации неизвестен — не выдумывается (как confirmed_at у старых броней)
      published_at: null,
      name: room.name,
      description: override?.description ?? room.description,
      long_description: room.longDescription,
      additional_note: room.additionalNote,
      tagline: room.tagline,
      story_heading: room.storyHeading,
      capacity: room.capacity,
      area: room.area,
      layout_detail: room.layoutDetail,
      layout_label: room.layoutLabel,
      highlight: room.highlight,
      signature_value: room.signature.value,
      signature_label: room.signature.label,
      context_label: room.contextLabel,
      key_features: JSON.stringify(room.keyFeatures),
      catalog_group: room.group ?? null,
      sort_priority: room.sortPriority ?? null,
      price_per_night: override?.pricePerNight ?? room.pricePerNight,
      units_count: room.unitsCount,
    });

    // Сайт показывает [photo, ...gallery]; подпись выводится из названия номера — alt пустой
    const paths = [room.photo, ...room.gallery].filter((p) => p);
    const repeated = paths.filter((p, i) => paths.indexOf(p) !== i);
    if (repeated.length > 0) {
      reasons.add(["room_photos"], `категория ${room.id}: фото ${[...new Set(repeated)].join(", ")} стоит в галерее дважды`);
    }
    paths.forEach((p) => media.add(p, null, null, `фото категории ${room.id}`, "room_photos"));
    photos.push({ categoryId: room.id, paths });

    const feature = room.feature;
    if (feature) {
      if (feature.image) media.add(feature.image, null, null, `«Главное в номере» ${room.id}`, "room_feature");
      features.push({
        categoryId: room.id,
        enabled: 1,
        eyebrow: feature.eyebrow,
        heading: feature.heading,
        text: feature.text,
        mediaPath: feature.image || null,
      });
    } else {
      features.push({ categoryId: room.id, enabled: 0, eyebrow: null, heading: null, text: null, mediaPath: null });
    }
  }

  for (const id of legacy.overrides.keys()) {
    if (!seen.has(id)) notes.push(`правка администратора для категории ${id}, которой нет в конфиге: сайт её не применяет, перенос тоже`);
  }
  return { categories, photos, features };
}

function deriveAmenities(rooms: Room[], reasons: Refusals) {
  const refuse = (message: string) => reasons.add(["room_amenities"], message);
  const titles = new Map<string, string>();
  const groupSequences: string[][] = [];
  const itemSequences = new Map<string, string[][]>();
  const groupOfItem = new Map<string, string>();
  const links: DesiredModel["amenityLinks"] = [];

  for (const room of rooms) {
    const keys: string[] = [];
    const names: string[] = [];
    for (const group of room.amenityCategories) {
      const key = group.icon as string;
      if (!(AMENITY_GROUP_KEYS as readonly string[]).includes(key)) {
        refuse(`категория ${room.id}: группа удобств «${group.title}» с неизвестным ключом ${key}`);
        continue;
      }
      if (keys.includes(key)) refuse(`категория ${room.id}: группа удобств ${key} указана дважды`);
      keys.push(key);
      const title = titles.get(key);
      if (title === undefined) titles.set(key, group.title);
      else if (title !== group.title) {
        refuse(`группа удобств ${key} называется по-разному: «${title}» и «${group.title}»`);
      }

      const repeated = group.items.filter((item, i) => group.items.indexOf(item) !== i);
      if (repeated.length > 0) refuse(`категория ${room.id}: удобство «${repeated[0]}» указано дважды`);
      for (const item of group.items) {
        const other = groupOfItem.get(item);
        if (other && other !== key) {
          refuse(`удобство «${item}» стоит в разных группах (${other} и ${key}): у удобства одна группа`);
        }
        groupOfItem.set(item, key);
        if (names.includes(item)) refuse(`категория ${room.id}: удобство «${item}» указано дважды`);
        names.push(item);
      }
      if (!itemSequences.has(key)) itemSequences.set(key, []);
      itemSequences.get(key)!.push(group.items);
    }
    groupSequences.push(keys);
    links.push({ categoryId: room.id, names });
  }

  const groupOrder = mergeOrder(groupSequences, "порядок групп удобств", reasons);
  const amenities: DesiredAmenity[] = [];
  for (const key of groupOrder) {
    for (const name of mergeOrder(itemSequences.get(key) ?? [], `порядок удобств группы ${key}`, reasons)) {
      amenities.push({ name, group_key: key, icon: null, sort_order: amenities.length });
    }
  }
  // Названия и порядок групп только проверяются на согласованность: в модели их нет, они
  // остаются в конфиге и переходят в код на этапе 7
  return { amenities, links };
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
        mediaPaths: [],
      },
    ])
  );
  // Названия, под которыми услуга видна на витрине или в бронировании — для поиска совпадений
  const serviceTexts = legacy.services.map((s) => ({ id: s.id, text: s.name }));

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
    if (card.image) media.add(card.image.src, card.image.alt, card.image.focal ?? null, o.where, "service_showcase");
    Object.assign(target, {
      // Карточка показывает свой заголовок независимо от названия услуги в БД — так и остаётся
      display_name: card.title,
      detail_description: card.description,
      card_status: card.status ?? null,
      schedule: card.schedule ?? null,
      details: [...(card.details ?? [])],
      note: card.note ?? null,
      mediaPaths: card.image ? [card.image.src] : [],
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
    parts: readonly Part[];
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
      // Текст пункта: совпадает с названием услуги — места не нужно; иначе решение обязательно
      const named = sameText(o.title, service.name) || (target.display_name !== null && sameText(o.title, target.display_name));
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
  placementPart: Part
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
export function deriveModel(sources: ContentSources, legacy: LegacySnapshot, parts: Iterable<Part> = PARTS): DesiredModel {
  const selected = new Set(parts);
  const reasons = new Refusals();
  const notes: string[] = [];
  const media = new MediaRegistry(reasons);

  const rooms = deriveRooms(sources.rooms, legacy, media, reasons, notes);
  const amenities = deriveAmenities(sources.rooms, reasons);
  const showcase = deriveShowcase(sources, legacy, media, reasons);

  const blocking = reasons.list.filter((r) => r.parts.some((p) => selected.has(p))).map((r) => r.message);
  if (blocking.length > 0) throw new BootstrapRefusal([...new Set(blocking)]);

  return {
    ...rooms,
    amenities: amenities.amenities,
    amenityLinks: amenities.links,
    ...showcase,
    media: media.items,
    notes,
  };
}
