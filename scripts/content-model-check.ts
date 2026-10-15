import { isDeepStrictEqual } from "node:util";
import { siteConfig } from "@/config/site.config";
import { BootstrapRefusal, deriveModel, sameText, type ContentSources, type DesiredModel, type LegacySnapshot } from "@/lib/contentBootstrap/derive";
import { configSources } from "@/lib/contentBootstrap/sources";
import { HANDOFF_PARTS, type ContentDecisions } from "@/lib/contentBootstrap/types";
import { deriveHomeCareItems, HomeCareHandoffRefusal } from "@/lib/db/homeCareHandoff";
import type { Room } from "@/types";

/**
 * Вывод модели из конфига и решений владельца (lib/contentBootstrap/derive.ts) — то, на чём держатся
 * переходы витрины, единой модели услуг, фото категорий и «Сервиса и заботы». Заменяет ту часть удалённой
 * проверки `check:content`, которую не покрывает ни одна проверка переходов: что вывод согласован с
 * конфигом при ДРУГИХ данных и что противоречивые источники отказывают, а не переносятся. Результат
 * переходов на базе сверяют их собственные проверки (check:services, check:service-model, check:rooms,
 * check:room-media, check:home-care).
 *
 *   npm run check:content-model
 *
 * 1. конфиг этого отеля выводится без отказа, и модель согласована с ним (`modelProblems`);
 * 2. другие отели (больше и меньше категорий, без фото, без «Главного», другое число карточек, пунктов,
 *    групп списка и пунктов главной, пустые блоки): вывод без отказа и та же согласованность; пункты
 *    «Сервиса и заботы» выводятся в услуги по тем же решениям, а пункт без связи — отказ перехода;
 * 3. недопустимые источники: каждый — отказ без частичного результата;
 * 4. чувствительность: каждая намеренная порча модели ловится `modelProblems`, иначе проверка пуста.
 *
 * Базы нет: вывод читает только конфиг, решения и названия услуг. Рабочие данные не открываются. Падение — код 1.
 * Обязательна при правке lib/contentBootstrap/**, config/content-bootstrap.ts, config/service-public-migration.ts,
 * lib/db/homeCareHandoff.ts (вывод пунктов) и блоков витрины, списка, «Сервиса и заботы» и номеров в site.config.ts.
 */

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

/** Услуги до переносов — как их видит вывод модели (readLegacy, только id, название и короткий текст) */
const legacy: LegacySnapshot = { services: siteConfig.services.map((s) => ({ id: s.id, name: s.name, description: s.description })) };

const derive = (sources: ContentSources): DesiredModel => deriveModel(sources, legacy, HANDOFF_PARTS);

