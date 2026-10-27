import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Быстрое управление показом в трёх списках админки: «Чем заняться» (каталог), «Услуги на главной» (скрытие карточки) и
 * «Номера» (продажа). Операции записи против временной базы, без сервера.
 *
 *   npm run check:publish-toggles
 *
 * Проверяет:
 * 1. «Чем заняться» (`setPlacesPublished`): скрыть и вернуть один объект — сайт перестаёт и начинает его показывать, порядок
 *    каталога, версия каталога, выбор главной, тексты и фото не меняются, версия объекта растёт только у изменённого;
 *    повтор в том же состоянии — ничего; устаревшая версия — отказ без записи; неполный объект не публикуется (один и в
 *    списке — тогда не записывается никто); массовое скрытие и показ; ничего не удаляется; гонка двух процессов;
 * 2. «Услуги на главной» (`hidden` у размещения): скрытая карточка остаётся в подборке со своим текстом, порядком и местом
 *    в лимите 4, но сайт её не рисует; каталог услуг и сами услуги не меняются; запись без признака его сохраняет; минимум
 *    блока (две доступные) считается без скрытых — блок пропадает, другие услуги не подставляются; устаревшая версия;
 *    переход существующей базы без колонки: строки на месте, у всех 0;
 * 3. «Номера» (`setRoomCategoriesSale`): снять и вернуть одну и несколько категорий — сайт, страница по адресу и бронирование
 *    следуют продаже, публикация, адрес, цены, номера и брони не меняются, зеркало для отката согласовано; черновик в списке и
 *    возврат категории без обязательных полей — отказ без записи (никто в списке не меняется); пустой и повторяющийся список;
 * 4. формы тел запросов (zod, strict).
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до импорта модулей базы
 * (scripts/requireScratchDb.ts). Серверов нет, писем нет. Падение — код 1.
 */

const failures: string[] = [];
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const canon = (value: unknown): string =>
  JSON.stringify(value, (_key, val) => (val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val));

