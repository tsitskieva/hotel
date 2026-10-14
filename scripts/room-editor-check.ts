import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EditableCategory, RoomDraft } from "@/lib/roomEditorDraft";
import type { CategoryListItem } from "@/lib/roomsListView";
import type { ServiceMediaImage } from "@/lib/serviceMedia";

/**
 * Редактор категории номера: чистые модули (lib/roomEditorDraft.ts, lib/roomsListView.ts) против записи
 * (lib/db/rooms.ts, `updateRoomCategory`), в том числе продажа (`isActive`) в общем PATCH.
 *
 *   npm run check:room-editor
 *
 * Проверяет:
 * 1. без правок патч пуст — для каждой категории базы и для черновика по одному названию;
 * 2. правки четырёх вкладок — один патч нужной формы; он проходит `roomCategoryPatchSchema` и записывается целиком,
 *    вместе с продажей; после записи черновик «чист»; зеркало для отката и его снимок согласованы;
 * 3. скрытые данные: «Отличия от других номеров» (`keyFeatures`) не в черновике, не в патче и не меняются записью;
 * 4. продажа: общие правила с `/sale` (`setRoomCategorySale`) — одинаковый результат и зеркало; черновик в продажу не
 *    пускает ни `isActive`, ни `/sale`; первую публикацию и закреплённый адрес `isActive` не обходит;
 * 5. атомарный отказ: единственная проблема в общем патче (адрес, обязательное поле, «Главное в номере», число
 *    номеров, вместимость, устаревшие фото) — не записано ничего, ни продажа, ни зеркало, ни остальные поля;
 * 6. уменьшение числа номеров и вместимости при записях и удержаниях — отдельно и в комбинированном PATCH: живая
 *    заявка держит номер, истёкшая и отменённая нет, закрытые не мешают, при разрешённом уменьшении пишется всё;
 * 7. конфликт фото: устаревший `expected` — `media_conflict` без записи остального; «Показать актуальные» берёт
 *    только фото и их `expected`; «Отменить» после этого требует обновления с сервера;
 * 8. блокеры и вкладки: что запись заведомо отклонит, на какой вкладке; подтверждение уменьшения числа номеров;
 * 9. группа: похожее название предлагает существующее и ничего не объединяет;
 * 10. каталог: фильтры, счётчики, адрес; «На главной» — по читателю главной (`recommendedOrder(getActiveRooms())`,
 *     `HOME_ROOMS_LIMIT`), только категории в продаже;
 * 11. текст кода: модули без базы; в разметке нет нативного `required`, форма `noValidate`, вкладки в разметке.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до импорта
 * модулей базы (scripts/requireScratchDb.ts). Серверов нет, писем нет. Падение — код 1.
 */