/** Что не так с моделью относительно источников; пусто — согласована */
function modelProblems(model: DesiredModel, sources: ContentSources): string[] {
  const problems: string[] = [];
  const groups = new Map<string, DesiredModel["placements"]>();
  for (const placement of model.placements) {
    const key = `${placement.block}|${placement.group_key}`;
    groups.set(key, [...(groups.get(key) ?? []), placement]);
  }
  for (const [key, list] of groups) {
    const orders = list.map((p) => p.sort_order);
    if (!isDeepStrictEqual(orders, orders.map((_, i) => i))) problems.push(`${key}: места не 0..N−1 по порядку (${orders.join()})`);
    const refs = list.map((p) => JSON.stringify(p.ref));
    if (new Set(refs).size !== refs.length) problems.push(`${key}: одна сущность дважды`);
  }
  const count = (block: string, group = "") => groups.get(`${block}|${group}`)?.length ?? 0;
  if (count("services_featured") !== sources.featured.length) problems.push(`«Ключевые услуги»: ${count("services_featured")} размещений на ${sources.featured.length} карточек`);
  if (count("home_care") !== sources.care.length) problems.push(`«Сервис и забота»: ${count("home_care")} размещений на ${sources.care.length} пунктов`);
  for (const category of sources.catalog) {
    if (count("services_catalog", category.id) !== category.items.length) problems.push(`список, группа ${category.id}: ${count("services_catalog", category.id)} размещений на ${category.items.length} пунктов`);
  }
  const blocks = new Set(model.placements.map((p) => p.block));
  if (![...blocks].every((b) => b === "services_featured" || b === "services_catalog" || b === "home_care")) problems.push("неизвестный блок размещений");
  const catalogGroups = new Set(model.placements.filter((p) => p.block === "services_catalog").map((p) => p.group_key));
  if (!sources.catalog.every((c) => c.items.length === 0 || catalogGroups.has(c.id))) problems.push("у группы списка нет размещений");

  // Карточка с услугой — размещение услуги, без услуги — возможности отеля
  const featured = groups.get("services_featured|") ?? [];
  sources.featured.forEach((card, index) => {
    const ref = featured[index]?.ref;
    if (card.serviceId && !(ref && "service" in ref && ref.service === card.serviceId)) problems.push(`карточка «${card.title}»: ожидалась услуга ${card.serviceId}`);
    if (!card.serviceId && !(ref && "hotelAmenity" in ref)) problems.push(`карточка «${card.title}»: ожидалась возможность отеля`);
  });
  // Возможности отеля уникальны и не совпадают ни с одной услугой
  const names = model.hotelAmenities.map((h) => h.name);
  if (names.some((n, i) => names.findIndex((m) => sameText(m, n)) !== i)) problems.push("две возможности отеля с одним названием");
  for (const name of names) {
    const clash = legacy.services.find((s) => sameText(s.name, name));
    if (clash) problems.push(`возможность «${name}» совпадает с услугой ${clash.id}`);
  }
  // Каждое размещение ведёт на существующую услугу или возможность
  const known = new Set(names);
  const serviceIds = new Set(legacy.services.map((s) => s.id));
  for (const placement of model.placements) {
    if ("hotelAmenity" in placement.ref ? !known.has(placement.ref.hotelAmenity) : !serviceIds.has(placement.ref.service)) {
      problems.push(`${placement.block}: размещение ведёт на несуществующую сущность ${JSON.stringify(placement.ref)}`);
    }
  }
  // Фото: каждое используемое — в реестре media; категории — в порядке источника
  const paths = [
    ...model.photos.flatMap((p) => p.paths),
    ...model.services.flatMap((s) => s.images.map((i) => i.path)),
    ...model.hotelAmenities.flatMap((h) => (h.mediaPath ? [h.mediaPath] : [])),
  ];
  for (const path of new Set(paths)) if (!model.media.has(path)) problems.push(`фото ${path} не в реестре media`);
  if (!isDeepStrictEqual(model.photos.map((p) => p.categoryId), sources.rooms.map((r) => r.id))) problems.push("категории фото не в порядке источника");
  return problems;
}

/** Решения, относящиеся только к пунктам, что есть в этом наборе (иначе они устарели и отказ — другой) */
function fitDecisions(sources: ContentSources): ContentDecisions {
  const texts = new Set([...sources.featured.map((c) => c.title), ...sources.catalog.flatMap((c) => c.items), ...sources.care.map((c) => c.title)]);
  const has = (block: string, group: string, text: string) =>
    block === "home_care" ? sources.care.some((c) => c.title === text) : sources.catalog.some((c) => c.id === group && c.items.includes(text));
  return {
    serviceLinks: sources.decisions.serviceLinks.filter((l) => has(l.block, l.group ?? "", l.text)),
    hotelAmenityMerges: sources.decisions.hotelAmenityMerges
      .map((m) => ({ ...m, variants: m.variants.filter((v) => texts.has(v.text)) }))
      .filter((m) => m.variants.length > 0),
  };
}

function variant(name: string, edit: (s: ContentSources) => void): [string, ContentSources] {
  const s = structuredClone(configSources);
  edit(s);
  s.decisions = fitDecisions(s);
  return [name, s];
}