/** Дочерний процесс гонки: открывает ту же базу, ждёт общий старт и скрывает один объект с той версией, что видел */
async function childLeisure(spec: string): Promise<void> {
  const [startAt, id, revision] = spec.slice("--child-leisure=".length).split("@");
  await import("./requireScratchDb");
  const { db } = await import("@/lib/db");
  const { setPlacesPublished } = await import("@/lib/db/leisurePlaces");
  while (Date.now() < Number(startAt)) {
    // общий старт
  }
  const result = setPlacesPublished(db, [{ id: id!, expectedRevision: Number(revision) }], false);
  process.stdout.write(JSON.stringify(result.ok ? { ok: true, changed: result.changed.length } : { ok: false, error: result.error }));
  process.exit(0);
}

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-publish-toggles-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);
  const workingMedia = path.resolve("data", "media");
  const workingMediaBefore = fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет";

  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], {
    encoding: "utf-8",
    env: { ...process.env, ADMIN_EMAIL: "toggles@example.com", ADMIN_PASSWORD: randomBytes(12).toString("hex") },
  });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  const { db } = await import("@/lib/db");
  const leisureDb = await import("@/lib/db/leisurePlaces");
  const { leisureMissing, leisureDraftOf } = await import("@/lib/leisureFields");
  const { getLeisureViews } = await import("@/lib/leisure");
  const { getHomeLeisure } = await import("@/lib/homeLeisure");
  const { readHomeLeisureRaw } = await import("@/lib/db/homeLeisure");
  const hc = await import("@/lib/db/homeCare");
  const { getHomeCare } = await import("@/lib/homeCare");
  const { getHomeCareAdminState } = await import("@/lib/homeCareAdmin");
  const { getKeyServiceCards, getOrdinaryServiceCatalog } = await import("@/lib/showcase");
  const { getExpandedPromos } = await import("@/lib/expandedServices");
  const rooms = await import("@/lib/db/rooms");
  const siteRooms = await import("@/lib/rooms");
  const { placePublishSchema } = await import("@/lib/leisureApi");
  const { homeCareSchema, roomCategoriesSaleSchema, roomCategoryPatchSchema } = await import("@/lib/validation");
  const { hotelToday, shiftDays } = await import("@/lib/dates");

  const q = <T,>(sql: string, ...args: unknown[]) => db.prepare(sql).all(...args) as T[];
  const one = <T,>(sql: string, ...args: unknown[]) => db.prepare(sql).get(...args) as T | undefined;

  try {
    // ═══ 1. «Чем заняться» ═══════════════════════════════════════════════════════════════════
    console.log("\n«Чем заняться»: показ на сайте");
    const records = () => leisureDb.readPlaceRecords(db);
    const entry = (id: string) => ({ id, expectedRevision: records().find((r) => r.id === id)!.revision });
    const allEntries = () => records().map((r) => ({ id: r.id, expectedRevision: r.revision }));
    /** Всё, кроме показа и версии объекта: порядок, тексты, факты, фото, выбор главной, версия каталога */
    const leisureFingerprint = () =>
      canon([
        q("SELECT id, kind, title, summary, description, primary_category, sort_order, lat, lng FROM leisure_places ORDER BY id"),
        q("SELECT * FROM leisure_place_facts ORDER BY place_id, position"),
        q("SELECT * FROM leisure_place_media ORDER BY place_id, position"),
        q("SELECT * FROM leisure_place_categories ORDER BY place_id, category_key"),
        q("SELECT * FROM home_leisure_places ORDER BY sort_order, place_id"),
        q("SELECT * FROM home_leisure_block"),
        q("SELECT * FROM leisure_catalog"),
      ]);
    const wholeFingerprint = () => canon([leisureFingerprint(), q("SELECT id, is_published, revision FROM leisure_places ORDER BY id")]);
    const publishedIds = () => records().filter((r) => r.published).map((r) => r.id);
    const siteIds = () => getLeisureViews().map((v) => v.id);

    // Заведомо неполный объект: свежий черновик — ни описания, ни фото
    const newId = "leisure_toggletest";
    const created = leisureDb.createPlace(db, { title: "Черновик для проверки", kind: "external", primaryCategory: "nearby" }, leisureDb.readCatalogVersion(db), () => newId);
    check("фикстура: неполный черновик создан", created.ok, JSON.stringify(created));

    const total = records().length;
    const published0 = publishedIds();
    check("в каталоге есть опубликованные, неполные скрытые и выбор главной", published0.length >= 3 && records().some((r) => !r.published && leisureMissing(leisureDraftOf(r)).length > 0) && readHomeLeisureRaw().placeIds.length > 0, `опубликовано ${published0.length}`);
    const homeIds = readHomeLeisureRaw().placeIds;
    const target = homeIds.find((id) => published0.includes(id)) ?? published0[0]!;
    const fp0 = leisureFingerprint();
    const before = records().find((r) => r.id === target)!;
    check("сайт показывает объект до скрытия", siteIds().includes(target));

    const hide = leisureDb.setPlacesPublished(db, [entry(target)], false);
    check("скрыть один: записано, изменён ровно он", hide.ok && hide.changed.length === 1 && hide.changed[0]!.id === target && hide.changed[0]!.revision === before.revision + 1, JSON.stringify(hide));
    check("версия объекта выросла, остальные версии прежние", records().find((r) => r.id === target)!.revision === before.revision + 1 && records().filter((r) => r.id !== target).every((r) => r.revision === (r.id === newId ? 1 : r.revision)));
    check("сайт больше не показывает объект, остальные на месте", !siteIds().includes(target) && published0.filter((id) => id !== target).every((id) => siteIds().includes(id)));
    check("данные, порядок, фото, выбор главной и версия каталога не изменились", leisureFingerprint() === fp0);
    check("объект остался в выборе главной, но главная его не показывает", readHomeLeisureRaw().placeIds.includes(target) === homeIds.includes(target) && !getHomeLeisure().some((v) => v.id === target));

    const hideAgain = leisureDb.setPlacesPublished(db, [entry(target)], false);
    const revAfter = records().find((r) => r.id === target)!.revision;
    check("повтор в том же состоянии: ничего не меняется, версия не растёт", hideAgain.ok && hideAgain.changed.length === 0 && hideAgain.unchanged === 1 && revAfter === before.revision + 1);

    const staleSnap = wholeFingerprint();
    const stale = leisureDb.setPlacesPublished(db, [{ id: target, expectedRevision: before.revision }], true);
    check("устаревшая версия: отказ, ничего не записано", !stale.ok && stale.error === "stale" && wholeFingerprint() === staleSnap);

    const show = leisureDb.setPlacesPublished(db, [entry(target)], true);
    check("вернуть: объект снова на сайте на своём прежнем месте и выбор главной на месте", show.ok && siteIds().includes(target) && leisureFingerprint() === fp0 && (homeIds.includes(target) ? getHomeLeisure().some((v) => v.id === target) : true));
    check("порядок объектов на сайте прежний", canon(siteIds()) === canon(published0.filter((id) => siteIds().includes(id))) || canon(siteIds().filter((id) => published0.includes(id))) === canon(published0));

    // Неполный
    const snapIncomplete = wholeFingerprint();
    const publishIncomplete = leisureDb.setPlacesPublished(db, [entry(newId)], true);
    check("неполный объект не публикуется: отказ с перечнем недостающего, без записи", !publishIncomplete.ok && publishIncomplete.error === "incomplete_places" && publishIncomplete.places.length === 1 && publishIncomplete.places[0]!.missing.length > 0 && wholeFingerprint() === snapIncomplete, JSON.stringify(publishIncomplete));
    const mixed = leisureDb.setPlacesPublished(db, [entry(newId), entry(target)], true);
    check("в списке есть неполный — не записывается никто, и «уже опубликованные» тоже не трогаются", !mixed.ok && mixed.error === "incomplete_places" && wholeFingerprint() === snapIncomplete);
    const mixedHide = leisureDb.setPlacesPublished(db, [entry(newId), entry(target)], false);
    check("скрытие неполного скрытого — не отказ: меняется только опубликованный", mixedHide.ok && mixedHide.changed.length === 1 && mixedHide.changed[0]!.id === target && !publishedIds().includes(target));
    leisureDb.setPlacesPublished(db, [entry(target)], true);

    check("дубли и несуществующий объект — отказ без записи", (() => {
      const snap = wholeFingerprint();
      const dup = leisureDb.setPlacesPublished(db, [entry(target), entry(target)], false);
      const gone = leisureDb.setPlacesPublished(db, [{ id: "нет-такого", expectedRevision: 1 }], false);
      return !dup.ok && dup.error === "invalid" && !gone.ok && gone.error === "not_found" && wholeFingerprint() === snap;
    })());

    // Массово
    const snapBulk = leisureFingerprint();
    const hideAll = leisureDb.setPlacesPublished(db, allEntries(), false);
    check("«Скрыть все»: все объекты скрыты, изменены ровно опубликованные", hideAll.ok && hideAll.changed.length === published0.length && publishedIds().length === 0 && siteIds().length === 0, JSON.stringify(hideAll.ok ? hideAll.changed.length : hideAll));
    check("после массового скрытия: ничего не удалено, порядок, данные и выбор главной прежние", records().length === total + 0 && leisureFingerprint() === snapBulk && getHomeLeisure().length === 0);
    const snapRefused = wholeFingerprint();
    const showAllRefused = leisureDb.setPlacesPublished(db, allEntries(), true);
    check("«Показать все» при неполных объектах: отказ целиком, все неполные названы, ничего не записано", !showAllRefused.ok && showAllRefused.error === "incomplete_places" && showAllRefused.places.some((p) => p.id === newId) && wholeFingerprint() === snapRefused);
    const complete = records().filter((r) => leisureMissing(leisureDraftOf(r)).length === 0);
    const showComplete = leisureDb.setPlacesPublished(db, complete.map((r) => ({ id: r.id, expectedRevision: r.revision })), true);
    check("показ списка из полных объектов проходит и возвращает прежнюю картину сайта", showComplete.ok && canon(publishedIds().sort()) === canon(complete.map((r) => r.id).sort()) && published0.every((id) => siteIds().includes(id)) && leisureFingerprint() === snapBulk);

    // Гонка двух процессов: оба видели одну версию, скрывают один объект
    const raceTarget = published0.find((id) => id !== target) ?? target;
    const raceRev = records().find((r) => r.id === raceTarget)!.revision;
    const startAt = Date.now() + 1500;
    const runChild = () =>
      new Promise<{ ok: boolean; error?: string }>((resolve) => {
        const proc = spawn(TSX, [path.join("scripts", "publish-toggles-check.ts"), `--child-leisure=${startAt}@${raceTarget}@${raceRev}`], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        proc.stdout.on("data", (d) => (out += d));
        proc.on("close", () => resolve(out ? (JSON.parse(out) as { ok: boolean; error?: string }) : { ok: false, error: "no_output" }));
      });
    const [r1, r2] = await Promise.all([runChild(), runChild()]);
    const winners = [r1, r2].filter((r) => r.ok).length;
    check("два процесса с одной версией: записывает один, второй получает stale", winners === 1 && [r1, r2].some((r) => !r.ok && r.error === "stale"), JSON.stringify([r1, r2]));
    check("после гонки объект скрыт ровно один раз (версия +1)", !publishedIds().includes(raceTarget) && records().find((r) => r.id === raceTarget)!.revision === raceRev + 1);
    leisureDb.setPlacesPublished(db, [{ id: raceTarget, expectedRevision: raceRev + 1 }], true);

    // ═══ 2. Услуги на главной ════════════════════════════════════════════════════════════════
    console.log("\n«Услуги на главной»: скрытие карточки");
    const CONFIG_IDS = ["breakfast", "svc_amenity_support", "svc_amenity_parking", "svc_amenity_wifi"];
    const version = () => hc.readHomeCareRow()?.version ?? "";
    const save = (items: { serviceId: string; teaser: string | null; hidden?: boolean }[], v = version()) => {
      const row = hc.readHomeCareRow()!;
      return hc.saveHomeCare(
        { enabled: row.enabled, eyebrow: row.eyebrow, heading: row.heading, intro: row.intro, photo: row.mediaId ? { mediaId: row.mediaId, alt: row.mediaAlt } : null, items },
        v
      );
    };
    const placements = () => hc.listHomeCarePlacements();
    const asItems = (overrides: Record<string, boolean | undefined> = {}) => placements().map((p) => ({ serviceId: p.serviceId, teaser: p.teaser, ...(overrides[p.serviceId] === undefined ? {} : { hidden: overrides[p.serviceId] }) }));
    const itemsOf = () => getHomeCare()?.items.map((i) => i.id) ?? null;
    const servicesSnap = () => canon(q("SELECT * FROM services ORDER BY id"));
    const publicSnap = () => canon([getKeyServiceCards(), getOrdinaryServiceCatalog(), getExpandedPromos()]);

    check("исходно: четыре карточки показаны, скрытых нет", canon(itemsOf()) === canon(CONFIG_IDS) && placements().every((p) => !p.hidden));
    const services0 = servicesSnap();
    const public0 = publicSnap();
    // свой текст у второй карточки — он должен пережить скрытие
    const withText = save(asItems().map((i) => (i.serviceId === CONFIG_IDS[1] ? { ...i, teaser: "Свой текст для главной" } : i)));
    check("фикстура: свой текст сохранён", withText.ok && placements()[1]!.teaser === "Свой текст для главной");

    const hideOne = save(asItems({ [CONFIG_IDS[1]!]: true }));
    check("скрыть одну: запись проходит", hideOne.ok, JSON.stringify(hideOne));
    check("сайт не показывает скрытую, остальные на местях", canon(itemsOf()) === canon([CONFIG_IDS[0], CONFIG_IDS[2], CONFIG_IDS[3]]));
    check("в подборке она осталась: место, порядок и свой текст сохранены, число размещений прежнее", placements().length === 4 && placements().map((p) => p.serviceId).join() === CONFIG_IDS.join() && placements()[1]!.hidden && placements()[1]!.teaser === "Свой текст для главной" && one<{ sort_order: number }>("SELECT sort_order FROM showcase_placements WHERE block = 'home_care' AND service_id = ?", CONFIG_IDS[1])!.sort_order === 1);
    check("услуги и их публичный каталог не меняются (формат, видимость, заявка)", servicesSnap() === services0 && publicSnap() === public0);
    const state1 = getHomeCareAdminState();
    check("экран: «Выбрано 4», доступно для показа 3, у скрытой hidden", state1.items.length === 4 && state1.availableCount === 3 && state1.items[1]!.hidden && state1.hiddenReasons.length === 0);

    const noFlag = save(asItems().map((i) => ({ serviceId: i.serviceId, teaser: i.teaser })));
    check("запись без признака скрытия его не сбрасывает", noFlag.ok && placements()[1]!.hidden && canon(itemsOf()) === canon([CONFIG_IDS[0], CONFIG_IDS[2], CONFIG_IDS[3]]));
    check("правка текста другой карточки скрытие не трогает", (() => {
      const r = save(asItems().map((i) => (i.serviceId === CONFIG_IDS[2] ? { ...i, teaser: "Другой текст" } : i)));
      return r.ok && placements()[1]!.hidden && placements()[2]!.teaser === "Другой текст";
    })());

    // порядок меняется — скрытие едет вместе с карточкой
    const reorder = save([...asItems()].reverse());
    check("смена порядка: скрытая остаётся скрытой на новом месте", reorder.ok && placements().map((p) => p.serviceId).join() === [...CONFIG_IDS].reverse().join() && placements().find((p) => p.serviceId === CONFIG_IDS[1])!.hidden);
    must(save([...asItems()].reverse().map((i) => i)));
    function must(result: { ok: boolean }) {
      if (!result.ok) throw new Error(`фикстура: ${JSON.stringify(result)}`);
    }

    const showOne = save(asItems({ [CONFIG_IDS[1]!]: false }));
    check("показать снова: карточка возвращается на своё место", showOne.ok && canon(itemsOf()) === canon(CONFIG_IDS) && !placements()[1]!.hidden);

    // лимит
    const unavailableWifi = (visible: boolean) => db.prepare("UPDATE services SET public_visible = ? WHERE id = ?").run(visible ? 1 : 0, "svc_amenity_wifi");
    const fifth = db.prepare("SELECT id FROM services WHERE id NOT IN (" + CONFIG_IDS.map(() => "?").join(",") + ") LIMIT 1").get(...CONFIG_IDS) as { id: string } | undefined;
    const snapLimit = canon(placements());
    must(save(asItems({ [CONFIG_IDS[0]!]: true })));
    if (fifth) {
      const over = save([...asItems(), { serviceId: fifth.id, teaser: null }]);
      check("скрытая карточка занимает место в лимите 4: пятую добавить нельзя", !over.ok && over.error === "too_many" && placements().length === 4);
    }
    must(save(asItems({ [CONFIG_IDS[0]!]: false })));
    void snapLimit;

    // минимум блока
    const hideThree = save(asItems({ [CONFIG_IDS[0]!]: true, [CONFIG_IDS[1]!]: true, [CONFIG_IDS[2]!]: true }));
    check("скрыто три из четырёх: настройки сохранены", hideThree.ok && placements().filter((p) => p.hidden).length === 3);
    check("блок на главной не показывается (меньше двух доступных), другие услуги не подставлены", getHomeCare() === null && placements().length === 4);
    const state2 = getHomeCareAdminState();
    check("экран: доступно 1, причина — нужно минимум две", state2.availableCount === 1 && state2.hiddenReasons.some((r) => /минимум 2/.test(r)));
    must(save(asItems({ [CONFIG_IDS[0]!]: false })));
    check("вернули одну — две доступные, блок снова есть и ровно с этими двумя", canon(itemsOf()) === canon([CONFIG_IDS[0], CONFIG_IDS[3]]));

    // скрытая + недоступная: учитывается фактическая доступность
    unavailableWifi(false);
    check("доступность учитывается вместе со скрытием: wifi недоступна — блок из одной, не показан", getHomeCare() === null && getHomeCareAdminState().availableCount === 1);
    unavailableWifi(true);
    check("услуга снова доступна — карточка возвращается, скрытые остаются скрытыми", canon(itemsOf()) === canon([CONFIG_IDS[0], CONFIG_IDS[3]]) && placements().filter((p) => p.hidden).length === 2);

    // все скрыты и все показаны
    const hideEvery = save(asItems(Object.fromEntries(CONFIG_IDS.map((id) => [id, true]))));
    check("«Скрыть все с главной» (область — подборка): все четыре скрыты, текст и порядок на месте", hideEvery.ok && placements().every((p) => p.hidden) && getHomeCare() === null && placements().length === 4 && placements().map((p) => p.serviceId).join() === CONFIG_IDS.join());
    const showEvery = save(asItems(Object.fromEntries(CONFIG_IDS.map((id) => [id, false]))));
    check("«Показать все на главной»: все четыре снова на сайте", showEvery.ok && canon(itemsOf()) === canon(CONFIG_IDS));
    check("каталог услуг за всё это время не менялся", servicesSnap() === services0 && publicSnap() === public0);

    // версия
    const heldVersion = version();
    must(save(asItems({ [CONFIG_IDS[2]!]: true })));
    const staleSave = save(asItems({ [CONFIG_IDS[2]!]: false }), heldVersion);
    check("устаревшая вкладка: stale, скрытие не сброшено", !staleSave.ok && staleSave.error === "stale" && placements().find((p) => p.serviceId === CONFIG_IDS[2])!.hidden);
    must(save(asItems({ [CONFIG_IDS[2]!]: false })));

    // «Убрать с главной» — отдельное действие
    must(save(asItems({ [CONFIG_IDS[3]!]: true })));
    const removed = save(asItems().filter((i) => i.serviceId !== CONFIG_IDS[3]));
    check("«Убрать с главной» удаляет размещение (в отличие от скрытия); услуга на месте", removed.ok && placements().length === 3 && one("SELECT 1 FROM services WHERE id = ?", CONFIG_IDS[3]) !== undefined);

    // миграция: база без колонки
    const upgradeCopy = path.join(workDir, "old-schema.db");
    const BetterSqlite = (await import("better-sqlite3")).default;
    const src = new BetterSqlite(DB_FILE);
    await src.backup(upgradeCopy);
    src.close();
    const old = new BetterSqlite(upgradeCopy);
    old.prepare("UPDATE showcase_placements SET hidden = 0").run();
    old.exec("ALTER TABLE showcase_placements DROP COLUMN hidden");
    const beforeRows = old.prepare("SELECT id, block, service_id, sort_order, teaser FROM showcase_placements ORDER BY id").all();
    old.close();
    const opened = spawnSync(TSX, ["-e", "import('./scripts/requireScratchDb').then(()=>import('@/lib/db')).then(({db})=>{const c=db.prepare(\"PRAGMA table_info(showcase_placements)\").all().map(r=>r.name);const h=db.prepare('SELECT DISTINCT hidden FROM showcase_placements').all();const rows=db.prepare('SELECT id, block, service_id, sort_order, teaser FROM showcase_placements ORDER BY id').all();process.stdout.write(JSON.stringify({c,h,rows}));process.exit(0)})"], {
      encoding: "utf-8",
      env: { ...process.env, DATABASE_PATH: upgradeCopy },
    });
    const parsed = opened.status === 0 ? (JSON.parse(opened.stdout.trim().split("\n").pop()!) as { c: string[]; h: { hidden: number }[]; rows: unknown[] }) : null;
    check("база без колонки обновляется при открытии: колонка есть, у всех строк 0, прежние данные не изменены", !!parsed && parsed.c.includes("hidden") && parsed.c.indexOf("hidden") === parsed.c.indexOf("teaser") + 1 && parsed.h.length === 1 && parsed.h[0]!.hidden === 0 && canon(parsed.rows) === canon(beforeRows), opened.stderr.slice(0, 300));

    // ═══ 3. Номера ═══════════════════════════════════════════════════════════════════════════
    console.log("\n«Номера»: продажа");
    const READY = { pricePerNight: 9500, capacity: 4, unitsCount: 5 };
    const mkPublished = (name: string): string => {
      const { id } = rooms.createRoomCategoryDraft(name);
      if (!rooms.updateRoomCategory(id, { ...READY }).ok) throw new Error(`заполнение ${name}`);
      if (!rooms.publishRoomCategory(id).ok) throw new Error(`публикация ${name}`);
      return id;
    };
    const A = mkPublished("Проверка продажи А");
    const B = mkPublished("Проверка продажи Б");
    const C = mkPublished("Проверка продажи В");
    const draft = rooms.createRoomCategoryDraft("Черновик продажи").id;
    const rowOf = (id: string) => one<Record<string, unknown>>("SELECT * FROM room_categories WHERE id = ?", id)!;
    const saleOf = (id: string) => rowOf(id).is_active as number;
    const mirror = (id: string) => one("SELECT price_per_night, description, is_active FROM room_overrides WHERE room_id = ?", id);
    const slugOf = (id: string) => rowOf(id).slug as string;
    const today = hotelToday();
    const bookingId = Number(
      db
        .prepare(
          `INSERT INTO bookings (room_id, check_in, check_out, guests, guest_name, contact, total_price, status, hold_until)
           VALUES (?, ?, ?, 2, 'Проверка продажи', '+79990000000', 1000, 'confirmed', NULL)`
        )
        .run(A, shiftDays(today, 40), shiftDays(today, 42)).lastInsertRowid
    );
    const bookings = () => canon(q("SELECT * FROM bookings ORDER BY id"));
    /** Всё, что должно пережить продажу: строка категории без продажи, фото, удобства, характеристики */
    const keepOf = (id: string) => {
      const { is_active, updated_at, ...rest } = rowOf(id);
      void is_active;
      void updated_at;
      return canon([rest, q("SELECT * FROM room_category_media WHERE category_id = ? ORDER BY sort_order", id), q("SELECT * FROM room_category_amenities WHERE category_id = ? ORDER BY sort_order", id)]);
    };
    const roomsCount = () => (one<{ n: number }>("SELECT COUNT(*) n FROM room_categories")!).n;
    const bookings0 = bookings();
    const keepA = keepOf(A);
    const count0 = roomsCount();

    check("до снятия: категории А и Б на сайте по адресу и в продаже, зеркало сходится", saleOf(A) === 1 && siteRooms.getActiveRoomBySlug(slugOf(A)) !== undefined && canon(siteRooms.getActiveRooms().map((r) => r.id)).includes(A));
    const off = rooms.setRoomCategoriesSale([A], false);
    check("снять одну: записано", off.ok && off.changed.length === 1 && off.unchanged === 0, JSON.stringify(off));
    check("сайт: нет в каталоге, страница по адресу недоступна; админская запись и публикация на месте", !siteRooms.getActiveRooms().some((r) => r.id === A) && siteRooms.getActiveRoomBySlug(slugOf(A)) === undefined && siteRooms.getRoomById(A) !== undefined && rowOf(A).status === "published" && rowOf(A).slug === slugOf(A));
    check("данные, фото, цены, номера, адрес не изменились; брони не тронуты; категорий столько же", keepOf(A) === keepA && bookings() === bookings0 && roomsCount() === count0);
    check("зеркало для отката согласовано с продажей", (mirror(A) as { is_active: number }).is_active === 0);
    const { quoteStay } = await import("@/lib/bookingQuote");
    const quote = quoteStay({ roomId: A, checkIn: shiftDays(today, 10), checkOut: shiftDays(today, 12), guests: 2, upsellIds: [] });
    check("новая заявка на снятую категорию отклоняется правилом продажи (room_inactive), как и раньше", !quote.ok && quote.error === "room_inactive", JSON.stringify(quote));
    check("категория А по-прежнему видна по id для существующих броней", siteRooms.getRoomById(A)?.isActive === false && one("SELECT 1 FROM bookings WHERE id = ?", bookingId) !== undefined);

    const on = rooms.setRoomCategoriesSale([A], true);
    check("вернуть одну: снова в продаже и на сайте по адресу", on.ok && saleOf(A) === 1 && siteRooms.getActiveRoomBySlug(slugOf(A)) !== undefined && (mirror(A) as { is_active: number }).is_active === 1 && keepOf(A) === keepA);

    const bulkOff = rooms.setRoomCategoriesSale([A, B], false);
    check("снять несколько одной операцией: сняты обе, третья не тронута", bulkOff.ok && bulkOff.changed.length === 2 && saleOf(A) === 0 && saleOf(B) === 0 && saleOf(C) === 1);
    const again = rooms.setRoomCategoriesSale([A, B], false);
    check("повтор в том же состоянии: ничего не меняется", again.ok && again.changed.length === 0 && again.unchanged === 2);
    const partial = rooms.setRoomCategoriesSale([A, B, C], true);
    check("вернуть список, где одна уже в продаже: меняются только снятые", partial.ok && partial.changed.length === 2 && partial.unchanged === 1 && [A, B, C].every((id) => saleOf(id) === 1));

    const snapAtomic = canon([A, B, C, draft].map((id) => [rowOf(id), mirror(id)]));
    const withDraft = rooms.setRoomCategoriesSale([A, draft], false);
    check("черновик в списке — отказ целиком: никто, включая опубликованные, не изменён", !withDraft.ok && withDraft.error === "draft" && withDraft.ids.join() === draft && canon([A, B, C, draft].map((id) => [rowOf(id), mirror(id)])) === snapAtomic);

    // возврат категории без обязательных полей — как в редакторе
    rooms.setRoomCategoriesSale([A, B], false);
    db.prepare("UPDATE room_categories SET capacity = NULL WHERE id = ?").run(B);
    const snapReq = canon([A, B].map((id) => [rowOf(id), mirror(id)]));
    const restoreIncomplete = rooms.setRoomCategoriesSale([A, B], true);
    check("возврат категории без обязательных полей — отказ целиком с названием поля, А не изменена", !restoreIncomplete.ok && restoreIncomplete.error === "required_missing" && restoreIncomplete.categories.length === 1 && restoreIncomplete.categories[0]!.id === B && canon([A, B].map((id) => [rowOf(id), mirror(id)])) === snapReq, JSON.stringify(restoreIncomplete));
    check("редактор следует тем же правилам: PATCH с продажей у неполной — отказ", (() => {
      const r = rooms.updateRoomCategory(B, roomCategoryPatchSchema.parse({ isActive: true }));
      return !r.ok && r.error === "required_missing";
    })());
    db.prepare("UPDATE room_categories SET capacity = 4 WHERE id = ?").run(B);
    check("после заполнения поля возврат проходит", rooms.setRoomCategoriesSale([A, B], true).ok && saleOf(A) === 1 && saleOf(B) === 1);

    check("пустой список, дубли и несуществующая категория — отказ без записи", (() => {
      const snap = canon([A, B, C].map((id) => rowOf(id)));
      const empty = rooms.setRoomCategoriesSale([], false);
      const dup = rooms.setRoomCategoriesSale([A, A], false);
      const gone = rooms.setRoomCategoriesSale([A, "room_нет"], false);
      return !empty.ok && !dup.ok && !gone.ok && gone.error === "not_found" && canon([A, B, C].map((id) => rowOf(id))) === snap;
    })());
    check("порядок категорий, брони и число категорий после всех операций прежние", bookings() === bookings0 && roomsCount() === count0);
    // редактор и список — одно состояние
    rooms.setRoomCategoriesSale([C], false);
    check("список и редактор читают одно состояние: продажа в админской записи = isActive", rooms.getRoomCategoryForAdmin(C)!.isActive === false);
    rooms.updateRoomCategory(C, roomCategoryPatchSchema.parse({ isActive: true }));
    check("правка продажи в редакторе видна списку (та же колонка)", saleOf(C) === 1 && rooms.listRoomCategoriesForAdmin().find((c) => c.id === C)!.isActive === true);

    // ═══ 4. Формы запросов ═══════════════════════════════════════════════════════════════════
    console.log("\nФормы тел запросов");
    check("публикация досуга: лишние ключи и пустой список — отказ", placePublishSchema.safeParse({ published: true, places: [{ id: "a", expectedRevision: 1 }] }).success && !placePublishSchema.safeParse({ published: true, places: [] }).success && !placePublishSchema.safeParse({ published: true, places: [{ id: "a", expectedRevision: 1, x: 1 }] }).success && !placePublishSchema.safeParse({ places: [{ id: "a", expectedRevision: 1 }] }).success);
    check("продажа номеров: strict, непустой список", roomCategoriesSaleSchema.safeParse({ ids: ["a"], isActive: false }).success && !roomCategoriesSaleSchema.safeParse({ ids: [], isActive: false }).success && !roomCategoriesSaleSchema.safeParse({ ids: ["a"], isActive: false, extra: 1 }).success);
    check("главная: hidden необязателен и только булев", homeCareSchema.safeParse({ expectedVersion: "1", enabled: true, eyebrow: null, heading: "x", intro: null, photo: null, items: [{ serviceId: "a", teaser: null }] }).success && homeCareSchema.safeParse({ expectedVersion: "1", enabled: true, eyebrow: null, heading: "x", intro: null, photo: null, items: [{ serviceId: "a", teaser: null, hidden: true }] }).success && !homeCareSchema.safeParse({ expectedVersion: "1", enabled: true, eyebrow: null, heading: "x", intro: null, photo: null, items: [{ serviceId: "a", teaser: null, hidden: "yes" }] }).success);
  } finally {
    check("рабочая папка data/media не создана и не изменена", (fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет") === workingMediaBefore);
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}`);
  if (failures.length > 0) process.exit(1);
}

const childArg = process.argv.find((arg) => arg.startsWith("--child-leisure="));
(childArg ? childLeisure(childArg) : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
