import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  acquireBackupLease,
  clearBackupLeases,
  deleteTrashedMedia,
  hasLiveBackupLease,
  listTrashedMedia,
  markUnusedUploads,
  mediaLinkState,
  registerUploadedMedia,
  releaseBackupLease,
  renewBackupLease,
  trashUnusedUploads,
} from "@/lib/db/mediaLifecycle";
import { expectedMediaLinkGuards, MEDIA_REFERENCES, MEDIA_TRASHED_ERROR, mediaReferenceKeys } from "@/lib/db/mediaReferences";
import { migratedAmenityServiceIds } from "@/lib/db/servicePublicHandoff";

/**
 * Жизненный цикл изображений в базе (C7, M1):
 *
 *   npm run check:media-lifecycle
 *
 * 1. реестр мест показа полон: каждая колонка с внешним ключом на media(id) в новой и обновлённой
 *    базе есть в реестре (lib/db/mediaReferences.ts), и у каждого места — оба защитных триггера;
 * 2. обновление сохраняет прежние строки media и фото услуг (состав, порядок, первое — обложка),
 *    новые колонки у них пусты; код до C7 по-прежнему пишет media и связи;
 * 3. очистка: используемая загрузка и демо не помечаются и не выводятся; пауза; привязка снимает
 *    пометку; строку из корзины не привязать ни в одно место показа (ничего не записано);
 *    оживление; отказ переноса файла ничего не пишет; физическое удаление — только из корзины,
 *    без ссылок и без живой аренды, отказ удаления файла оставляет строку в корзине;
 * 4. аренда копии: одна за раз, продлевает и снимает только holder, истёкшая не продлевается,
 *    снимок базы без аренды;
 * 5. два процесса над одной базой: привязка против вывода в корзину; оживление против
 *    физического удаления (файлы — во временной папке); аренда против удаления. Пустая гонка
 *    (одна сторона ни разу не сработала) — провал.
 *
 * РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ: копия снимается через `backup()` во временную папку ОС и
 * поднимается `scripts/ensure-admin.ts` в дочернем процессе, как при выкладке; новая база — там же.
 * Писем нет. Падение — код 1.
 *
 * Обязательна при правке lib/db/mediaReferences.ts, lib/db/mediaLifecycle.ts, таблиц мест показа
 * изображений и колонок жизненного цикла media.
 */

const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const SELF = path.join("scripts", "media-lifecycle-check.ts");

// ── Работник гонок (дочерний процесс) ─────────────────────────────────────────────────

function arg(name: string): string {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!found) throw new Error(`нет --${name}=`);
  return found.slice(name.length + 3);
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function worker(role: string): void {
  const db = new Database(arg("db"));
  db.pragma("journal_mode = WAL");
  const ids = JSON.parse(arg("ids")) as number[];
  const out: Record<string, number> = {};
  const add = (key: string) => (out[key] = (out[key] ?? 0) + 1);

  if (role === "attach") {
    // Привязка обычной вставкой, без своей проверки: держит только триггер
    const service = arg("service");
    for (const id of ids) {
      try {
        db.prepare("INSERT INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 0)").run(service, id);
        add("attached");
        sleep(3);
      } catch (e) {
        add((e as Error).message.includes(MEDIA_TRASHED_ERROR) ? "refused_trashed" : `error: ${(e as Error).message}`);
        sleep(3);
      }
    }
  } else if (role === "trash") {
    // Вступает, когда привязана примерно половина, и выводит всё непривязанное, пока есть что
    const service = arg("service");
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM service_media WHERE service_id = ?").get(service) as { n: number }).n;
    while (count() < ids.length / 2) sleep(2);
    for (let round = 0; round < 200; round++) {
      out.trashed = (out.trashed ?? 0) + trashUnusedUploads(db, { graceSeconds: 0 }).length;
      sleep(1);
    }
  } else if (role === "revive") {
    const dir = arg("dir");
    for (const id of [...ids].reverse()) {
      const result = registerUploadedMedia(db, `/race/${id}.jpg`, {
        placeFile: () => fs.writeFileSync(path.join(dir, `${id}.jpg`), "x"),
      });
      add(result.outcome);
      sleep(3);
    }
  } else if (role === "delete") {
    const dir = arg("dir");
    for (const id of ids) {
      add(deleteTrashedMedia(db, id, (p) => fs.rmSync(path.join(dir, path.basename(p)), { force: true })));
      sleep(3);
    }
  } else if (role === "lease-delete") {
    const dir = arg("dir");
    for (const id of ids) {
      add(deleteTrashedMedia(db, id, (p) => fs.rmSync(path.join(dir, path.basename(p)), { force: true })));
      sleep(3);
    }
  }
  db.close();
  process.stdout.write(JSON.stringify(out));
}