const failures: string[] = [];
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const canon = (value: unknown): string =>
  JSON.stringify(value, (_key, val) => (val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val));

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-room-editor-"));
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
    env: { ...process.env, ADMIN_EMAIL: "room-editor@example.com", ADMIN_PASSWORD: randomBytes(12).toString("hex") },
  });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  const { db } = await import("@/lib/db");
  const rooms = await import("@/lib/db/rooms");
  const siteRooms = await import("@/lib/rooms");
  const { listAmenityCatalog } = await import("@/lib/db/amenities");
  const { readHandoff } = await import("@/lib/db/roomCategoriesHandoff");
  const { hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
  const { roomCategoryPatchSchema } = await import("@/lib/validation");
  const draftLib = await import("@/lib/roomEditorDraft");
  const listLib = await import("@/lib/roomsListView");
  const { HOME_ROOMS_LIMIT, recommendedOrder } = await import("@/lib/roomOrder");
  const { toPhotoForms } = await import("@/lib/serviceMedia");

  // ── Помощники ──────────────────────────────────────────────────────────────────────────
  const get = (id: string): EditableCategory => rooms.getRoomCategoryForAdmin(id)! as unknown as EditableCategory;
  const evalOf = (id: string, change?: (draft: RoomDraft) => RoomDraft, base?: ServiceMediaImage[]) => {
    const category = get(id);
    const draft = change ? change(draftLib.toDraft(category)) : draftLib.toDraft(category);
    return { category, draft, evaluation: draftLib.evaluateDraft(category, draft, base ?? category.images) };
  };
  const READY = { pricePerNight: 9500, capacity: 4, unitsCount: 5 };
  const saleOf = (id: string) => (db.prepare("SELECT is_active FROM room_categories WHERE id = ?").get(id) as { is_active: number }).is_active;
  const rowOf = (id: string) => db.prepare("SELECT * FROM room_categories WHERE id = ?").get(id);
  const mirrorOf = (id: string) => db.prepare("SELECT price_per_night, description, is_active FROM room_overrides WHERE room_id = ?").get(id);
  const snapshotOf = (id: string) => (readHandoff<Record<string, unknown>>(db, "room_overrides") ?? {})[id];
  /** Всё, что может изменить отказавшая правка: строка категории, зеркало, снимок, выбор и фото */
  const state = (id: string) =>
    canon({
      row: rowOf(id),
      mirror: mirrorOf(id),
      snapshot: snapshotOf(id),
      amenities: db.prepare("SELECT amenity_id FROM room_category_amenities WHERE category_id = ? ORDER BY sort_order").all(id),
      specs: db.prepare("SELECT spec_key, value FROM room_category_specs WHERE category_id = ? ORDER BY sort_order").all(id),
      media: db.prepare("SELECT media_id, alt FROM room_category_media WHERE category_id = ? ORDER BY sort_order").all(id),
    });
  const mkPublished = (name: string, fields: Partial<typeof READY> = {}): string => {
    const { id } = rooms.createRoomCategoryDraft(name);
    if (!rooms.updateRoomCategory(id, { ...READY, ...fields }).ok) throw new Error(`заполнение ${name}`);
    if (!rooms.publishRoomCategory(id).ok) throw new Error(`публикация ${name}`);
    return id;
  };
  const today = hotelToday();
  const addBooking = (room: string, from: number, to: number, status: string, options: { guests?: number; hold?: "live" | "expired" } = {}): number =>
    Number(
      db
        .prepare(
          `INSERT INTO bookings (room_id, check_in, check_out, guests, guest_name, contact, total_price, status, hold_until)
           VALUES (@room, @checkIn, @checkOut, @guests, 'Проверка редактора', '+79990000000', 1000, @status, @hold)`
        )
        .run({
          room,
          checkIn: shiftDays(today, from),
          checkOut: shiftDays(today, to),
          guests: options.guests ?? 2,
          status,
          hold: options.hold === undefined ? null : toSqliteTimestamp(new Date(Date.now() + (options.hold === "live" ? 1 : -1) * 3600000)),
        }).lastInsertRowid
    );
  const patchOf = (patch: object) => {
    const parsed = roomCategoryPatchSchema.safeParse(patch);
    if (!parsed.success) throw new Error(`патч не прошёл схему: ${JSON.stringify(parsed.error.flatten())}`);
    return parsed.data;
  };
  const media = (path_: string): number => {
    const found = db.prepare("SELECT id FROM media WHERE source = 'static_demo' AND path = ?").get(path_) as { id: number } | undefined;
    return found ? found.id : Number(db.prepare("INSERT INTO media (source, path) VALUES ('static_demo', ?)").run(path_).lastInsertRowid);
  };

  try {
    const configIds = rooms.listRoomCategoriesForAdmin().map((c) => c.id);
    const amenityCatalog = listAmenityCatalog();

    console.log("\n1. Без правок патч пуст:");
    for (const id of configIds) {
      const { evaluation } = evalOf(id);
      check(`категория ${id}: патч пуст, блокеров нет`, !evaluation.changed && Object.keys(evaluation.patch).length === 0 && evaluation.blockers.length === 0, canon(evaluation.patch));
    }
    const byName = rooms.createRoomCategoryDraft("Черновик по названию");
    {
      const { category, evaluation } = evalOf(byName.id);
      check("черновик по одному названию: пустые цена, вместимость, число номеров (без фиктивных значений)", category.fields.pricePerNight === null && category.fields.capacity === null && category.fields.unitsCount === null);
      check("…и патч пуст, блокеров нет", !evaluation.changed && evaluation.blockers.length === 0);
      check("…не продаётся и не виден гостю", saleOf(byName.id) === 0 && !siteRooms.getRooms().some((r) => r.id === byName.id));
    }

    console.log("\n2. Правки четырёх вкладок — один патч, одна запись, вместе с продажей:");
    const A = configIds[0]!;
    const before = get(A);
    const photosBefore = before.images.length;
    const catalogIds = amenityCatalog.slice(0, 3).map((a) => a.id);
    const edited = evalOf(A, (d) => ({
      ...d,
      values: { ...d.values, name: `${before.fields.name} ✓`, catalogGroup: "Группа проверки", pricePerNight: "12345", contextLabel: "Капсула", description: "Краткое", highlight: "Строка в виджете", tagline: "Подзаголовок", storyHeading: "Рассказ", longDescription: "Текст рассказа", additionalNote: "Дополнение" },
      isActive: false,
      amenityIds: catalogIds,
      specs: [{ key: "capacity", value: "" }, { key: "view", value: "на город" }],
      feature: { enabled: true, eyebrow: "Надзаголовок", heading: "Заголовок блока", text: "Текст блока" },
      photos: [...d.photos].reverse(),
    }));
    const expectedKeys = ["additionalNote", "amenityIds", "cardSpecs", "catalogGroup", "contextLabel", "description", "feature", "highlight", "isActive", "longDescription", "name", "pricePerNight", "storyHeading", "tagline", ...(photosBefore >= 2 ? ["media"] : [])].sort();
    check("патч содержит ровно изменённые поля всех вкладок и продажу", canon(Object.keys(edited.evaluation.patch).sort()) === canon(expectedKeys), Object.keys(edited.evaluation.patch).sort().join(","));
    check("продажа в патче — false", edited.evaluation.patch.isActive === false);
    check("незатронутые поля (вместимость, число номеров, адрес) в патч не входят", !("capacity" in edited.evaluation.patch) && !("unitsCount" in edited.evaluation.patch) && !("slug" in edited.evaluation.patch));
    const result = rooms.updateRoomCategory(A, patchOf(edited.evaluation.patch));
    check("патч проходит схему и записывается целиком", result.ok === true, canon(result));
    const after = evalOf(A);
    check("после записи черновик чист: патч пуст", !after.evaluation.changed, canon(after.evaluation.patch));
    const fresh = get(A);
    check(
      "записано: поля, выбор удобств, характеристики, «Главное в номере», фото в новом порядке",
      fresh.fields.pricePerNight === 12345 &&
        fresh.fields.catalogGroup === "Группа проверки" &&
        canon(fresh.amenityIds) === canon(catalogIds) &&
        canon(fresh.cardSpecs.map((s) => s.key)) === canon(["capacity", "view"]) &&
        fresh.feature.enabled && fresh.feature.heading === "Заголовок блока" &&
        canon(fresh.images.map((i) => i.mediaId)) === canon([...before.images].reverse().map((i) => i.mediaId))
    );
    check("продажа выключена: нет среди активных, категория не потеряна", saleOf(A) === 0 && !siteRooms.getActiveRooms().some((r) => r.id === A) && siteRooms.getRooms().some((r) => r.id === A));
    check("зеркало для отката: цена и продажа конкретными значениями", mirrorOf(A) !== undefined && (mirrorOf(A) as { price_per_night: number; is_active: number }).price_per_night === 12345 && (mirrorOf(A) as { is_active: number }).is_active === 0);
    check("снимок зеркала совпадает с таблицей", canon(snapshotOf(A)) === canon({ pricePerNight: 12345, description: "Краткое", isActive: false }), canon(snapshotOf(A)));
    check("вернуть продажу — тем же общим патчем", rooms.updateRoomCategory(A, patchOf(evalOf(A, (d) => ({ ...d, isActive: true })).evaluation.patch)).ok && saleOf(A) === 1 && (mirrorOf(A) as { is_active: number }).is_active === 1);

    console.log("\n3. Скрытые данные — «Отличия от других номеров»:");
    const rawKey = '["Тихий", " ", "Вид  на город"]';
    db.prepare("UPDATE room_categories SET key_features = ? WHERE id = ?").run(rawKey, A);
    const hidden = evalOf(A);
    check("в черновике поля нет", !("keyFeatures" in hidden.draft.values));
    check("нетронутое — не в патче, хотя значение нестандартное (пробелы, пустой пункт)", !("keyFeatures" in hidden.evaluation.patch) && !hidden.evaluation.changed);
    check("правка другого поля сохранённые данные не меняет", rooms.updateRoomCategory(A, patchOf(evalOf(A, (d) => ({ ...d, values: { ...d.values, tagline: "Другой" } })).evaluation.patch)).ok && (db.prepare("SELECT key_features FROM room_categories WHERE id = ?").get(A) as { key_features: string }).key_features === rawKey);
    const editorSources = fs.readdirSync("components/admin/rooms/editor").map((f) => fs.readFileSync(path.join("components/admin/rooms/editor", f), "utf8")).join("\n") + fs.readFileSync("components/admin/rooms/RoomCategoryEditor.tsx", "utf8");
    check("разметка редактора поле не показывает и не читает (ни подписи, ни значения черновика)", !/Отличие \$\{|ROOM_FIELD_LABELS\.keyFeatures|ROOM_LIMITS\.keyFeatures/.test(editorSources) && !/\.keyFeatures|values\.keyFeatures|keyFeatures:/.test(editorSources));

    console.log("\n4. Продажа: общие правила с /sale, черновик и публикация:");
    const X = mkPublished("Проверка продажи");
    const viaPatch = rooms.updateRoomCategory(X, { isActive: false });
    const afterPatch = { sale: saleOf(X), mirror: canon(mirrorOf(X)), snap: canon(snapshotOf(X)) };
    rooms.updateRoomCategory(X, { isActive: true });
    const viaSale = rooms.setRoomCategorySale(X, false);
    const afterSale = { sale: saleOf(X), mirror: canon(mirrorOf(X)), snap: canon(snapshotOf(X)) };
    check("PATCH и /sale дают одно и то же: продажа, зеркало, снимок", viaPatch.ok && viaSale === "ok" && canon(afterPatch) === canon(afterSale), `${canon(afterPatch)} | ${canon(afterSale)}`);
    check("/sale: возвращает «ok»/«draft»/«not_found» как раньше", rooms.setRoomCategorySale(X, true) === "ok" && rooms.setRoomCategorySale(byName.id, true) === "draft" && rooms.setRoomCategorySale("room_nothere", true) === "not_found");
    const draftBefore = state(byName.id);
    const draftTry = rooms.updateRoomCategory(byName.id, { isActive: true, name: "Переименован вместе с продажей" });
    check("черновик в продажу PATCH не пускает, остальное в том же патче не записано", draftTry.ok === false && (draftTry as { error?: string }).error === "draft" && state(byName.id) === draftBefore);
    check("…и isActive:false у черновика — тоже отказ (статус и адрес не трогаются)", (rooms.updateRoomCategory(byName.id, { isActive: false }) as { error?: string }).error === "draft" && state(byName.id) === draftBefore);
    check("…ни /sale, ни сайт его не видят", rooms.setRoomCategorySale(byName.id, true) === "draft" && saleOf(byName.id) === 0);
    const slugBefore = (rowOf(X) as { slug: string }).slug;
    const lockBefore = state(X);
    const lockTry = rooms.updateRoomCategory(X, { isActive: false, slug: "inoy-adres" });
    check("закреплённый адрес isActive не обходит: slug_locked, продажа и остальное не записаны", (lockTry as { error?: string }).error === "slug_locked" && state(X) === lockBefore && (rowOf(X) as { slug: string }).slug === slugBefore);
    const pubDraft = rooms.createRoomCategoryDraft("Публикация отдельно");
    rooms.updateRoomCategory(pubDraft.id, READY);
    check("готовый черновик с isActive в патче не публикуется", (rooms.updateRoomCategory(pubDraft.id, { isActive: true }) as { error?: string }).error === "draft" && (rowOf(pubDraft.id) as { status: string }).status === "draft");
    check("публикация — отдельное действие: сразу в продаже, адрес закреплён, зеркало", rooms.publishRoomCategory(pubDraft.id).ok && saleOf(pubDraft.id) === 1 && mirrorOf(pubDraft.id) !== undefined);
    {
      const category = get(byName.id);
      const draft = { ...draftLib.toDraft(category), isActive: true };
      check("редактор: у черновика продажа не попадает в патч, даже если в черновике она стоит", !("isActive" in draftLib.evaluateDraft(category, draft, category.images).patch));
    }

    console.log("\n5. Атомарный отказ: единственная проблема — не записано ничего:");
    const Y = mkPublished("Проверка отказов", { unitsCount: 3 });
    const mediaA = media("/images/rooms/check-a.png");
    const mediaB = media("/images/rooms/check-b.png");
    check("подготовка: два фото", rooms.updateRoomCategory(Y, { media: { items: [{ mediaId: mediaA, alt: null }, { mediaId: mediaB, alt: null }], expected: [] } }).ok);
    const combined = { isActive: false, name: "Общая правка", pricePerNight: 7777, tagline: "Текст" };
    const refusals: [string, object, string][] = [
      ["адрес закреплён", { ...combined, slug: "inoy" }, "slug_locked"],
      ["обязательное поле опубликованной очищено", { ...combined, capacity: null }, "required_missing"],
      ["«Главное в номере» показывается без текста", { ...combined, feature: { enabled: true, heading: null, text: null } }, "feature_incomplete"],
      ["удобство из каталога удалено", { ...combined, amenityIds: [999999] }, "amenity_missing"],
      ["характеристики: ручная без значения", { ...combined, cardSpecs: [{ key: "view", value: "" }] }, "card_specs_invalid"],
    ];
    for (const [name, patch, code] of refusals) {
      const snapshot = state(Y);
      const reply = rooms.updateRoomCategory(Y, patchOf(patch));
      check(`${name}: ${code}, продажа и остальные поля не записаны`, (reply as { error?: string }).error === code && state(Y) === snapshot, canon(reply));
    }

    console.log("\n6. Уменьшение числа номеров и вместимости при записях и удержаниях:");
    const Z = mkPublished("Проверка наличия", { unitsCount: 3, capacity: 4 });
    addBooking(Z, 10, 12, "confirmed");
    addBooking(Z, 10, 12, "confirmed");
    const live = addBooking(Z, 10, 12, "pending", { hold: "live" });
    const expired = addBooking(Z, 10, 12, "pending", { hold: "expired" });
    addBooking(Z, 10, 12, "cancelled", { guests: 6 });
    addBooking(Z, -10, -5, "confirmed", { guests: 6 });
    const zBefore = state(Z);
    const refusedUnits = rooms.updateRoomCategory(Z, patchOf({ unitsCount: 2 }));
    check("живая заявка держит номер: три записи, 2 номера — отказ со списком", (refusedUnits as { error?: string }).error === "units_conflict" && (refusedUnits as { needed?: number }).needed === 3 && ((refusedUnits as { records?: { id: number }[] }).records ?? []).some((r) => r.id === live), canon(refusedUnits));
    check("…истёкшая и отменённая заявка в списке не названы", !((refusedUnits as { records?: { id: number }[] }).records ?? []).some((r) => r.id === expired));
    const comboRefused = rooms.updateRoomCategory(Z, patchOf({ unitsCount: 2, isActive: false, name: "Не должно записаться", pricePerNight: 1 }));
    check("комбинированный PATCH (число номеров + продажа + поля): отказ, не записано ничего", (comboRefused as { error?: string }).error === "units_conflict" && state(Z) === zBefore);
    db.prepare("UPDATE bookings SET hold_until = ? WHERE id = ?").run(toSqliteTimestamp(new Date(Date.now() - 3600000)), live);
    const comboOk = rooms.updateRoomCategory(Z, patchOf({ unitsCount: 2, isActive: false, name: "Записано вместе", pricePerNight: 8000 }));
    const zRow = rowOf(Z) as { units_count: number; is_active: number; name: string; price_per_night: number };
    check("заявка истекла — тот же комбинированный PATCH проходит и пишет всё", comboOk.ok && zRow.units_count === 2 && zRow.is_active === 0 && zRow.name === "Записано вместе" && zRow.price_per_night === 8000, canon(comboOk));
    check("…зеркало и снимок согласованы с новыми ценой и продажей", (mirrorOf(Z) as { price_per_night: number; is_active: number }).price_per_night === 8000 && (mirrorOf(Z) as { is_active: number }).is_active === 0 && (snapshotOf(Z) as { pricePerNight: number }).pricePerNight === 8000);
    check("ниже пика по подтверждённым (две записи) — отказ даже при снятой с продажи", (rooms.updateRoomCategory(Z, patchOf({ unitsCount: 1 })) as { error?: string }).error === "units_conflict");
    const inProgress = addBooking(Z, 40, 41, "pending", { guests: 4, hold: "live" });
    const capBefore = state(Z);
    const capRefused = rooms.updateRoomCategory(Z, patchOf({ capacity: 3 }));
    check("вместимость меньше гостей в записи «в работе» — отказ со списком (отменённая и прошедшая с 6 гостями не мешают)", (capRefused as { error?: string }).error === "capacity_conflict" && ((capRefused as { records?: { id: number }[] }).records ?? []).map((r) => r.id).join() === String(inProgress), canon(capRefused));
    const capCombo = rooms.updateRoomCategory(Z, patchOf({ capacity: 3, isActive: true, tagline: "Не записано" }));
    check("комбинированный PATCH с вместимостью и продажей: отказ, не записано ничего", (capCombo as { error?: string }).error === "capacity_conflict" && state(Z) === capBefore);
    check("вместимость не меньше гостей в записях — можно, вместе с продажей", rooms.updateRoomCategory(Z, patchOf({ capacity: 4, isActive: true })).ok && saleOf(Z) === 1);
    db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(inProgress);
    check("запись закрыта — вместимость уменьшается", rooms.updateRoomCategory(Z, patchOf({ capacity: 2 })).ok);

    console.log("\n7. Конфликт фото:");
    const W = mkPublished("Проверка фото");
    const items = [{ mediaId: mediaA, alt: null }, { mediaId: mediaB, alt: null }];
    check("подготовка: фото привязаны", rooms.updateRoomCategory(W, { media: { items, expected: [] } }).ok);
    const wBefore = state(W);
    const stale = rooms.updateRoomCategory(W, patchOf({ media: { items: [items[1]!, items[0]!], expected: [] }, isActive: false, name: "Не должно записаться" }));
    check("устаревший expected: media_conflict с актуальным списком, остальное в патче не записано", (stale as { error?: string }).error === "media_conflict" && ((stale as { current?: unknown[] }).current ?? []).length === 2 && state(W) === wBefore, canon(stale));
    const current = (stale as { current: ServiceMediaImage[] }).current;
    {
      // Редактор: у владельца были свои правки текста и фото; «Показать актуальные фото» обновляет только фото и expected
      const category = get(W);
      const staleBase: ServiceMediaImage[] = [];
      const ownDraft = { ...draftLib.toDraft(category), values: { ...draftLib.toDraft(category).values, name: "Мой текст" }, isActive: false, photos: toPhotoForms([{ mediaId: mediaB, path: "/images/rooms/check-b.png", alt: null }]) };
      const withStale = draftLib.evaluateDraft(category, ownDraft, staleBase);
      check("до «Показать актуальные»: патч несёт фото, текст и продажу", "media" in withStale.patch && withStale.patch.name === "Мой текст" && withStale.patch.isActive === false);
      const taken = { ...ownDraft, photos: toPhotoForms(current) };
      const afterTake = draftLib.evaluateDraft(category, taken, current);
      check("после: фото совпали с серверными (фото не в патче), текст и продажа остались в черновике", !("media" in afterTake.patch) && afterTake.patch.name === "Мой текст" && afterTake.patch.isActive === false);
      check("«Отменить» после этого берёт состояние сервера (страница устарела)", draftLib.cancelNeedsRefresh({ images: [] }, current) === true && draftLib.cancelNeedsRefresh({ images: current }, current) === false);
    }
    const retry = rooms.updateRoomCategory(W, patchOf({ media: { items: [items[1]!, items[0]!], expected: current.map((c) => ({ mediaId: c.mediaId, alt: c.alt })) }, isActive: false, name: "Записано после обновления" }));
    check("повтор с актуальным expected: фото, текст и продажа записаны одной транзакцией", retry.ok && saleOf(W) === 0 && (rowOf(W) as { name: string }).name === "Записано после обновления" && get(W).images[0]!.mediaId === mediaB);

    console.log("\n8. Блокеры и вкладки:");
    {
      const bad = evalOf(A, (d) => ({
        ...d,
        values: { ...d.values, name: "", pricePerNight: "abc", capacity: "0", unitsCount: "2,5", tagline: "ok" },
        specs: [{ key: "view", value: "  " }],
        feature: { ...d.feature, enabled: true, heading: "", text: "" },
      }));
      const tabs = Object.fromEntries(bad.evaluation.blockers.map((b) => [b.id, b.tab]));
      check("название пустое у опубликованной — вкладка «Основное»", tabs["field-name"] === "basic");
      check("цена, вместимость, число номеров — «Основное»", tabs["field-pricePerNight"] === "basic" && tabs["field-capacity"] === "basic" && tabs["field-unitsCount"] === "basic");
      check("характеристика без значения — «Карточка и фото»", tabs["spec-view"] === "card");
      check("«Главное в номере» без текста — «Страница номера»", tabs["feature-heading"] === "page" && tabs["feature-text"] === "page");
      const counts = draftLib.blockersByTab(bad.evaluation.blockers);
      check("число блокеров по вкладкам", counts.basic === 4 && counts.card === 1 && counts.page === 2 && counts.amenities === 0, canon(counts));
      check("блокеры называют поле и ведут к нему", bad.evaluation.blockers.every((b) => b.text.length > 0 && b.target.length > 0));
    }
    {
      const down = evalOf(Z, (d) => ({ ...d, values: { ...d.values, unitsCount: "1" } }));
      const up = evalOf(Z, (d) => ({ ...d, values: { ...d.values, unitsCount: "9" } }));
      check("уменьшение числа номеров требует подтверждения, увеличение — нет", down.evaluation.unitsDecrease === true && up.evaluation.unitsDecrease === false);
    }

    console.log("\n9. Группа:");
    check("то же название иначе записанное — предлагается существующее", draftLib.similarGroup("люксы ", ["Номера", "Люксы"]) === "Люксы" && draftLib.similarGroup("Номера  и  люксы", ["Номера и люксы"]) === "Номера и люксы");
    check("точное совпадение и новое название — без предложения", draftLib.similarGroup("Люксы", ["Люксы"]) === null && draftLib.similarGroup("Коттеджи", ["Номера", "Люксы"]) === null && draftLib.similarGroup("  ", ["Номера"]) === null);
    {
      const before2 = rooms.listRoomCategoriesForAdmin().map((c) => c.fields.catalogGroup);
      draftLib.similarGroup("люксы", ["Люксы"]);
      check("поиск похожей ничего не пишет и не объединяет", canon(before2) === canon(rooms.listRoomCategoriesForAdmin().map((c) => c.fields.catalogGroup)));
    }

    console.log("\n10. Каталог:");
    const toItem = (c: ReturnType<typeof rooms.listRoomCategoriesForAdmin>[number]): CategoryListItem => ({
      id: c.id,
      name: c.fields.name,
      status: c.status,
      isActive: c.isActive,
      pricePerNight: c.fields.pricePerNight,
      capacity: c.fields.capacity,
      unitsCount: c.fields.unitsCount,
      cover: c.images[0]?.path ?? null,
    });
    const items2 = rooms.listRoomCategoriesForAdmin().map(toItem);
    const filters = (q: string, status: ListStatus) => ({ q, status });
    type ListStatus = Parameters<typeof listLib.statusCounts>[1]["status"];
    const total = items2.length;
    check("«Все» = все категории; состояния в сумме дают все", (() => { const c = listLib.statusCounts(items2, filters("", "all")); return c.all === total && c.on_sale + c.off_sale + c.draft === total; })());
    check("поиск без учёта регистра и по «Без названия»", items2.filter((i) => listLib.matchesFilters(i, filters("ПРОВЕРКА ПРОДАЖИ", "all"))).length === 1);
    check("состояние и поиск сочетаются; счётчики считаются по поиску, не по выбранному состоянию", (() => { const c = listLib.statusCounts(items2, filters("проверка", "draft")); return c.all >= c.draft && items2.filter((i) => listLib.matchesFilters(i, filters("проверка", "draft"))).length === c.draft; })());
    check("адрес фильтров: только отличающиеся от умолчания, разбор возвращает то же", listLib.filtersQuery({ q: "", status: "all" }) === "" && (() => { const q = listLib.filtersQuery({ q: "люкс", status: "on_sale" }); const parsed = listLib.parseFilters(Object.fromEntries(new URLSearchParams(q))); return q === "?q=%D0%BB%D1%8E%D0%BA%D1%81&status=on_sale" && parsed.q === "люкс" && parsed.status === "on_sale"; })());
    check("незнакомое состояние в адресе — «Все»", listLib.parseFilters({ status: "xxx" }).status === "all");

    // «На главной» — читатель главной: recommendedOrder(getActiveRooms()).slice(0, HOME_ROOMS_LIMIT)
    for (let n = 0; n < 4; n++) mkPublished(`Для главной ${n}`);
    const published = rooms.listRoomCategoriesForAdmin().filter((c) => c.status === "published").map((c) => c.id);
    const reversed = [...published].reverse();
    check("порядок рекомендаций записан", rooms.reorderRoomCategories("recommended", reversed) === "ok");
    const homeIds = listLib.homeRoomIds(siteRooms.getActiveRooms());
    const reader = recommendedOrder(siteRooms.getActiveRooms()).slice(0, HOME_ROOMS_LIMIT).map((r) => r.id);
    check(`на главной ровно ${HOME_ROOMS_LIMIT} — по читателю главной`, homeIds.length === HOME_ROOMS_LIMIT && canon(homeIds) === canon(reader));
    const offSaleFirst = reversed[0]!;
    rooms.updateRoomCategory(offSaleFirst, { isActive: false });
    const homeAfter = listLib.homeRoomIds(siteRooms.getActiveRooms());
    check("снятая с продажи с первым приоритетом не на главной, место занимает следующая", !homeAfter.includes(offSaleFirst) && homeAfter.length === HOME_ROOMS_LIMIT && homeAfter[0] === reversed.find((id) => id !== offSaleFirst && saleOf(id) === 1));
    check("черновик на главной не бывает", !homeAfter.includes(byName.id));
    check("после смены порядка пометки пересчитываются", (() => { const next = [...reversed].reverse(); rooms.reorderRoomCategories("recommended", next); return canon(listLib.homeRoomIds(siteRooms.getActiveRooms())) !== canon(homeAfter); })());
    check("устаревший состав порядка — stale, ничего не меняется", (() => { const order = rooms.listRoomCategoriesForAdmin().filter((c) => c.status === "published").map((c) => c.id); return rooms.reorderRoomCategories("recommended", order.slice(1)) === "stale"; })());
    const landing = fs.readFileSync("components/landing/Rooms.tsx", "utf8");
    const adminPage = fs.readFileSync("app/admin/(protected)/rooms/page.tsx", "utf8");
    check("главная и админка берут число из HOME_ROOMS_LIMIT, а не из литерала", /slice\(0, HOME_ROOMS_LIMIT\)/.test(landing) && /homeRoomIds\(getActiveRooms\(\)\)/.test(adminPage));

    console.log("\n11. Текст кода:");
    for (const file of ["lib/roomEditorDraft.ts", "lib/roomsListView.ts"]) {
      check(`${file}: не импортирует базу`, !/from "@\/lib\/db(\/|")/.test(fs.readFileSync(file, "utf8")));
    }
    const allEditor = editorSources + fs.readFileSync("components/admin/rooms/CategoryAmenitiesPicker.tsx", "utf8") + fs.readFileSync("components/admin/rooms/CardSpecsEditor.tsx", "utf8");
    check("в разметке редактора у полей нет нативного required (скрытые вкладки не блокируют отправку)", !/<(input|textarea|select)\b[^>]*\srequired\b/.test(allEditor) && !/\brequired:\s*true/.test(allEditor));
    check("форма редактора — noValidate, панели вкладок остаются в разметке с hidden", /noValidate/.test(fs.readFileSync("components/admin/rooms/RoomCategoryEditor.tsx", "utf8")) && /hidden=\{!active\}/.test(fs.readFileSync("components/admin/services/editor/Tabs.tsx", "utf8")));
    const src = (file: string) => fs.readFileSync(file, "utf8");
    const editorShell = src("components/admin/rooms/RoomCategoryEditor.tsx");
    check("вкладки редактора прилипают к верху над полями (sticky, выше полей и ниже меню и окон), панель сохранения — к низу", /ref=\{tabsBar\} className="sticky top-0 z-20/.test(editorShell) && /sticky bottom-0 z-10/.test(editorShell));
    check("фокус и переход к ошибке учитывают обе панели", /tabsBar\.current/.test(editorShell) && /saveBar\.current/.test(editorShell) && /block: "center"/.test(editorShell));
    check("порядок удобств раскрыт по умолчанию, состояние хранит редактор (не сбрасывается сменой вкладки и обновлением)", /useState\(true\)/.test(editorShell) && /orderOpen=\{amenityOrderOpen\}/.test(editorShell) && !/setAmenityOrderOpen/.test(editorShell.slice(editorShell.indexOf("if (saved !== category)"), editorShell.indexOf("const evaluation"))));
    const picker = src("components/admin/rooms/CategoryAmenitiesPicker.tsx");
    check("порядок удобств: «Порядок на карточке · N», справа «Свернуть / Развернуть», отдельной ссылки «Настроить порядок» нет", /Порядок на карточке · \{selected\.length\}/.test(picker) && /"Свернуть" : "Развернуть"/.test(picker) && !/Настроить порядок/.test(picker));
    const catalog = src("components/admin/rooms/RoomCategoryList.tsx");
    check("общая таблица категорий: бейджа «На главной» нет, в колонке состояния — только состояние", !/На главной/.test(catalog.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")) && /<CategoryStateBadge state=\{categoryState\(item\)\} \/>/.test(catalog));
    check("характеристики карточки, факты услуг и возможности перетаскиваются за ручку (общий механизм, порядок — в черновике)", ["components/admin/rooms/CardSpecsEditor.tsx", "components/admin/services/ServiceFactsEditor.tsx", "components/admin/services/editor/FeatureRows.tsx"].every((f) => /useDragReorder\(/.test(src(f)) && /<DragHandle/.test(src(f)) && /reorderByIds\(/.test(src(f)) && !/sendJson|fetch\(/.test(src(f))));
    const mediaSrc = src("components/admin/media/MediaListField.tsx");
    check("фото: плитки с ручкой, номером и меню «⋯», перетаскивание в режиме сетки, запросов на порядок нет", /useDragReorder\(\{[\s\S]*?grid: true/.test(mediaSrc) && /<DragHandle/.test(mediaSrc) && /icon="⋯"/.test(mediaSrc) && /Переместить выше/.test(mediaSrc) && !/sendJson|fetch\(/.test(mediaSrc));
    check("фото: у места на одно фото нет ручки, номера и метки «Главное»; метка — только где первое фото обложка", /\{ordered && <DragHandle/.test(mediaSrc) && /\{ordered && <span className="w-5/.test(mediaSrc) && /cover && index === 0/.test(mediaSrc) && /cover = ordered/.test(mediaSrc) && /cover=\{false\}/.test(src("components/admin/services/editor/ExpandedPanel.tsx")));
    check("нижняя панель — только при изменениях", /\{showBar && \(/.test(fs.readFileSync("components/admin/rooms/RoomCategoryEditor.tsx", "utf8")));
  } finally {
    check("рабочая папка data/media не создана и не изменена", (fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет") === workingMediaBefore);
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}`);
  if (failures.length > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
