import { spawn, spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  NO_FILTERS,
  amenitiesCount,
  categoriesCount,
  groupViews,
  hasActiveFilters,
  hidesNewAmenity,
  hidesRowsInGroup,
  inCategories,
  inUseReason,
  isGroupOpen,
  matchesFilters,
  usageCounts,
  type CatalogFilters,
} from "@/lib/amenityCatalogView";
import type { RoomAmenityGroupKey } from "@/lib/roomAmenityGroups";

/**
 * Проверка справочника «Удобства номеров» (C9, частичный этап 14 октября):
 *
 *   npm run check:amenity-catalog
 *
 * Раздел 1 — правила показа (`lib/amenityCatalogView.ts`), без базы: поиск, группа и использование
 * сочетаются; счётчики быстрых фильтров считаются по поиску и группе, но до фильтра использования;
 * при условиях скрыты группы без результатов, без условий видны все; раскрытие аккордеона при
 * условиях и возврат прежнего после сброса; порядок блокируется поиском и фильтром использования, а
 * выбор группы ему не мешает; склонения и текст причины запрета удаления.
 *
 * Раздел 2 — база (`lib/db/amenities.ts`): «используется» — связь с любой категорией, включая
 * черновик и снятую с продажи; переименование и перенос сохраняют id и все связи, ставят удобство в
 * конец новой группы и не ломают порядок старой; порядок выбора в категории не меняется; выбранное
 * удобство не удаляется, невыбранное удаляется.
 *
 * Раздел 3 — конкурентная привязка: два процесса одновременно привязывают удобство к категории и
 * удаляют его. Либо привязка прошла и удаление отказало (`in_use`), либо удаление прошло и привязка
 * отказала (`amenity_missing`), но не оба сразу; контроль — удаление с проверкой вне транзакции
 * записи тот же гонкой теряет связь молча (проверка чувствительна).
 *
 * База — пустая во временной папке ОС, `DATABASE_PATH` и `MEDIA_DIR` заданы процессам до импорта
 * `lib/db`; рабочая база и media не открываются. Любой провал — код 1.
 */

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) return;
  failures += 1;
  console.error(`ПРОВАЛ: ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

// ── 1. Правила показа ───────────────────────────────────────────────────────────────────────

interface Item {
  id: number;
  name: string;
  group: RoomAmenityGroupKey;
  categories: { id: string }[];
}
const cat = (id: string) => ({ id });
const ITEMS: Item[] = [
  { id: 1, name: "Кондиционер", group: "comfort", categories: [cat("a"), cat("b")] },
  { id: 2, name: "Тёплый пол", group: "comfort", categories: [] },
  { id: 3, name: "Фен", group: "bathroom", categories: [cat("a")] },
  { id: 4, name: "ФЕН для волос", group: "bathroom", categories: [] },
  { id: 5, name: "Wi-Fi", group: "tech", categories: [cat("draft")] },
  { id: 6, name: "Smart TV", group: "tech", categories: [] },
];
const f = (patch: Partial<CatalogFilters>): CatalogFilters => ({ ...NO_FILTERS, ...patch });
const ids = (filters: CatalogFilters) => ITEMS.filter((item) => matchesFilters(item, filters)).map((item) => item.id);

function checkView() {
  check("без условий находится всё", ids(NO_FILTERS).length === ITEMS.length && !hasActiveFilters(NO_FILTERS));
  check("поиск без учёта регистра и пробелов по краям", isDeepStrictEqual(ids(f({ q: "  фЕн " })), [3, 4]), ids(f({ q: "  фЕн " })));
  check("поиск пробелами — не условие", !hasActiveFilters(f({ q: "   " })) && ids(f({ q: "   " })).length === ITEMS.length);
  check("использование: «Используются» — связь с любой категорией, включая черновик", isDeepStrictEqual(ids(f({ usage: "used" })), [1, 3, 5]));
  check("использование: «Не используются»", isDeepStrictEqual(ids(f({ usage: "unused" })), [2, 4, 6]));
  check("группа", isDeepStrictEqual(ids(f({ group: "bathroom" })), [3, 4]));
  check("поиск + группа + использование — через «и»", isDeepStrictEqual(ids(f({ q: "фен", group: "bathroom", usage: "unused" })), [4]));
  check("сочетание без совпадений — пусто", ids(f({ q: "кондиционер", group: "tech" })).length === 0);

  check("счётчики без условий: все / используются / не используются", isDeepStrictEqual(usageCounts(ITEMS, NO_FILTERS), { all: 6, used: 3, unused: 3 }));
  check(
    "счётчики учитывают поиск и группу",
    isDeepStrictEqual(usageCounts(ITEMS, f({ q: "фен" })), { all: 2, used: 1, unused: 1 }) &&
      isDeepStrictEqual(usageCounts(ITEMS, f({ group: "comfort" })), { all: 2, used: 1, unused: 1 })
  );
  check(
    "счётчики не зависят от выбранного фильтра использования",
    isDeepStrictEqual(usageCounts(ITEMS, f({ q: "фен", usage: "used" })), usageCounts(ITEMS, f({ q: "фен", usage: "unused" }))) &&
      isDeepStrictEqual(usageCounts(ITEMS, f({ q: "фен", usage: "used" })), usageCounts(ITEMS, f({ q: "фен" })))
  );

  const all = groupViews(ITEMS, NO_FILTERS);
  check("без условий видны все группы в порядке справочника", isDeepStrictEqual(all.map((v) => v.key), ["comfort", "bathroom", "tech", "service"]));
  check("пустая группа без условий видна (в неё можно добавить)", all.find((v) => v.key === "service")!.all.length === 0);
  const searched = groupViews(ITEMS, f({ q: "фен" }));
  check("при поиске остаются только группы с результатами", isDeepStrictEqual(searched.map((v) => v.key), ["bathroom"]));
  check("у группы — найденное и общее число", searched[0]!.found.length === 2 && searched[0]!.all.length === 2);
  const used = groupViews(ITEMS, f({ usage: "used" }));
  check("найденное считается внутри группы, порядок справочника сохранён", isDeepStrictEqual(used.map((v) => [v.key, v.found.map((i) => i.id), v.all.length]), [["comfort", [1], 2], ["bathroom", [3], 2], ["tech", [5], 2]]));
  check("выбранная группа без совпадений не показывается, пустая выдача — ноль групп", groupViews(ITEMS, f({ q: "кондиционер", group: "tech" })).length === 0);
  check("выбор одной группы показывает только её", isDeepStrictEqual(groupViews(ITEMS, f({ group: "tech" })).map((v) => v.key), ["tech"]));

  const manual = new Set<RoomAmenityGroupKey>(["comfort"]);
  check(
    "без условий раскрыта только группа из ручного состояния",
    isGroupOpen("comfort", NO_FILTERS, manual, {}) && !isGroupOpen("bathroom", NO_FILTERS, manual, {})
  );
  check("при условиях раскрыты все группы с результатами", isGroupOpen("bathroom", f({ q: "фен" }), manual, {}) && isGroupOpen("tech", f({ usage: "used" }), manual, {}));
  check("при условиях ручное закрытие поверх раскрытия работает", !isGroupOpen("bathroom", f({ q: "фен" }), manual, { bathroom: false }));
  check(
    "после сброса возвращается прежнее раскрытие (ручное состояние не менялось)",
    isGroupOpen("comfort", NO_FILTERS, manual, {}) && !isGroupOpen("bathroom", NO_FILTERS, manual, {}) && manual.size === 1 && manual.has("comfort")
  );

  check("перестановка: поиск и фильтр использования её блокируют", hidesRowsInGroup(f({ q: "ф" })) && hidesRowsInGroup(f({ usage: "used" })) && hidesRowsInGroup(f({ usage: "unused" })));
  check("перестановка: выбор группы ей не мешает, без условий — тоже", !hidesRowsInGroup(f({ group: "tech" })) && !hidesRowsInGroup(NO_FILTERS) && !hidesRowsInGroup(f({ q: "  " })));

  check("новое удобство скрыто фильтром «Используются»", hidesNewAmenity(f({ usage: "used" }), "Новое", "comfort"));
  check("новое удобство скрыто другим поиском или группой", hidesNewAmenity(f({ q: "фен" }), "Сейф", "comfort") && hidesNewAmenity(f({ group: "tech" }), "Сейф", "comfort"));
  check("новое удобство видно, если подходит под условия", !hidesNewAmenity(f({ q: "сейф", group: "comfort", usage: "unused" }), "Сейф в номере", "comfort"));

  const forms = [1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111];
  check(
    "склонение: категории",
    isDeepStrictEqual(forms.map(categoriesCount), ["1 категория", "2 категории", "4 категории", "5 категорий", "11 категорий", "12 категорий", "14 категорий", "21 категория", "22 категории", "25 категорий", "101 категория", "111 категорий"]),
    forms.map(categoriesCount)
  );
  check("склонение: «в … категориях»", isDeepStrictEqual([1, 2, 5, 11, 21].map(inCategories), ["в 1 категории", "в 2 категориях", "в 5 категориях", "в 11 категориях", "в 21 категории"]));
  check("склонение: удобства", isDeepStrictEqual([1, 3, 7, 12, 21].map(amenitiesCount), ["1 удобство", "3 удобства", "7 удобств", "12 удобств", "21 удобство"]));
  check(
    "причина запрета удаления",
    inUseReason(3) === "Удобство используется в 3 категориях. Сначала уберите его из этих категорий." &&
      inUseReason(1) === "Удобство используется в 1 категории. Сначала уберите его из этих категорий."
  );
}

// ── 2–3. База ───────────────────────────────────────────────────────────────────────────────

const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-amenity-catalog-"));
const MEDIA_DIR = path.join(WORK_DIR, "media");
fs.mkdirSync(MEDIA_DIR);

function envFor(dbPath: string) {
  return { ...process.env, DATABASE_PATH: dbPath, MEDIA_DIR };
}

/** Код сайта в отдельном процессе: база задана окружением до импорта lib/db */
function site<T>(dbPath: string, body: string): T {
  const code = `(async () => {
    const dbRooms = await import("@/lib/db/rooms");
    const amenities = await import("@/lib/db/amenities");
    const view = await import("@/lib/amenityCatalogView");
    const { db } = await import("@/lib/db");
    const result = await (async () => { ${body} })();
    process.stdout.write("\\n@@" + JSON.stringify(result ?? null));
  })().catch((e) => { console.error(e); process.exit(1); })`;
  const result = spawnSync(TSX, ["-e", code], { encoding: "utf-8", env: envFor(dbPath) });
  if (result.status !== 0) throw new Error(`код сайта упал: ${result.stderr.slice(-800)}`);
  return JSON.parse(result.stdout.slice(result.stdout.lastIndexOf("@@") + 2)) as T;
}

interface DbResult {
  hidden: { used: boolean; draftSeen: boolean; offSaleSeen: boolean; count: number; inUsedFilter: boolean; inUnusedFilter: boolean };
  afterMove: { same: boolean; id: number; name: string; group: string; links: string[]; linksBefore: string[]; orderD: number[]; orderDBefore: number[]; techLast: boolean; strict: boolean; kept: number };
  stale: string;
  reorderOld: string;
  blocked: { ok: boolean; error?: string; categories?: { id: string }[] };
  deleteUsed: boolean;
  deleteUnused: boolean;
  orphans: number;
  fk: number;
}

function checkDatabase(dbPath: string) {
  const r = site<DbResult>(
    dbPath,
    `
    const catalog = () => amenities.listAmenityCatalog();
    const start = catalog();
    const published = dbRooms.listRoomCategoriesForAdmin().filter((c) => c.status === "published");
    const offSale = published[0].id;
    dbRooms.setRoomCategorySale(offSale, false);
    const draft = dbRooms.createRoomCategoryDraft("Черновик для удобств").id;

    // Удобство, которое сейчас никто не выбрал: привязываем только к скрытым категориям
    const x = amenities.createAmenity({ name: "Проверочное удобство", group: "comfort" }).amenity.id;
    const other = start.find((a) => a.group === "comfort" && a.categories.length === 0) ?? start.find((a) => a.group === "comfort");
    dbRooms.updateRoomCategory(draft, { amenityIds: [x, other.id] });
    dbRooms.updateRoomCategory(offSale, { amenityIds: [...dbRooms.getRoomCategoryForAdmin(offSale).amenityIds, x] });
    const used = catalog().find((a) => a.id === x);
    const filters = (usage) => ({ q: "", group: "all", usage });
    const hidden = {
      used: used.categories.length > 0,
      draftSeen: used.categories.some((c) => c.id === draft && c.status === "draft"),
      offSaleSeen: used.categories.some((c) => c.id === offSale && c.status === "published" && c.isActive === false),
      count: used.categories.length,
      inUsedFilter: view.matchesFilters(used, filters("used")),
      inUnusedFilter: view.matchesFilters(used, filters("unused")),
    };

    // Переименование и перенос: id, связи и порядок выбора в категориях остаются
    const linksOf = (id) => db.prepare("SELECT category_id FROM room_category_amenities WHERE amenity_id = ? ORDER BY category_id").all(id).map((r) => r.category_id);
    const linksBefore = linksOf(x);
    const orderDBefore = dbRooms.getRoomCategoryForAdmin(draft).amenityIds;
    const techBefore = catalog().filter((a) => a.group === "tech").map((a) => a.id);
    const moved = amenities.updateAmenity(x, { name: "  Переименованное удобство ", group: "tech" });
    const after = catalog().find((a) => a.id === x);
    const orderD = dbRooms.getRoomCategoryForAdmin(draft).amenityIds;
    const comfortIds = catalog().filter((a) => a.group === "comfort").map((a) => a.id);
    const techIds = catalog().filter((a) => a.group === "tech").map((a) => a.id);
    const pos = (g) => db.prepare("SELECT sort_order FROM amenities WHERE group_key = ? ORDER BY sort_order, id").all(g).map((r) => r.sort_order);
    const strictlyIncreasing = (a) => a.every((v, i) => i === 0 || v > a[i - 1]);
    const positions = { comfort: pos("comfort"), tech: pos("tech") };
    const afterMove = {
      same: moved.ok && moved.amenity.id === x,
      id: after.id, name: after.name, group: after.group,
      links: linksOf(x), linksBefore, orderD, orderDBefore,
      techLast: techIds.slice(0, -1).every((id, i) => id === techBefore[i]) && techIds.at(-1) === x,
      positions,
      strict: strictlyIncreasing(positions.comfort) && strictlyIncreasing(positions.tech),
    };

    // Состав старой группы изменился: прежний список с перенесённым — отказ; новый — принят
    const stale = amenities.reorderAmenityGroup("comfort", [...comfortIds, x]);
    const reorderOld = amenities.reorderAmenityGroup("comfort", [...comfortIds].reverse());

    const blocked = amenities.deleteAmenity(x);
    const catsAfterBlock = linksOf(x).length;
    // Снимаем удобство в обеих скрытых категориях и удаляем
    for (const id of [draft, offSale]) {
      dbRooms.updateRoomCategory(id, { amenityIds: dbRooms.getRoomCategoryForAdmin(id).amenityIds.filter((a) => a !== x) });
    }
    const deleteUsed = amenities.deleteAmenity(x).ok;
    const spare = amenities.createAmenity({ name: "Лишнее", group: "service" }).amenity.id;
    const deleteUnused = amenities.deleteAmenity(spare).ok;
    const orphans = db.prepare("SELECT COUNT(*) AS n FROM room_category_amenities WHERE amenity_id NOT IN (SELECT id FROM amenities) OR category_id NOT IN (SELECT id FROM room_categories)").get().n;
    return { hidden, afterMove: { ...afterMove, kept: catsAfterBlock }, stale, reorderOld, blocked, deleteUsed, deleteUnused, orphans, fk: db.pragma("foreign_key_check").length };`
  );

  check("удобство только в черновике и снятой с продажи категории — «используется» (обе категории, статусы из данных)", r.hidden.used && r.hidden.count === 2 && r.hidden.draftSeen && r.hidden.offSaleSeen, r.hidden);
  check("такое удобство попадает в «Используются» и не попадает в «Не используются»", r.hidden.inUsedFilter && !r.hidden.inUnusedFilter);
  check("переименование и перенос: тот же id, новое имя без пробелов по краям, новая группа", r.afterMove.same && r.afterMove.name === "Переименованное удобство" && r.afterMove.group === "tech", r.afterMove);
  check("переименование и перенос: все связи с категориями на месте", isDeepStrictEqual(r.afterMove.links, r.afterMove.linksBefore) && r.afterMove.links.length === 2, r.afterMove);
  check("перенос: в конец новой группы, прежний порядок группы не сдвинут", r.afterMove.techLast, r.afterMove);
  check("после переноса позиции в обеих группах не повторяются и растут", r.afterMove.strict, r.afterMove);
  check("порядок выбора в категории не меняется от переименования и переноса", isDeepStrictEqual(r.afterMove.orderD, r.afterMove.orderDBefore), r.afterMove);
  check("перестановка: состав группы изменился (перенесённое осталось в списке) — stale", r.stale === "stale", r.stale);
  check("перестановка: актуальный состав принят", r.reorderOld === "ok", r.reorderOld);
  check("используемое удобство не удаляется: in_use и обе категории в ответе, связи целы", r.blocked.error === "in_use" && r.blocked.categories?.length === 2 && r.afterMove.kept === 2, r.blocked);
  check("после снятия во всех категориях удобство удаляется, невыбранное удаляется", r.deleteUsed && r.deleteUnused);
  check("висящих связей нет, внешние ключи целы", r.orphans === 0 && r.fk === 0);
}

type RaceJob = { mode: "bind" | "delete" | "naive-delete"; amenity: number; category: string };
type RaceOut = { result: { ok: boolean; error?: string }; onTime: boolean };

/** Два процесса сайта стартуют от общего момента; барьер — время */
function raceOnce(dbPath: string, jobs: RaceJob[]): Promise<RaceOut[]> {
  const start = Date.now() + 7000;
  return Promise.all(
    jobs.map(
      (job) =>
        new Promise<RaceOut>((resolve, reject) => {
          const code = `(async () => {
            const amenities = await import("@/lib/db/amenities");
            const dbRooms = await import("@/lib/db/rooms");
            const { db } = await import("@/lib/db");
            const job = ${JSON.stringify(job)};
            const onTime = Date.now() < ${start};
            while (Date.now() < ${start}) {}
            let result;
            if (job.mode === "bind") {
              const current = dbRooms.getRoomCategoryForAdmin(job.category).amenityIds;
              result = dbRooms.updateRoomCategory(job.category, { amenityIds: [...current, job.amenity] });
            } else if (job.mode === "delete") {
              result = amenities.deleteAmenity(job.amenity);
            } else {
              // Контроль: проверка использования вне транзакции записи, затем удаление
              const linked = db.prepare("SELECT COUNT(*) AS n FROM room_category_amenities WHERE amenity_id = ?").get(job.amenity).n;
              Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800);
              if (linked === 0) { db.prepare("DELETE FROM amenities WHERE id = ?").run(job.amenity); result = { ok: true }; }
              else result = { ok: false, error: "in_use" };
            }
            process.stdout.write("\\n@@" + JSON.stringify({ result: { ok: result.ok, error: result.error }, onTime }));
          })().catch((e) => { console.error(e); process.exit(1); })`;
          const child = spawn(TSX, ["-e", code], { env: envFor(dbPath) });
          let out = "";
          let err = "";
          child.stdout.on("data", (chunk) => (out += chunk));
          child.stderr.on("data", (chunk) => (err += chunk));
          child.on("close", (status) => {
            if (status !== 0) reject(new Error(`процесс гонки упал: ${err.slice(-500)}`));
            else resolve(JSON.parse(out.slice(out.lastIndexOf("@@") + 2)));
          });
        })
    )
  );
}

async function checkRace(dbPath: string) {
  const state = (amenity: number, category: string) =>
    site<{ exists: boolean; linked: boolean }>(
      dbPath,
      `return { exists: Boolean(db.prepare("SELECT 1 FROM amenities WHERE id = ?").get(${amenity})), linked: Boolean(db.prepare("SELECT 1 FROM room_category_amenities WHERE amenity_id = ? AND category_id = ?").get(${amenity}, ${JSON.stringify(category)})) };`
    );
  const fresh = (label: string) =>
    site<{ amenity: number; category: string }>(
      dbPath,
      `return { amenity: amenities.createAmenity({ name: ${JSON.stringify(label)}, group: "service" }).amenity.id, category: dbRooms.createRoomCategoryDraft(${JSON.stringify(`Категория гонки ${label}`)}).id };`
    );

  for (const round of [1, 2, 3, 4]) {
    const { amenity, category } = fresh(`Гонка привязки ${round}`);
    const [bind, del] = await raceOnce(dbPath, [
      { mode: "bind", amenity, category },
      { mode: "delete", amenity, category },
    ]);
    const after = state(amenity, category);
    const consistent =
      (bind!.result.ok && !del!.result.ok && del!.result.error === "in_use" && after.exists && after.linked) ||
      (!bind!.result.ok && bind!.result.error === "amenity_missing" && del!.result.ok && !after.exists && !after.linked);
    check(
      `гонка привязки и удаления, раунд ${round}: либо привязано и удаление отказало, либо удалено и привязка отказала`,
      bind!.onTime && del!.onTime && consistent,
      { bind: bind!.result, delete: del!.result, after }
    );
  }

  // Контроль: удаление с проверкой вне транзакции записи теряет связь молча — проверка это замечает
  const { amenity, category } = fresh("Контроль привязки");
  const [bind, del] = await raceOnce(dbPath, [
    { mode: "bind", amenity, category },
    { mode: "naive-delete", amenity, category },
  ]);
  const after = state(amenity, category);
  check(
    "контроль: без перепроверки в транзакции привязка и удаление проходят обе, связь пропадает молча (проверка чувствительна)",
    bind!.onTime && del!.onTime && bind!.result.ok && del!.result.ok && !after.exists && !after.linked,
    { bind: bind!.result, naive: del!.result, after }
  );
}

async function main() {
  console.log("1. Правила показа:");
  checkView();

  console.log("2. База — используется, перенос, порядок, удаление:");
  const dbPath = path.join(WORK_DIR, "amenities.db");
  checkDatabase(dbPath);

  console.log("3. Конкурентная привязка и удаление:");
  await checkRace(dbPath);

  if (failures > 0) {
    console.log(`\nПРОВАЛ (${failures}). Временная папка оставлена: ${WORK_DIR}`);
    process.exitCode = 1;
  } else {
    console.log("\nВсё в порядке.");
  }
}

void main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    if (process.exitCode !== 1) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  });