// ── Проверка ───────────────────────────────────────────────────────────────────────────

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

function open<T>(dbPath: string, read: (db: Database.Database) => T, readonly = false): T {
  const db = new Database(dbPath, { readonly, fileMustExist: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

function init(dbPath: string, admin: boolean): void {
  const result = spawnSync(TSX, ["scripts/ensure-admin.ts"], {
    encoding: "utf-8",
    env: {
      ...process.env,
      DATABASE_PATH: dbPath,
      ADMIN_EMAIL: admin ? "media-check@example.com" : "",
      ADMIN_PASSWORD: admin ? randomBytes(12).toString("hex") : "",
    },
  });
  if (result.status !== 0) throw new Error(`инициализация ${dbPath}: код ${result.status}\n${result.stderr}`);
  // Всё из WAL — в файл: копии снимаются копированием файла
  open(dbPath, (db) => db.pragma("wal_checkpoint(TRUNCATE)"));
}

function errorOf(run: () => unknown): string {
  try {
    run();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
}

const T0 = "2030-01-01 00:00:00";
/** Для гонок, где вывод в корзину идёт по настоящим часам: пометка заведомо старше паузы */
const PAST = "2020-01-01 00:00:00";
const at = (hours: number) => {
  const d = new Date(Date.UTC(2030, 0, 1) + hours * 3600_000);
  return d.toISOString().slice(0, 19).replace("T", " ");
};

function firstId(db: Database.Database, sql: string): string | number {
  const row = db.prepare(sql).get() as { id: string | number } | undefined;
  if (!row) throw new Error(`в копии нет строки для сценария: ${sql}`);
  return row.id;
}

// 1. полнота реестра
function checkRegistry(label: string, dbPath: string): void {
  open(
    dbPath,
    (db) => {
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
      const refs = tables
        .flatMap((t) =>
          (db.prepare(`PRAGMA foreign_key_list("${t}")`).all() as { table: string; from: string }[])
            .filter((fk) => fk.table === "media")
            .map((fk) => `${t}.${fk.from}`)
        )
        .sort();
      const registry = MEDIA_REFERENCES.map((r) => `${r.table}.${r.column}`).sort();
      check(`${label}: реестр = внешние ключи на media (${refs.join(", ")})`, JSON.stringify(refs) === JSON.stringify(registry), `реестр: ${registry.join(", ")}`);
      const wrong = expectedMediaLinkGuards()
        .filter(({ name, sql }) => (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name) as { sql: string } | undefined)?.sql !== sql)
        .map(({ name }) => name);
      check(`${label}: у каждого места оба защитных триггера, текст — как в коде`, wrong.length === 0, `нет или расходится: ${wrong.join(", ")}`);
    },
    true
  );
}

// 1б. база старше некоторых мест показа (нет их таблиц): чтение копии пропускает отсутствующую таблицу, изменяющие пути — нет
function checkMissingReferenceTables(): void {
  const old = new Database(":memory:");
  try {
    old.exec("CREATE TABLE media (id INTEGER PRIMARY KEY)");
    let strictFails = false;
    try {
      mediaReferenceKeys(old, 1);
    } catch {
      strictFails = true;
    }
    check("база без таблиц мест показа: обычное чтение реестра падает (изменяющие пути не решают по неполному реестру)", strictFails);
    check("…а чтение копии (skipMissingTables) считает, что ссылаться оттуда некому", mediaReferenceKeys(old, 1, { skipMissingTables: true }).length === 0);
  } finally {
    old.close();
  }
}

// 1а. устаревший триггер: другой код (или `next dev` во время правки) оставил в базе другое тело
function checkStaleGuardHealed(updated: string, workDir: string): void {
  const stale = path.join(workDir, "stale-guard.db");
  fs.copyFileSync(updated, stale);
  const [first] = expectedMediaLinkGuards();
  open(stale, (db) => {
    db.exec(`DROP TRIGGER ${first!.name}`);
    db.exec(first!.sql.replace("AND trashed_at IS NOT NULL", "AND trashed_at IS NOT NULL AND 0"));
    db.pragma("wal_checkpoint(TRUNCATE)");
  });
  init(stale, false);
  checkRegistry("после инициализации", stale);
  const before = fs.readFileSync(stale);
  init(stale, false);
  check("повторная инициализация базу не меняет", Buffer.compare(before, fs.readFileSync(stale)) === 0);
}

// 2. прежние данные
function checkPreserved(before: string, updated: string): void {
  const media = "SELECT id, source, path, alt, focal, created_at FROM media ORDER BY id";
  const links = "SELECT service_id, media_id, sort_order, alt FROM service_media ORDER BY service_id, sort_order, media_id";
  const covers = `SELECT service_id, media_id FROM service_media l WHERE NOT EXISTS (
      SELECT 1 FROM service_media o WHERE o.service_id = l.service_id
        AND (o.sort_order < l.sort_order OR (o.sort_order = l.sort_order AND o.media_id < l.media_id))) ORDER BY service_id`;
  const read = (p: string) => open(p, (db) => [media, links, covers].map((q) => JSON.stringify(db.prepare(q).all())), true);
  const [a, b] = [read(before), read(updated)];
  // Переход фото категорий (C7) добавляет новые строки media (фото галерей из конфига); прежние не меняются
  const keptIds = (JSON.parse(a[0]!) as { id: number }[]).map((r) => r.id);
  const bKept = JSON.stringify((JSON.parse(b[0]!) as { id: number }[]).filter((r) => keptIds.includes(r.id)));
  check(`строки media не изменились (${keptIds.length})`, a[0] === bKept);
  // Перенос в единую модель услуг (шаг C2), если источник его не прошёл, создаёт услуги из возможностей
  // отеля вместе с их фото — это новые услуги; у прежних услуг связи и обложки не меняются
  const { servicesBefore, publicSwitched } = open(
    before,
    (db) => ({
      servicesBefore: new Set((db.prepare("SELECT id FROM services").all() as { id: string }[]).map((r) => r.id)),
      publicSwitched:
        db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'legacy_handoff'").get() !== undefined &&
        db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'service_public_model'").get() !== undefined,
    }),
    true
  );
  const ofPrior = (json: string) => JSON.stringify((JSON.parse(json) as { service_id: string }[]).filter((r) => servicesBefore.has(r.service_id)));
  check(`фото прежних услуг: состав, порядок и подписи не изменились (${JSON.parse(a[1]!).length})`, a[1] === ofPrior(b[1]!));
  check("обложка каждой прежней услуги (первое фото) та же", a[2] === ofPrior(b[2]!));
  const migrated = migratedAmenityServiceIds();
  const added = [...new Set((JSON.parse(b[1]!) as { service_id: string }[]).map((r) => r.service_id).filter((id) => !servicesBefore.has(id)))];
  check(
    `новые связи фото — только у услуг перехода C2 и только если источник его не прошёл (${added.length})`,
    added.length === 0 || (!publicSwitched && added.every((id) => migrated.has(id))),
    added.join(", ")
  );
  open(
    updated,
    (db) => {
      const n = (db.prepare("SELECT COUNT(*) AS n FROM media WHERE orphaned_at IS NOT NULL OR trashed_at IS NOT NULL").get() as { n: number }).n;
      check("у прежних строк media новые колонки пусты", n === 0, `с пометками: ${n}`);
      check("аренды копии нет", (db.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);
    },
    true
  );
}

// 3. очистка, привязка, оживление, физическое удаление
function checkLifecycle(dbPath: string): void {
  open(dbPath, (db) => {
    const service = firstId(db, "SELECT id FROM services ORDER BY id LIMIT 1") as string;
    const category = firstId(db, "SELECT id FROM room_categories ORDER BY id LIMIT 1") as string;
    const amenity = firstId(db, "SELECT id FROM hotel_amenities ORDER BY id LIMIT 1") as number;
    const row = (id: number) =>
      db.prepare("SELECT id, source, orphaned_at, trashed_at FROM media WHERE id = ?").get(id) as
        | { id: number; source: string; orphaned_at: string | null; trashed_at: string | null }
        | undefined;
    const link = (id: number) => db.prepare("INSERT INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 99)").run(service, id);
    const unlink = (id: number) => db.prepare("DELETE FROM service_media WHERE service_id = ? AND media_id = ?").run(service, id);

    // Демо: неиспользуемое и используемое — не помечаются, не выводятся
    const demo = Number(db.prepare("INSERT INTO media (source, path) VALUES ('static_demo', '/images/media-check-unused.png')").run().lastInsertRowid);
    const demoUsed = (db.prepare("SELECT media_id AS id FROM service_media LIMIT 1").get() as { id: number }).id;
    markUnusedUploads(db, { now: T0 });
    const demoTrashed = trashUnusedUploads(db, { now: at(1000), graceSeconds: 0 });
    check(
      "демо (неиспользуемое и используемое) не помечается и не выводится",
      row(demo)!.orphaned_at === null && row(demo)!.trashed_at === null && row(demoUsed)!.trashed_at === null && !demoTrashed.includes(demo)
    );

    // Новая загрузка ждёт привязки; пауза
    const fresh = registerUploadedMedia(db, "/media/check-a.jpg", { now: T0 });
    check("новая загрузка: created, ждёт привязки с момента загрузки", fresh.outcome === "created" && row(fresh.id)!.orphaned_at === T0);
    check("до конца паузы не выводится", !trashUnusedUploads(db, { now: at(23) }).includes(fresh.id) && row(fresh.id)!.trashed_at === null);

    // Привязка снимает пометку; используемая не выводится даже без паузы
    link(fresh.id);
    check("привязка снимает пометку тем же оператором", row(fresh.id)!.orphaned_at === null);
    markUnusedUploads(db, { now: at(30) });
    check(
      "используемая загрузка не помечается и не выводится",
      row(fresh.id)!.orphaned_at === null && !trashUnusedUploads(db, { now: at(1000), graceSeconds: 0 }).includes(fresh.id)
    );

    // Отвязали: пауза — от новой пометки, не от загрузки
    unlink(fresh.id);
    markUnusedUploads(db, { now: at(40) });
    check("отвязанная помечается заново", row(fresh.id)!.orphaned_at === at(40));
    check("пауза — от новой пометки", !trashUnusedUploads(db, { now: at(50) }).includes(fresh.id));
    const trashed = trashUnusedUploads(db, { now: at(64) });
    check("после паузы — в корзине", trashed.includes(fresh.id) && row(fresh.id)!.trashed_at === at(64));
    check("корзина показывает её", listTrashedMedia(db).some((m) => m.id === fresh.id));
    check("mediaLinkState: trashed", mediaLinkState(db, fresh.id) === "trashed" && mediaLinkState(db, 99_999_999) === "missing");

    // Строку из корзины не привязать ни в одно место показа
    const before = JSON.stringify(
      ["service_media", "room_category_media", "room_categories", "hotel_amenities"].map((t) => db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all())
    );
    const refusals = [
      errorOf(() => link(fresh.id)),
      errorOf(() => db.prepare("INSERT INTO room_category_media (category_id, media_id, sort_order) VALUES (?, ?, 99)").run(category, fresh.id)),
      errorOf(() => db.prepare("UPDATE room_categories SET feature_media_id = ? WHERE id = ?").run(fresh.id, category)),
      errorOf(() => db.prepare("UPDATE hotel_amenities SET media_id = ? WHERE id = ?").run(fresh.id, amenity)),
    ];
    const after = JSON.stringify(
      ["service_media", "room_category_media", "room_categories", "hotel_amenities"].map((t) => db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all())
    );
    check(
      "из корзины не привязать: фото услуги, галерея, «Главное в номере», возможность отеля",
      refusals.every((e) => e.includes(MEDIA_TRASHED_ERROR)),
      refusals.join(" | ")
    );
    check("отказ привязки ничего не записал", before === after);

    // Физическое удаление: живая аренда — нет; без неё — да
    let removed = 0;
    acquireBackupLease(db, "check-holder", 600, { now: at(65) });
    check(
      "живая аренда запрещает физическое удаление (файл не трогается)",
      deleteTrashedMedia(db, fresh.id, () => removed++, { now: at(65) }) === "backup_lease" && removed === 0 && row(fresh.id) !== undefined
    );
    releaseBackupLease(db, "check-holder", { now: at(65) });

    // Оживление тем же путём
    const revived = registerUploadedMedia(db, "/media/check-a.jpg", { now: at(70) });
    check(
      "оживление: та же строка, снова в обороте и ждёт привязки",
      revived.outcome === "revived" && revived.id === fresh.id && row(fresh.id)!.trashed_at === null && row(fresh.id)!.orphaned_at === at(70)
    );
    check("оживлённую можно привязать", errorOf(() => link(fresh.id)) === "" && row(fresh.id)!.orphaned_at === null);
    const again = registerUploadedMedia(db, "/media/check-a.jpg", { now: at(71) });
    check("повторная загрузка используемой: existing, без пометки", again.outcome === "existing" && row(fresh.id)!.orphaned_at === null);
    check(
      "не из корзины физически не удаляется",
      deleteTrashedMedia(db, fresh.id, () => removed++) === "not_trashed" && removed === 0
    );

    // Отказ переноса файла — ничего не записано
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM media").get() as { n: number }).n;
    const n0 = count();
    const placeError = errorOf(() =>
      registerUploadedMedia(db, "/media/check-b.jpg", {
        placeFile: () => {
          throw new Error("disk full");
        },
      })
    );
    check("отказ переноса файла: ничего не записано", placeError === "disk full" && count() === n0);

    // Удаление файла бросило — строка остаётся в корзине; потом удаляется
    const b = registerUploadedMedia(db, "/media/check-b.jpg", { now: T0 });
    trashUnusedUploads(db, { now: at(25) });
    const removeError = errorOf(() =>
      deleteTrashedMedia(db, b.id, () => {
        throw new Error("EACCES");
      })
    );
    check("отказ удаления файла: строка остаётся в корзине", removeError === "EACCES" && row(b.id)?.trashed_at === at(25));
    const removedPaths: string[] = [];
    check(
      "без аренды из корзины: файл удаляется, строка тоже",
      deleteTrashedMedia(db, b.id, (p) => removedPaths.push(p)) === "deleted" && removedPaths[0] === "/media/check-b.jpg" && row(b.id) === undefined
    );
    check("демо физически не удаляется", deleteTrashedMedia(db, demo, () => removed++) === "not_uploaded" && removed === 0);

    // Код до C7 пишет media и связи по-прежнему
    const oldCode = errorOf(() => {
      const id = Number(db.prepare("INSERT INTO media (source, path, alt, focal) VALUES ('static_demo', '/images/media-check-old.png', NULL, NULL)").run().lastInsertRowid);
      db.prepare("INSERT INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 98)").run(service, id);
      db.prepare("UPDATE room_categories SET feature_media_id = feature_media_id WHERE id = ?").run(category);
    });
    check("запись кодом до C7 (демо-строка, связь без новых колонок) проходит", oldCode === "", oldCode);
  });
}

// 4. аренда копии
async function checkLease(dbPath: string, workDir: string): Promise<void> {
  const db = new Database(dbPath);
  try {
    const a = acquireBackupLease(db, "A", 600, { now: T0 });
    check("захват: ok, срок — +10 мин", a.ok && a.expiresAt === "2030-01-01 00:10:00");
    const b = acquireBackupLease(db, "B", 600, { now: at(0.05) });
    check("вторая копия при живой аренде — busy", !b.ok && b.error === "busy");
    check("своя живая — тоже busy (продление — отдельно)", !acquireBackupLease(db, "A", 600, { now: at(0.05) }).ok);
    check("чужой не продлить", !renewBackupLease(db, "B", 600, { now: at(0.05) }).ok);
    check("чужой не снять", releaseBackupLease(db, "B", { now: at(0.05) }) === "not_holder" && hasLiveBackupLease(db, { now: at(0.05) }));
    const renewed = renewBackupLease(db, "A", 600, { now: at(0.1) });
    check("свою живую — продлить от «сейчас»", renewed.ok && renewed.expiresAt === "2030-01-01 00:16:00");
    check("истёкшую, даже свою, не продлить", !renewBackupLease(db, "A", 600, { now: at(1) }).ok);
    check("истёкшая не держит удаление", !hasLiveBackupLease(db, { now: at(1) }));
    const taken = acquireBackupLease(db, "B", 600, { now: at(1) });
    check("истёкшую перехватывает новая копия", taken.ok);
    check("прежний holder её не продлит и не снимет", !renewBackupLease(db, "A", 600, { now: at(1) }).ok && releaseBackupLease(db, "A", { now: at(1) }) === "not_holder");
    check("снять свою живую — released", releaseBackupLease(db, "B", { now: at(1.01) }) === "released" && !hasLiveBackupLease(db, { now: at(1.01) }));
    acquireBackupLease(db, "C", 60, { now: at(2) });
    check("снять свою истёкшую — expired (копия недействительна)", releaseBackupLease(db, "C", { now: at(3) }) === "expired");
    check("неверный срок — отказ", errorOf(() => acquireBackupLease(db, "D", 0)) !== "" && errorOf(() => renewBackupLease(db, "D", 1.5)) !== "");

    // Снимок под живой арендой: в снимке её стирают, в рабочей она остаётся
    acquireBackupLease(db, "S", 600);
    const snapshot = path.join(workDir, "snapshot.db");
    await db.backup(snapshot);
    const cleared = open(snapshot, (s) => {
      const n = clearBackupLeases(s);
      return { n, left: (s.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n };
    });
    check("снимок: аренда стёрта, восстановление не держит очистку", cleared.n === 1 && cleared.left === 0);
    check("в рабочей копии аренда жива", hasLiveBackupLease(db));
    releaseBackupLease(db, "S");
  } finally {
    db.close();
  }
}

// 5. гонки двух процессов
function runWorker(role: string, args: string[]): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [SELF, `--worker=${role}`, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out || "{}")) : reject(new Error(`${role}: код ${code}\n${err}`))));
  });
}