function otherHotels(): [string, ContentSources][] {
  const anyPhoto = configSources.rooms.flatMap((r) => [r.photo, ...r.gallery]);
  return [
    variant("на одну категорию больше, общие фото, без sortPriority и группы", (s) => {
      const extra = structuredClone(s.rooms[s.rooms.length - 1]!);
      extra.id = "family";
      extra.name = "Семейный";
      extra.gallery = [anyPhoto[0]!, anyPhoto[anyPhoto.length - 1]!];
      delete extra.sortPriority;
      delete extra.group;
      s.rooms.push(extra);
    }),
    variant("одна категория", (s) => {
      s.rooms = [s.rooms[s.rooms.length - 1]!];
    }),
    variant("галерея из одного фото, «Главное» с отдельным фото и без «Главного»", (s) => {
      s.rooms[0]!.gallery = [];
      s.rooms[0]!.feature!.image = "/images/rooms/shared/room-bed-detail.png";
      if (s.rooms[1]) delete (s.rooms[1] as Partial<Room>).feature;
    }),
    variant("карточки: без фото, новая без услуги, на одну меньше", (s) => {
      const relied = new Set(s.decisions.hotelAmenityMerges.filter((m) => m.variants.some((v) => "covered" in v && v.covered.length > 0)).map((m) => m.name));
      const removable = s.featured.findIndex((c) => !c.serviceId && !relied.has(c.title));
      s.featured.splice(removable >= 0 ? removable : s.featured.length - 1, 1);
      const withService = s.featured.findIndex((c) => c.serviceId);
      const noService = s.featured.find((c) => !c.serviceId);
      if (noService) delete noService.image;
      if (withService >= 0 && s.featured[withService]) delete s.featured[withService]!.image;
      s.featured.push({ id: "conf", title: "Конференц-сервис", description: "Подготовим зал к встрече.", status: "on_request", image: { src: "/images/services/cta.png", alt: "Зал" } });
    }),
    variant("две группы списка с другим числом пунктов, три пункта главной", (s) => {
      s.catalog = [
        { ...s.catalog[0]!, items: s.catalog[0]!.items.slice(0, 3) },
        { ...s.catalog[s.catalog.length - 1]!, items: [...s.catalog[s.catalog.length - 1]!.items, "Утюг", "Зонт"] },
      ];
      s.care = s.care.slice(0, 3);
    }),
    variant("пустые «Ключевые услуги» и «Сервис и забота», один пункт списка", (s) => {
      s.featured = [];
      s.care = [];
      s.catalog = [{ id: "only", title: "Всё", items: ["Лифт"] }];
    }),
  ];
}

/** Недопустимые источники: каждый — отказ без результата */
function refusals(): [string, ContentSources][] {
  const make = (name: string, edit: (s: ContentSources) => void): [string, ContentSources] => {
    const s = structuredClone(configSources);
    edit(s);
    return [name, s];
  };
  const card = (s: ContentSources) => s.featured.find((c) => c.serviceId)!;
  return [
    make("карточка ссылается на несуществующую услугу", (s) => (card(s).serviceId = "nope")),
    make("пункт списка совпадает с названием услуги без решения", (s) => s.catalog[0]!.items.push(s.services.at(-1)!.name)),
    make("решение ссылается на пункт, которого нет", (s) => {
      const l = s.decisions.serviceLinks.find((x) => x.block === "services_catalog")!;
      const group = s.catalog.find((c) => c.id === l.group)!;
      group.items = group.items.filter((t) => t !== l.text);
    }),
    make("одно фото с разными подписями у номера и возможности отеля", (s) => {
      const c = s.featured.find((x) => !x.serviceId && x.image)!;
      c.image = { src: s.rooms[0]!.photo, alt: "Своя подпись" };
    }),
    make("одна сущность дважды в одной группе", (s) => {
      const m = s.decisions.hotelAmenityMerges.find((x) => x.variants.some((v) => s.catalog.some((c) => c.items.includes(v.text))))!;
      const group = s.catalog.find((c) => m.variants.some((v) => c.items.includes(v.text)))!;
      group.items.push(m.name);
    }),
    make("короткий текст возможности в двух местах по-разному", (s) => {
      const m = s.decisions.hotelAmenityMerges.find((x) => x.variants.some((v) => "store" in v && v.store === "description"))!;
      s.care.push({ title: m.name, description: "Другой короткий текст" });
    }),
    make("убрана карточка, на поля которой опирается решение", (s) => {
      const relied = s.decisions.hotelAmenityMerges.find((m) => m.variants.some((v) => "covered" in v && v.covered.some((f) => f === "schedule" || f === "details")))!;
      s.featured = s.featured.filter((c) => c.title !== relied.name);
    }),
    make("решение обещает смысл в пустом поле", (s) => {
      const v = s.decisions.hotelAmenityMerges.flatMap((m) => m.variants).find((x) => "covered" in x)!;
      Object.assign(v, { covered: ["note"] });
      delete (v as { store?: string }).store;
    }),
    make("решение кладёт текст в короткий текст услуги (его ведёт админка)", (s) => {
      const l = s.decisions.serviceLinks.find((x) => x.title)!;
      l.title = { store: "description" };
    }),
  ];
}