async function checkRaces(dbPath: string, workDir: string): Promise<void> {
  const N = 120;
  // Привязка против вывода в корзину
  const { service, attachIds } = open(dbPath, (db) => {
    const service = String(firstId(db, "SELECT id FROM services ORDER BY id LIMIT 1"));
    db.prepare("DELETE FROM service_media WHERE service_id = ?").run(service);
    const ids = Array.from({ length: N }, (_, i) => registerUploadedMedia(db, `/race/attach-${i}.jpg`, { now: PAST }).id);
    return { service, attachIds: ids };
  });
  const [attach, trash] = await Promise.all([
    runWorker("attach", [`--db=${dbPath}`, `--ids=${JSON.stringify(attachIds)}`, `--service=${service}`]),
    runWorker("trash", [`--db=${dbPath}`, `--ids=${JSON.stringify(attachIds)}`, `--service=${service}`]),
  ]);
  const unexpected = Object.keys(attach).filter((k) => k.startsWith("error"));
  const state = open(
    dbPath,
    (db) => {
      const ids = attachIds.join(",");
      const q = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
      return {
        linkedTrashed: q(`SELECT COUNT(*) AS n FROM service_media l JOIN media m ON m.id = l.media_id WHERE m.id IN (${ids}) AND m.trashed_at IS NOT NULL`),
        linked: q(`SELECT COUNT(*) AS n FROM service_media WHERE media_id IN (${ids})`),
        trashed: q(`SELECT COUNT(*) AS n FROM media WHERE id IN (${ids}) AND trashed_at IS NOT NULL`),
        orphanLinked: q(`SELECT COUNT(*) AS n FROM service_media l JOIN media m ON m.id = l.media_id WHERE m.id IN (${ids}) AND m.orphaned_at IS NOT NULL`),
      };
    },
    true
  );
  check(
    `привязка против корзины (2 процесса): привязано ${attach.attached ?? 0}, отказ «в корзине» ${attach.refused_trashed ?? 0}, выведено ${trash.trashed ?? 0}`,
    unexpected.length === 0 &&
      (attach.attached ?? 0) > 0 &&
      (attach.refused_trashed ?? 0) > 0 &&
      state.linkedTrashed === 0 &&
      state.orphanLinked === 0 &&
      state.linked + state.trashed === N &&
      state.linked === attach.attached &&
      state.trashed === trash.trashed,
    JSON.stringify({ attach, trash, state })
  );

  // Оживление против физического удаления: файл и строка не расходятся
  const dir = path.join(workDir, "race-files");
  fs.mkdirSync(dir);
  const reviveIds = open(dbPath, (db) => {
    const ids = Array.from({ length: N }, (_, i) => {
      const id = registerUploadedMedia(db, `/race/r-${i}.jpg`, { now: T0 }).id;
      return id;
    });
    trashUnusedUploads(db, { now: at(25) });
    // Путь файла — по id строки: оживление кладёт файл `${id}.jpg`
    db.prepare(`UPDATE media SET path = '/race/' || id || '.jpg' WHERE id IN (${ids.join(",")})`).run();
    for (const id of ids) fs.writeFileSync(path.join(dir, `${id}.jpg`), "x");
    return ids;
  });
  const [revive, del] = await Promise.all([
    runWorker("revive", [`--db=${dbPath}`, `--ids=${JSON.stringify(reviveIds)}`, `--dir=${dir}`]),
    runWorker("delete", [`--db=${dbPath}`, `--ids=${JSON.stringify(reviveIds)}`, `--dir=${dir}`]),
  ]);
  const broken = open(
    dbPath,
    (db) =>
      reviveIds.filter((id) => {
        const live = db.prepare("SELECT 1 FROM media WHERE source = 'uploaded' AND path = ? AND trashed_at IS NULL").get(`/race/${id}.jpg`);
        return !live || !fs.existsSync(path.join(dir, `${id}.jpg`));
      }),
    true
  );
  check(
    `оживление против удаления (2 процесса): удалено ${del.deleted ?? 0}, оживлено ${revive.revived ?? 0}, создано заново ${revive.created ?? 0}`,
    broken.length === 0 && (del.deleted ?? 0) > 0 && (revive.revived ?? 0) > 0 && (revive.created ?? 0) > 0,
    `строка без файла или без строки: ${broken.slice(0, 10).join(", ")}; ${JSON.stringify({ revive, del })}`
  );

  // Аренда против удаления: пока она жива, соседний процесс ничего не удаляет
  const leaseIds = open(dbPath, (db) => {
    const ids = Array.from({ length: N }, (_, i) => registerUploadedMedia(db, `/race/l-${i}.jpg`, { now: T0 }).id);
    trashUnusedUploads(db, { now: at(25) });
    return ids;
  });
  const left = (db: Database.Database) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM media WHERE id IN (${leaseIds.join(",")})`).get() as { n: number }).n;
  const deleter = runWorker("lease-delete", [`--db=${dbPath}`, `--ids=${JSON.stringify(leaseIds)}`, `--dir=${dir}`]);
  const leaseDb = new Database(dbPath);
  let held = { before: 0, after: 0, acquired: false };
  try {
    while (left(leaseDb) === N) sleep(2);
    const lease = acquireBackupLease(leaseDb, "race-holder", 600);
    const before = left(leaseDb);
    sleep(300);
    held = { before, after: left(leaseDb), acquired: lease.ok };
    releaseBackupLease(leaseDb, "race-holder");
  } finally {
    leaseDb.close();
  }
  const leaseResult = await deleter;
  check(
    `аренда против удаления (2 процесса): за 300 мс аренды удалено ${held.before - held.after}, отказов «аренда» ${leaseResult.backup_lease ?? 0}`,
    held.acquired && held.before === held.after && held.before > 0 && held.before < N && (leaseResult.backup_lease ?? 0) > 0,
    JSON.stringify({ held, leaseResult })
  );
}

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-media-check-"));
  try {
    console.log(`Источник (только чтение): ${SOURCE}\nКопии: ${workDir}`);
    const before = path.join(workDir, "before.db");
    const updated = path.join(workDir, "updated.db");
    const source = new Database(SOURCE, { readonly: true, fileMustExist: true });
    try {
      await source.backup(before);
    } finally {
      source.close();
    }
    fs.copyFileSync(before, updated);
    init(updated, false);
    const fresh = path.join(workDir, "fresh", "data", "hotel.db");
    init(fresh, true);

    console.log("\n1. Реестр мест показа:");
    checkRegistry("обновлённая", updated);
    checkRegistry("новая", fresh);
    checkMissingReferenceTables();

    console.log("\n1а. Устаревший защитный триггер чинится обычной инициализацией:");
    checkStaleGuardHealed(updated, workDir);

    console.log("\n2. Прежние данные после обновления:");
    checkPreserved(before, updated);

    console.log("\n3. Очистка, привязка, оживление, удаление (копия обновлённой базы):");
    const scratch = path.join(workDir, "lifecycle.db");
    fs.copyFileSync(updated, scratch);
    checkLifecycle(scratch);

    console.log("\n4. Аренда копии:");
    const leaseDb = path.join(workDir, "lease.db");
    fs.copyFileSync(updated, leaseDb);
    await checkLease(leaseDb, workDir);

    console.log("\n5. Два процесса над одной базой:");
    const raceDb = path.join(workDir, "race.db");
    fs.copyFileSync(updated, raceDb);
    open(raceDb, (db) => db.pragma("journal_mode = WAL"));
    await checkRaces(raceDb, workDir);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}`);
  if (failures.length > 0) process.exit(1);
}

const role = process.argv.find((a) => a.startsWith("--worker="));
if (role) {
  worker(role.slice("--worker=".length));
} else {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