function refused(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof BootstrapRefusal;
  }
}

function main(): void {
  console.log("1. Конфиг этого отеля:");
  const base = derive(configSources);
  check("выводится без отказа", base.placements.length > 0);
  check("модель согласована с конфигом", modelProblems(base, configSources).length === 0, modelProblems(base, configSources).join(" | "));
  check("повторный вывод тот же", isDeepStrictEqual(derive(configSources).placements, base.placements) && isDeepStrictEqual(derive(configSources).hotelAmenities, base.hotelAmenities));
  const care = deriveHomeCareItems();
  check("пункты «Сервиса и заботы» выводятся в услуги: по пункту конфига, без повторов", care.length === Math.min(configSources.care.length, 4) && new Set(care.map((c) => c.serviceId)).size === care.length);

  console.log("\n2. Другие отели:");
  for (const [name, sources] of otherHotels()) {
    let model: DesiredModel | null = null;
    let error = "";
    try {
      model = derive(sources);
    } catch (e) {
      error = String(e);
    }
    check(`${name}: вывод без отказа`, model !== null, error.slice(0, 300));
    if (model) check(`${name}: модель согласована с источниками`, modelProblems(model, sources).length === 0, modelProblems(model, sources).join(" | "));
    // «Сервис и забота»: у каждого пункта этого набора есть услуга по решениям или карте
    const careError = (() => {
      try {
        deriveHomeCareItems({ items: sources.care }, sources.decisions);
        return "";
      } catch (e) {
        return e instanceof HomeCareHandoffRefusal ? "refusal" : String(e);
      }
    })();
    check(`${name}: пункты главной выводятся в услуги без отказа`, careError === "", careError);
  }
  check(
    "пункт главной без услуги и без возможности из карты — отказ перехода «Сервиса и заботы», а не пропуск",
    (() => {
      try {
        deriveHomeCareItems({ items: [{ title: "Совсем новый пункт", description: "Текст" }, ...configSources.care.slice(0, 2)] }, configSources.decisions);
        return false;
      } catch (e) {
        return e instanceof HomeCareHandoffRefusal;
      }
    })()
  );

  console.log("\n3. Недопустимые источники — отказ:");
  for (const [name, sources] of refusals()) check(`${name}`, refused(() => derive(sources)));

  console.log("\n4. Чувствительность: порча модели ловится:");
  const corrupt: [string, (m: DesiredModel) => void][] = [
    ["потеряно размещение «Сервиса и заботы»", (m) => void m.placements.splice(m.placements.findIndex((p) => p.block === "home_care"), 1)],
    ["потеряно размещение «Ключевых услуг»", (m) => void m.placements.splice(m.placements.findIndex((p) => p.block === "services_featured"), 1)],
    ["потеряно размещение списка", (m) => void m.placements.splice(m.placements.findIndex((p) => p.block === "services_catalog"), 1)],
    ["сбит порядок размещений", (m) => void (m.placements.find((p) => p.block === "home_care")!.sort_order = 7)],
    ["размещение продублировано", (m) => void m.placements.push({ ...m.placements.find((p) => p.block === "home_care")! })],
    ["возможность отеля продублирована", (m) => void m.hotelAmenities.push({ ...m.hotelAmenities[0]! })],
    ["фото не в реестре media", (m) => void m.media.delete([...m.media.keys()][0]!)],
    ["размещение ведёт в никуда", (m) => void (m.placements.find((p) => p.block === "home_care")!.ref = { service: "net-takoj" })],
  ];
  for (const [name, apply] of corrupt) {
    const model = derive(configSources);
    apply(model);
    check(name, modelProblems(model, configSources).length > 0);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}\n${failures.map((f) => ` - ${f}`).join("\n")}`);
  if (failures.length > 0) process.exit(1);
}

main();
