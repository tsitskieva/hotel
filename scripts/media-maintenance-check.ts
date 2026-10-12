import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";

/**
 * Уборка изображений и согласованное резервное копирование (C7, M3):
 *
 *   npm run check:media-maintenance
 *
 * 1. уборка: отчёт без изменений (ни база, ни файлы, ни время изменения не меняются); пауза 24 ч на
 *    границе; используемые и демо не удаляются; файлы без строки и брошенные .part — только по
 *    правилам (живой процесс-владелец, запас по возрасту, посторонние имена не трогаются); повтор
 *    ничего не меняет;
 * 2. живая аренда копии запрещает удаление файлов, а пометка и корзина идут; после снятия — удаляет;
 * 3. сбои: отказ удаления файла, «файл удалён, строка нет», нестандартный путь, настоящий EACCES —
 *    используемая ссылка без файла не появляется, повтор подбирает остальное;
 * 4. копия: снимок с учётом WAL, файлы из снимка, один holder, продление, перехват и истечение
 *    аренды (копия не создаётся), нехватка и порча файла, снимок без аренды, уборка во время копии
 *    не удаляет нужный файл;
 * 5. восстановление: полный снимок во временную базу и папку, связи и файлы целы; отказ над
 *    существующим; порча копии (файл, база, манифест, лишний файл, аренда в снимке) — отказ без следов;
 * 6. гонки между процессами: уборка с нулевым запасом против загрузок и привязок; копирование против
 *    уборки и загрузок — каждая успешная копия проходит полную проверку;
 * 7. скрипты: dry-run по умолчанию, --apply, verify, backup, restore, отказ на непереведённой базе.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы (scripts/requireScratchDb.ts отказывает иначе). Падение — код 1.
 *
 * Обязательна при правке lib/media/cleanup.ts, backup.ts, restore.ts, verify.ts,
 * lib/db/mediaMaintenance.ts, lib/db/mediaLifecycle.ts и скриптов media-*.ts.
 */

const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

// ── Рабочие процессы гонок ────────────────────────────────────────────────────────────

async function worker(role: string): Promise<void> {
  await import("./requireScratchDb");
  const argv = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
  const dbPath = process.env.DATABASE_PATH!;
  const mediaDir = process.env.MEDIA_DIR!;
  const rounds = Number(argv("rounds") || "1");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  const out: Record<string, number> = {};
  const add = (key: string, n = 1) => (out[key] = (out[key] ?? 0) + n);

  if (role === "cleaner") {
    const { runMediaCleanup } = await import("@/lib/media/cleanup");
    for (let i = 0; i < rounds; i++) {
      // Самый жёсткий режим: без паузы 24 ч и без запаса по возрасту файлов — защищает только блокировка
      const report = runMediaCleanup(db, mediaDir, { apply: true, graceSeconds: 0, orphanFileMinAgeSeconds: 0 });
      add("deleted", report.done.deleted);
      add("orphanFilesDeleted", report.done.orphanFilesDeleted);
      if (report.leaseLive) add("leaseLiveRuns");
      for (const skip of report.deleteSkipped) add(`skipped:${skip.reason.split(":")[0]}`);
      for (const kept of report.orphanFilesKept) add(`orphanKept:${kept.reason.slice(0, 20)}`);
      add("errors", report.errors.length);
      await sleep(2);
    }
  } else if (role === "probe") {
    // Уборка с нулевым запасом, остановленная перед просмотром папки до сигнала родителя
    const { runMediaCleanup } = await import("@/lib/media/cleanup");
    const flags = argv("flags");
    const report = runMediaCleanup(db, mediaDir, {
      apply: true,
      orphanFileMinAgeSeconds: 0,
      deps: {
        onPhase: () => {
          fs.writeFileSync(path.join(flags, "ready"), "1");
          while (!fs.existsSync(path.join(flags, "placed"))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        },
      },
    });
    add("orphanFilesDeleted", report.done.orphanFilesDeleted);
    for (const kept of report.orphanFilesKept) add(`kept:${kept.reason}`);
    add("errors", report.errors.length);
  } else if (role === "uploader") {
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    const files = argv("files").split(",").map((f) => fs.readFileSync(f));
    for (let i = 0; i < rounds; i++) {
      const data = files[i % files.length]!;
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal: new AbortController().signal, db, mediaDir },
        { gates: createGates(2, 1) }
      );
      add(result.ok ? result.outcome : `error:${result.error}`);
      await sleep(3);
    }
  } else if (role === "attacher") {
    const service = (db.prepare("SELECT id FROM services LIMIT 1").get() as { id: string }).id;
    for (let i = 0; i < rounds; i++) {
      const rows = db.prepare("SELECT id FROM media WHERE source = 'uploaded' ORDER BY RANDOM() LIMIT 1").all() as { id: number }[];
      const id = rows[0]?.id;
      if (id === undefined) {
        await sleep(3);
        continue;
      }
      try {
        db.prepare("INSERT OR IGNORE INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 88)").run(service, id);
        add("attached");
        await sleep(6);
        db.prepare("DELETE FROM service_media WHERE service_id = ? AND media_id = ?").run(service, id);
      } catch (error) {
        add((error as Error).message.includes("media_trashed") ? "refused_trashed" : `error:${(error as Error).message.slice(0, 40)}`);
      }
      await sleep(2);
    }
  } else if (role === "backup") {
    const { BackupError, createBackup } = await import("@/lib/media/backup");
    const outDir = argv("out");
    for (let i = 0; i < rounds; i++) {
      try {
        await createBackup({
          db,
          mediaDir,
          outDir,
          heartbeatMs: 100,
          hooks: {
            onStep: async (step) => {
              if (step === "file_copied") await sleep(20);
            },
          },
        });
        add("ok");
      } catch (error) {
        add(error instanceof BackupError ? `err:${error.code}` : `crash:${(error as Error).message.slice(0, 60)}`);
      }
      await sleep(80);
    }
  }
  db.close();
  process.stdout.write(JSON.stringify(out));
}

function runWorker(role: string, env: NodeJS.ProcessEnv, args: string[]): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [path.join("scripts", "media-maintenance-check.ts"), `--worker=${role}`, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out || "{}")) : reject(new Error(`${role}: код ${code}\n${err}`))));
  });
}

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
};

// ── Основная проверка ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-media-maint-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  const BACKUPS = path.join(workDir, "backups");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}\nБаза: ${DB_FILE}\nФото: ${MEDIA}`);
  const workingMedia = path.resolve("data", "media");
  const workingMediaBefore = fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет";

  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_PATH: DB_FILE, MEDIA_DIR: MEDIA, ADMIN_EMAIL: "maint-check@example.com", ADMIN_PASSWORD: randomBytes(12).toString("hex") };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  try {
    const { db } = await import("@/lib/db");
    const life = await import("@/lib/db/mediaLifecycle");
    const { runMediaCleanup, formatCleanupReport } = await import("@/lib/media/cleanup");
    const { createBackup, BackupError } = await import("@/lib/media/backup");
    const { restoreBackup, verifyBackupDir, RestoreError } = await import("@/lib/media/restore");
    const { verifyMediaState } = await import("@/lib/media/verify");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");

    const service = (db.prepare("SELECT id FROM services LIMIT 1").get() as { id: string }).id;
    const sqlAgo = (seconds: number) => (db.prepare("SELECT datetime('now', ?) AS t").get(`-${seconds} seconds`) as { t: string }).t;
    const row = (id: number) => db.prepare("SELECT * FROM media WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    const fileOf = (media: { path: string }) => path.join(MEDIA, path.basename(media.path));
    const ageFile = (file: string, secondsAgo: number) => {
      const t = new Date(Date.now() - secondsAgo * 1000);
      fs.utimesSync(file, t, t);
    };

    const uniqueJpeg = () => sharp(randomBytes(160 * 120 * 3), { raw: { width: 160, height: 120, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
    const upload = async (): Promise<{ id: number; path: string }> => {
      const data = await uniqueJpeg();
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal: new AbortController().signal, db, mediaDir: MEDIA },
        { gates: createGates(4, 1) }
      );
      if (!result.ok) throw new Error(`загрузка не прошла: ${result.error}`);
      return result.media;
    };
    const attach = (id: number) => db.prepare("INSERT INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 90)").run(service, id);
    const detach = (id: number) => db.prepare("DELETE FROM service_media WHERE service_id = ? AND media_id = ?").run(service, id);
    const setState = (id: number, orphanedAgo: number | null, trashedAgo: number | null = null) =>
      db.prepare("UPDATE media SET orphaned_at = ?, trashed_at = ? WHERE id = ?").run(orphanedAgo === null ? null : sqlAgo(orphanedAgo), trashedAgo === null ? null : sqlAgo(trashedAgo), id);
    const writeOrphanFile = (): string => {
      const name = `${randomBytes(32).toString("hex")}.jpg`;
      fs.writeFileSync(path.join(MEDIA, name), randomBytes(500));
      return name;
    };
    const tmpPart = (pid: number) => {
      fs.mkdirSync(path.join(MEDIA, ".tmp"), { recursive: true });
      const name = `${pid}-${randomUUID()}.part`;
      fs.writeFileSync(path.join(MEDIA, ".tmp", name), "частичная загрузка");
      return name;
    };
    const dump = (table: string) => JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const walk = (dir: string): string[] =>
      fs.existsSync(dir)
        ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [`${path.relative(MEDIA, path.join(dir, e.name))}|${fs.statSync(path.join(dir, e.name)).size}|${fs.statSync(path.join(dir, e.name)).mtimeMs}`]))
        : [];
    const fingerprint = (): string => {
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
      return sha(JSON.stringify([tables.map((t) => [t, dump(t)]), walk(MEDIA).sort()]));
    };
    const verifyOk = () => verifyMediaState(db, MEDIA).errors.length === 0;
    fs.mkdirSync(MEDIA, { recursive: true });

    // ── 1. Уборка ──
    console.log("\n1. Уборка: отчёт без изменений, паузы, исключения, повтор:");
    const aOld = await upload();
    const a25 = await upload();
    const a23 = await upload();
    const aNew = await upload();
    const aUnmarked = await upload();
    const aUsed = await upload();
    const aTrashed = await upload();
    setState(aOld.id, 48 * 3600);
    setState(a25.id, 86400 + 60);
    setState(a23.id, 86400 - 60);
    setState(aUnmarked.id, null);
    attach(aUsed.id);
    setState(aUsed.id, null);
    setState(aTrashed.id, 3 * 86400, 2 * 86400);
    const oOld = writeOrphanFile();
    const oNew = writeOrphanFile();
    ageFile(path.join(MEDIA, oOld), 5 * 3600);
    fs.writeFileSync(path.join(MEDIA, "readme.txt"), "посторонний файл");
    fs.mkdirSync(path.join(MEDIA, "sub"), { recursive: true });
    const pDeadOld = tmpPart(2_000_000_001);
    const pDeadNew = tmpPart(2_000_000_002);
    const pLiveOld = tmpPart(process.pid);
    fs.writeFileSync(path.join(MEDIA, ".tmp", "notes.txt"), "чужая заметка");
    for (const name of [pDeadOld, pLiveOld]) ageFile(path.join(MEDIA, ".tmp", name), 5 * 3600);
    ageFile(path.join(MEDIA, ".tmp", "notes.txt"), 5 * 3600);
    const demoBefore = JSON.stringify(db.prepare("SELECT * FROM media WHERE source = 'static_demo' ORDER BY id").all());
    check("демо-изображения в базе есть (проверка исключения имеет смысл)", JSON.parse(demoBefore).length > 0);

    const fp0 = fingerprint();
    const dry = runMediaCleanup(db, MEDIA, { apply: false });
    check("dry-run: база, файлы и время изменения файлов не изменились", fingerprint() === fp0);
    const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b).join();
    check("dry-run: пометка — только неразмеченная неиспользуемая", ids(dry.toMark) === String(aUnmarked.id), ids(dry.toMark));
    check("dry-run: в корзину — только старше 24 ч (23 ч 59 мин и свежие остаются)", ids(dry.toTrash) === [aOld.id, a25.id].sort((a, b) => a - b).join(), ids(dry.toTrash));
    check("dry-run: удаление — корзина и то, что уйдёт в неё", ids(dry.toDelete) === [aOld.id, a25.id, aTrashed.id].sort((a, b) => a - b).join(), ids(dry.toDelete));
    check("dry-run: файл без строки — только старый; свежий оставлен", dry.orphanFilesDelete.join() === oOld && dry.orphanFilesKept.some((k) => k.name === oNew));
    check(
      "dry-run: .part — только мёртвого процесса и старше часа; живой, свежий и чужой остаются",
      dry.tmpDelete.join() === pDeadOld && [pDeadNew, pLiveOld, "notes.txt"].every((n) => dry.tmpKept.some((k) => k.name === n)),
      JSON.stringify({ del: dry.tmpDelete, kept: dry.tmpKept })
    );
    check("dry-run: посторонние имена названы и не трогаются", dry.unknownEntries.includes("readme.txt") && dry.unknownEntries.includes("sub"));
    check("отчёт для человека: говорит, что это dry-run и как выполнить", /dry-run/.test(formatCleanupReport(dry)) && /--apply/.test(formatCleanupReport(dry)));

    const applied = runMediaCleanup(db, MEDIA, { apply: true });
    check(
      `уборка: помечено ${applied.done.marked}, в корзину ${applied.done.trashed}, удалено ${applied.done.deleted}, файлов без строки ${applied.done.orphanFilesDeleted}, .part ${applied.done.tmpDeleted}`,
      applied.done.marked === 1 && applied.done.trashed === 2 && applied.done.deleted === 3 && applied.done.orphanFilesDeleted === 1 && applied.done.tmpDeleted === 1 && applied.errors.length === 0
    );
    check("удалены строка и файл: старше 24 ч (две) и из корзины", [aOld, a25, aTrashed].every((m) => row(m.id) === undefined && !fs.existsSync(fileOf(m))));
    check("остались с файлом: 23 ч 59 мин, свежая, только что помеченная", [a23, aNew, aUnmarked].every((m) => row(m.id) !== undefined && fs.existsSync(fileOf(m))) && row(a23.id)!.trashed_at === null);
    check("только что помеченная получила orphaned_at и не ушла в корзину", row(aUnmarked.id)!.orphaned_at !== null && row(aUnmarked.id)!.trashed_at === null);
    check("используемая не тронута: строка, файл, ссылка", row(aUsed.id) !== undefined && fs.existsSync(fileOf(aUsed)) && row(aUsed.id)!.orphaned_at === null && db.prepare("SELECT 1 FROM service_media WHERE media_id = ?").get(aUsed.id) !== undefined);
    check("демо-изображения не тронуты", JSON.stringify(db.prepare("SELECT * FROM media WHERE source = 'static_demo' ORDER BY id").all()) === demoBefore);
    check("файл без строки: старый удалён, свежий и посторонние на месте", !fs.existsSync(path.join(MEDIA, oOld)) && fs.existsSync(path.join(MEDIA, oNew)) && fs.existsSync(path.join(MEDIA, "readme.txt")) && fs.existsSync(path.join(MEDIA, "sub")));
    check(
      ".tmp: мёртвый старый удалён; живой процесс, свежий и посторонний на месте",
      !fs.existsSync(path.join(MEDIA, ".tmp", pDeadOld)) && fs.existsSync(path.join(MEDIA, ".tmp", pDeadNew)) && fs.existsSync(path.join(MEDIA, ".tmp", pLiveOld)) && fs.existsSync(path.join(MEDIA, ".tmp", "notes.txt"))
    );
    check("verify после уборки: ошибок нет", verifyOk());
    const fp1 = fingerprint();
    const again = runMediaCleanup(db, MEDIA, { apply: true });
    check("повторный запуск ничего не меняет и ничего не делает", fingerprint() === fp1 && Object.values(again.done).every((n) => n === 0));

    // ── 2. Аренда копии ──
    console.log("\n2. Живая аренда копии запрещает удаление файлов:");
    const bTrashed = await upload();
    const cOld = await upload();
    setState(bTrashed.id, 3 * 86400, 2 * 86400);
    setState(cOld.id, 3 * 86400);
    const oLease = writeOrphanFile();
    ageFile(path.join(MEDIA, oLease), 5 * 3600);
    const pLease = tmpPart(2_000_000_003);
    ageFile(path.join(MEDIA, ".tmp", pLease), 5 * 3600);
    check("чужая аренда взята", life.acquireBackupLease(db, "другая-копия", 600).ok);
    const leased = runMediaCleanup(db, MEDIA, { apply: true });
    check("при живой аренде отчёт это говорит, файлы с диска не удалены", leased.leaseLive && fs.existsSync(fileOf(bTrashed)) && fs.existsSync(path.join(MEDIA, oLease)) && row(bTrashed.id) !== undefined);
    check("при живой аренде пометка и корзина (только база) идут: cOld → в корзине, файл на месте", row(cOld.id)?.trashed_at != null && fs.existsSync(fileOf(cOld)));
    check("при живой аренде удаление пропущено с причиной backup_lease", leased.deleteSkipped.some((s) => s.id === bTrashed.id && s.reason === "backup_lease") && leased.done.deleted === 0 && leased.done.orphanFilesDeleted === 0);
    check("брошенные .part к копии отношения не имеют — убраны и при аренде", !fs.existsSync(path.join(MEDIA, ".tmp", pLease)));
    check("verify: ошибок нет", verifyOk());
    check("чужая аренда снята только своим holder'ом", life.releaseBackupLease(db, "кто-то-ещё") === "not_holder" && life.releaseBackupLease(db, "другая-копия") === "released");
    const unleased = runMediaCleanup(db, MEDIA, { apply: true });
    check("после снятия аренды файлы удаляются", unleased.done.deleted === 2 && unleased.done.orphanFilesDeleted === 1 && !fs.existsSync(fileOf(bTrashed)) && !fs.existsSync(fileOf(cOld)) && !fs.existsSync(path.join(MEDIA, oLease)));

    // ── 3. Сбои ──
    console.log("\n3. Сбои и повторные запуски:");
    const d1 = await upload();
    const d2 = await upload();
    const d3 = await upload();
    for (const m of [d1, d2, d3]) setState(m.id, 3 * 86400, 2 * 86400);
    const canaryDir = path.join(workDir, "etc");
    fs.mkdirSync(canaryDir, { recursive: true });
    fs.writeFileSync(path.join(canaryDir, "passwd"), "не трогать");
    const d4 = Number(db.prepare("INSERT INTO media (source, path, orphaned_at, trashed_at) VALUES ('uploaded', '/media/../../etc/passwd', ?, ?)").run(sqlAgo(3 * 86400), sqlAgo(2 * 86400)).lastInsertRowid);
    const failing = runMediaCleanup(db, MEDIA, {
      apply: true,
      deps: {
        removeFile: (file) => {
          if (file === fileOf(d1)) throw new Error("EACCES: simulated");
          fs.rmSync(file, { force: true });
          if (file === fileOf(d3)) throw new Error("процесс упал после удаления файла");
        },
      },
    });
    check("сбой удаления: d2 удалён, d1 остался с файлом и строкой в корзине", row(d2.id) === undefined && row(d1.id) !== undefined && fs.existsSync(fileOf(d1)) && row(d1.id)!.trashed_at !== null);
    check("«файл удалён, фиксации не было»: строка d3 осталась в корзине без файла (не используется)", row(d3.id) !== undefined && row(d3.id)!.trashed_at !== null && !fs.existsSync(fileOf(d3)));
    check("сбои названы в отчёте", failing.errors.length === 2 && failing.deleteSkipped.filter((s) => s.reason.startsWith("error")).length === 2);
    check("нестандартный путь не удалён и не тронут, ничего за пределами папки не затронуто", row(d4) !== undefined && failing.deleteSkipped.some((s) => s.id === d4 && s.reason === "path_unsafe") && fs.readFileSync(path.join(canaryDir, "passwd"), "utf8") === "не трогать");
    const midVerify = verifyMediaState(db, MEDIA);
    check("в любой момент нет строки в обороте без файла (ошибок verify нет; d3 — предупреждение)", midVerify.errors.length === 1 && /нестандартный путь/.test(midVerify.errors[0]!) && midVerify.warnings.some((w) => /в корзине без файла/.test(w)), JSON.stringify(midVerify.errors));
    const retry = runMediaCleanup(db, MEDIA, { apply: true });
    check("повтор подбирает остальное: d1 удалён, d3 (файла уже нет) удалён, без ошибок", row(d1.id) === undefined && row(d3.id) === undefined && retry.errors.length === 0 && !fs.existsSync(fileOf(d1)));
    check("нестандартная строка по-прежнему названа и не удалена", row(d4) !== undefined && retry.deleteSkipped.some((s) => s.id === d4));
    db.prepare("DELETE FROM media WHERE id = ?").run(d4);

    const e1 = await upload();
    setState(e1.id, 3 * 86400, 2 * 86400);
    fs.chmodSync(MEDIA, 0o555);
    const eacces = runMediaCleanup(db, MEDIA, { apply: true });
    fs.chmodSync(MEDIA, 0o755);
    check("настоящий EACCES: ошибка названа, строка и файл остались", eacces.errors.length >= 1 && row(e1.id) !== undefined && fs.existsSync(fileOf(e1)), JSON.stringify(eacces.errors));
    const fixed = runMediaCleanup(db, MEDIA, { apply: true });
    check("права вернули — повтор удалил", row(e1.id) === undefined && !fs.existsSync(fileOf(e1)) && fixed.errors.length === 0);
    check("verify: ошибок нет", verifyOk());

    // ── 4. Копирование ──
    console.log("\n4. Резервная копия (lib/media/backup.ts):");
    for (const m of db.prepare("SELECT id FROM media WHERE source = 'uploaded'").all() as { id: number }[]) {
      detach(m.id);
      db.prepare("DELETE FROM media WHERE id = ?").run(m.id);
    }
    fs.rmSync(MEDIA, { recursive: true, force: true });
    fs.mkdirSync(MEDIA, { recursive: true });
    const used = await upload();
    const unattached = await upload();
    const trashedFile = await upload();
    const trashedGone = await upload();
    attach(used.id);
    setState(used.id, null);
    setState(trashedFile.id, 3 * 86400, 2 * 86400);
    setState(trashedGone.id, 3 * 86400, 2 * 86400);
    fs.rmSync(fileOf(trashedGone));
    db.prepare("INSERT OR REPLACE INTO legacy_handoff (key, value) VALUES ('backup-marker', ?)").run(JSON.stringify({ at: Date.now() }));
    const journal = db.pragma("journal_mode", { simple: true });
    const liveMedia = dump("media");
    const liveLinks = dump("service_media");

    const stepsSeen: string[] = [];
    const renewalsBefore = (db.prepare("SELECT expires_at FROM media_lease").get() as { expires_at: string } | undefined) === undefined;
    const first = await createBackup({
      db,
      mediaDir: MEDIA,
      outDir: BACKUPS,
      heartbeatMs: 60,
      hooks: {
        onStep: async (step) => {
          stepsSeen.push(step);
          if (step === "file_copied") await sleep(150);
        },
      },
    });
    check(`режим журнала базы — ${journal} (снимок обязан учитывать WAL)`, journal === "wal");
    check("копия создана; временной папки .incomplete нет", fs.existsSync(first.dir) && fs.readdirSync(BACKUPS).every((n) => !n.startsWith(".incomplete")));
    check(`файлов в копии: ${first.files} (используемая, ждущая привязки, в корзине с файлом); в корзине без файла — пропущена`, first.files === 3 && first.trashedWithoutFile === 1);
    check(`аренда продлевалась по ходу копирования (${first.renewals} раз)`, first.renewals >= 1);
    check("аренда снята после успеха", renewalsBefore && (db.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);
    const snap = new Database(path.join(first.dir, "hotel.db"), { readonly: true });
    const snapMedia = JSON.stringify(snap.prepare("SELECT * FROM media ORDER BY rowid").all());
    const snapLinks = JSON.stringify(snap.prepare("SELECT * FROM service_media ORDER BY rowid").all());
    check("в снимке нет строки аренды", (snap.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);
    check("снимок учитывает данные, лежавшие только в WAL (маркер в legacy_handoff)", snap.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'backup-marker'").get() !== undefined);
    check("снимок: media и связи совпадают с живой базой на момент копии", snapMedia === liveMedia && snapLinks === liveLinks);
    check("снимок: integrity_check и foreign_key_check чистые", snap.pragma("integrity_check", { simple: true }) === "ok" && (snap.pragma("foreign_key_check") as unknown[]).length === 0);
    snap.close();
    const verified = await verifyBackupDir(first.dir);
    check("verifyBackupDir: копия цела", verified.problems.length === 0, verified.problems.join("; "));
    const manifest = verified.manifest!;
    check(
      "манифест: состояния in_use / unattached / trashed, хэши равны именам файлов",
      manifest.media.length === 3 &&
        manifest.media.find((m) => m.file === path.basename(used.path))?.state === "in_use" &&
        manifest.media.find((m) => m.file === path.basename(unattached.path))?.state === "unattached" &&
        manifest.media.find((m) => m.file === path.basename(trashedFile.path))?.state === "trashed" &&
        manifest.media.every((m) => m.sha256 === m.file.slice(0, 64)) &&
        manifest.trashedWithoutFile.length === 1
    );
    check("шаги протокола прошли по порядку", stepsSeen[0] === "lease_acquired" && stepsSeen[1] === "snapshot_done" && stepsSeen.at(-1) === "before_final");

    // Второй запуск при живой аренде первого + уборка во время копирования
    const t0 = await upload();
    setState(t0.id, 3 * 86400, 2 * 86400); // кандидат на удаление к началу копирования
    const hold = gate();
    const snapshotTaken = gate();
    const slowFirst = createBackup({
      db,
      mediaDir: MEDIA,
      outDir: BACKUPS,
      heartbeatMs: 60,
      hooks: {
        onStep: async (step) => {
          if (step === "snapshot_done") {
            snapshotTaken.open();
            await hold.promise;
          }
        },
      },
    });
    await snapshotTaken.promise;
    const finished = () => fs.readdirSync(BACKUPS).filter((n) => !n.startsWith(".incomplete"));
    const before = finished().length;
    const second = await createBackup({ db, mediaDir: MEDIA, outDir: BACKUPS }).then(
      () => "создана",
      (e) => (e instanceof BackupError ? e.code : `сбой: ${e}`)
    );
    check("второе копирование при живой аренде: busy, ничего не создано", second === "busy" && finished().length === before, `${second} / ${before} → ${finished().length}`);
    const during = runMediaCleanup(db, MEDIA, { apply: true });
    check("уборка во время копирования: файл кандидата на удаление НЕ удалён (аренда)", during.leaseLive && fs.existsSync(fileOf(t0)) && row(t0.id) !== undefined);
    hold.open();
    const slowResult = await slowFirst;
    const slowCheck = await verifyBackupDir(slowResult.dir);
    check(
      "копия содержит файл, который был кандидатом на удаление, и цела",
      slowCheck.problems.length === 0 && slowCheck.manifest!.media.some((m) => m.file === path.basename(t0.path) && m.state === "trashed")
    );
    const after = runMediaCleanup(db, MEDIA, { apply: true });
    check("после копирования уборка удаляет его", after.done.deleted >= 1 && !fs.existsSync(fileOf(t0)));

    // Потеря аренды: перехват
    const attempt = async (name: string, options: Partial<Parameters<typeof createBackup>[0]>) => {
      const dirsBefore = fs.readdirSync(BACKUPS).sort().join();
      let code = "создана";
      try {
        await createBackup({ db, mediaDir: MEDIA, outDir: BACKUPS, ...options });
      } catch (error) {
        code = error instanceof BackupError ? error.code : `сбой: ${(error as Error).message}`;
      }
      const dirsAfter = fs.readdirSync(BACKUPS).sort().join();
      return { name, code, unchanged: dirsBefore === dirsAfter };
    };
    const stolen = await attempt("перехват", {
      heartbeatMs: 40,
      hooks: {
        onStep: async (step) => {
          if (step === "file_copied") {
            db.prepare("UPDATE media_lease SET holder = 'вор' WHERE key = 'backup'").run();
            await sleep(300);
          }
        },
      },
    });
    check("аренду перехватили посреди копирования: lease_lost, копия не создана, папок не осталось", stolen.code === "lease_lost" && stolen.unchanged);
    check("перехваченная аренда осталась у нового holder'а (чужую не снимаем)", (db.prepare("SELECT holder FROM media_lease").get() as { holder: string } | undefined)?.holder === "вор");
    const blocked = await attempt("пока аренда у вора", {});
    check("пока чужая аренда жива — busy", blocked.code === "busy" && blocked.unchanged);
    db.prepare("UPDATE media_lease SET expires_at = '2000-01-01 00:00:00'").run();
    const afterThief = await attempt("после истечения", {});
    check("истёкшую чужую аренду новая копия перехватывает и завершается успешно", afterThief.code === "создана");

    const expired = await attempt("истечение", {
      ttlSeconds: 1,
      heartbeatMs: 60_000,
      hooks: {
        onStep: async (step) => {
          if (step === "before_final") await sleep(1500);
        },
      },
    });
    check("аренда истекла перед итогом (продления не было): lease_lost, копия не создана", expired.code === "lease_lost" && expired.unchanged);
    check("истёкшая своя аренда в базе не остаётся", (db.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);

    const lostEarly = await attempt("потеря до снимка", {
      heartbeatMs: 30,
      hooks: {
        onStep: async (step) => {
          if (step === "lease_acquired") {
            db.prepare("DELETE FROM media_lease").run();
            await sleep(200);
          }
        },
      },
    });
    check("аренда пропала до снимка: lease_lost, копия не создана", lostEarly.code === "lease_lost" && lostEarly.unchanged);

    // Нехватка и порча файлов
    const usedBytes = fs.readFileSync(fileOf(used));
    fs.rmSync(fileOf(used));
    const missing = await attempt("нет файла", {});
    check("нет файла у используемой загрузки: missing_files, копия не создана, аренда снята", missing.code === "missing_files" && missing.unchanged && (db.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);
    fs.writeFileSync(fileOf(used), Buffer.concat([usedBytes.subarray(0, 100), Buffer.from("повреждение"), usedBytes.subarray(111)]));
    const corrupt = await attempt("повреждён", {});
    check("файл повреждён: corrupt_file, копия не создана", corrupt.code === "corrupt_file" && corrupt.unchanged);
    fs.writeFileSync(fileOf(used), usedBytes);
    const inside = await attempt("внутри media", { outDir: path.join(MEDIA, "backups") });
    check("папка копий внутри папки фото: out_inside_media, аренда не бралась", inside.code === "out_inside_media" && (db.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);
    const good = await attempt("после починки", {});
    check("после починки копия создаётся (повтор после ошибки)", good.code === "создана");

    // ── 5. Восстановление ──
    console.log("\n5. Восстановление в отдельную временную базу и папку:");
    const restoreDb = path.join(workDir, "restore", "hotel.db");
    const restoreMedia = path.join(workDir, "restore", "media");
    const restored = await restoreBackup({ backupDir: first.dir, dbTarget: restoreDb, mediaTarget: restoreMedia });
    check(`восстановлено: база и ${restored.files} файлов`, restored.files === 3 && fs.existsSync(restoreDb) && fs.readdirSync(restoreMedia).length === 3);
    const rdb = new Database(restoreDb, { readonly: true });
    const rv = verifyMediaState(rdb, restoreMedia, { deep: true });
    check("восстановленное: у каждой строки в обороте есть файл, хэши сходятся", rv.errors.length === 0 && rv.inUse === 1 && rv.unattached === 1 && rv.trashed === 2, JSON.stringify(rv));
    check("восстановленная база: media и связи совпадают со снимком, нет аренды", JSON.stringify(rdb.prepare("SELECT * FROM media ORDER BY rowid").all()) === liveMedia && JSON.stringify(rdb.prepare("SELECT * FROM service_media ORDER BY rowid").all()) === liveLinks && (rdb.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);
    rdb.close();
    const reopen = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env: { ...env, DATABASE_PATH: restoreDb, MEDIA_DIR: restoreMedia, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" } });
    check("восстановленную базу открывает приложение без ошибок", reopen.status === 0 && reopen.stderr.trim() === "", reopen.stderr);
    const rdb2 = new Database(restoreDb);
    const cleanOnRestored = runMediaCleanup(rdb2, restoreMedia, { apply: true, graceSeconds: 0 });
    const rv2 = verifyMediaState(rdb2, restoreMedia, { deep: true });
    check("уборка на восстановленной базе не трогает используемое и ничего не блокирует (аренды нет)", !cleanOnRestored.leaseLive && rv2.errors.length === 0 && rv2.inUse === 1 && fs.existsSync(path.join(restoreMedia, path.basename(used.path))));
    rdb2.close();

    const refuseDb = await restoreBackup({ backupDir: first.dir, dbTarget: restoreDb, mediaTarget: path.join(workDir, "restore2", "media") }).then(() => "восстановлено", (e) => (e instanceof RestoreError ? "отказ" : `сбой ${e}`));
    check("база-цель уже существует: отказ, ничего не создано", refuseDb === "отказ" && !fs.existsSync(path.join(workDir, "restore2")));
    const refuseMedia = await restoreBackup({ backupDir: first.dir, dbTarget: path.join(workDir, "restore3", "hotel.db"), mediaTarget: restoreMedia }).then(() => "восстановлено", (e) => (e instanceof RestoreError ? "отказ" : `сбой ${e}`));
    check("папка фото не пуста: отказ, база не создана", refuseMedia === "отказ" && !fs.existsSync(path.join(workDir, "restore3")));

    const tamper = async (name: string, change: (dir: string) => void | Promise<void>) => {
      const dir = path.join(workDir, `tamper-${name}`);
      fs.cpSync(first.dir, dir, { recursive: true });
      await change(dir);
      const target = { db: path.join(workDir, `t-${name}`, "hotel.db"), media: path.join(workDir, `t-${name}`, "media") };
      const problems = (await verifyBackupDir(dir)).problems;
      const result = await restoreBackup({ backupDir: dir, dbTarget: target.db, mediaTarget: target.media }).then(() => "восстановлено", (e) => (e instanceof RestoreError ? "отказ" : `сбой ${e}`));
      const traces = fs.existsSync(path.join(workDir, `t-${name}`)) ? fs.readdirSync(path.join(workDir, `t-${name}`)).length : 0;
      check(`порча копии «${name}»: проверка находит, восстановление отказывает без следов`, problems.length > 0 && result === "отказ" && traces === 0, `${problems.join("; ")} / ${result} / следов ${traces}`);
    };
    await tamper("файл изображения", (dir) => {
      const f = path.join(dir, "media", fs.readdirSync(path.join(dir, "media"))[0]!);
      const data = fs.readFileSync(f);
      data[10] ^= 0xff;
      fs.writeFileSync(f, data);
    });
    await tamper("база", (dir) => fs.appendFileSync(path.join(dir, "hotel.db"), "x"));
    await tamper("нет манифеста", (dir) => fs.rmSync(path.join(dir, "manifest.json")));
    await tamper("лишний файл", (dir) => fs.writeFileSync(path.join(dir, "media", `${"e".repeat(64)}.jpg`), "лишний"));
    await tamper("нет файла", (dir) => fs.rmSync(path.join(dir, "media", fs.readdirSync(path.join(dir, "media"))[0]!)));
    await tamper("аренда внутри снимка", async (dir) => {
      const s = new Database(path.join(dir, "hotel.db"));
      s.prepare("INSERT INTO media_lease (key, holder, expires_at) VALUES ('backup', 'x', datetime('now', '+600 seconds'))").run();
      s.close();
      const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
      m.database.bytes = fs.statSync(path.join(dir, "hotel.db")).size;
      m.database.sha256 = sha(fs.readFileSync(path.join(dir, "hotel.db")));
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(m));
    });

    // ── 6. Гонки между процессами ──
    console.log("\n6. Несколько процессов над одной базой и папкой:");
    const sampleDir = path.join(workDir, "samples");
    fs.mkdirSync(sampleDir);
    const sampleFiles: string[] = [];
    for (let i = 0; i < 6; i++) {
      const f = path.join(sampleDir, `s${i}.jpg`);
      fs.writeFileSync(f, await uniqueJpeg());
      sampleFiles.push(f);
    }
    const [cl, up, at] = await Promise.all([
      runWorker("cleaner", env, ["--rounds=500"]),
      runWorker("uploader", env, [`--files=${sampleFiles.join(",")}`, "--rounds=150"]),
      runWorker("attacher", env, ["--rounds=200"]),
    ]);
    const upErrors = Object.keys(up).filter((k) => k.startsWith("error"));
    check(
      `уборка (нулевой запас) против загрузок и привязок: удалено ${cl.deleted ?? 0}, файлов без строки ${cl.orphanFilesDeleted ?? 0} (строка появилась под блокировкой: ${cl["orphanKept:строка появилась"] ?? 0}), загрузок created ${up.created ?? 0} / revived ${up.revived ?? 0} / existing ${up.existing ?? 0}, привязок ${at.attached ?? 0}`,
      (cl.errors ?? 0) === 0 && upErrors.length === 0 && (cl.deleted ?? 0) > 0 && (up.created ?? 0) > 1 && (at.attached ?? 0) > 0,
      JSON.stringify({ cl, up, at })
    );
    const raceVerify = verifyMediaState(db, MEDIA, { deep: true });
    check("после гонки: нет строки в обороте без файла, нет привязанной строки в корзине", raceVerify.errors.length === 0, raceVerify.errors.slice(0, 3).join("; "));
    const linkedTrashed = db.prepare("SELECT COUNT(*) AS n FROM service_media l JOIN media m ON m.id = l.media_id WHERE m.trashed_at IS NOT NULL").get() as { n: number };
    check("ни одна привязка не указывает на asset из корзины", linkedTrashed.n === 0);
    check("в папке нет файлов, которых не знает база", verifyMediaState(db, MEDIA).warnings.every((w) => !/файл без строки/.test(w)) || runMediaCleanup(db, MEDIA, { apply: true, orphanFileMinAgeSeconds: 0 }).errors.length === 0);

    // Детерминированно: файл уже на месте, строка ещё не записана (идёт транзакция загрузки в другом процессе)
    const probe = async (label: string, commit: boolean) => {
      const flags = path.join(workDir, `flags-${label}`);
      fs.mkdirSync(flags);
      const child = runWorker("probe", env, [`--flags=${flags}`]);
      for (let i = 0; i < 400 && !fs.existsSync(path.join(flags, "ready")); i++) await sleep(25);
      const holder = new Database(DB_FILE);
      const content = randomBytes(300);
      const name = `${sha(content)}.jpg`;
      holder.exec("BEGIN IMMEDIATE");
      fs.writeFileSync(path.join(MEDIA, name), content); // как rename внутри транзакции загрузки
      fs.writeFileSync(path.join(flags, "placed"), "1");
      await sleep(500); // уборка уже просмотрела папку, увидела файл без строки и ждёт блокировку записи
      if (commit) {
        holder.prepare("INSERT INTO media (source, path, orphaned_at) VALUES ('uploaded', ?, datetime('now'))").run(`/media/${name}`);
        holder.exec("COMMIT");
      } else {
        holder.exec("ROLLBACK"); // «процесс упал»: файл остался, строки нет
      }
      holder.close();
      const result = await child;
      return { name, result, exists: fs.existsSync(path.join(MEDIA, name)), hasRow: db.prepare("SELECT 1 FROM media WHERE path = ?").get(`/media/${name}`) !== undefined };
    };
    const inFlight = await probe("inflight", true);
    check(
      "файл на месте, строка дописывается другим процессом: уборка без запаса ждёт блокировку, видит строку и файл НЕ удаляет",
      inFlight.exists && inFlight.hasRow && (inFlight.result.orphanFilesDeleted ?? 0) === 0 && (inFlight.result["kept:строка появилась"] ?? 0) === 1,
      JSON.stringify(inFlight)
    );
    const crashed = await probe("crashed", false);
    check(
      "контроль: тот же файл, но строки не будет (процесс упал) — настоящая сирота удаляется даже с нулевым запасом",
      !crashed.exists && !crashed.hasRow && (crashed.result.orphanFilesDeleted ?? 0) === 1,
      JSON.stringify(crashed)
    );

    // Копирование против уборки и загрузок
    for (const f of sampleFiles) fs.writeFileSync(f, await uniqueJpeg());
    for (let i = 0; i < 20; i++) await upload();
    const raceBackups = path.join(workDir, "race-backups");
    const [bk, cl2, up2] = await Promise.all([
      runWorker("backup", env, [`--out=${raceBackups}`, "--rounds=3"]),
      runWorker("cleaner", env, ["--rounds=500"]),
      runWorker("uploader", env, [`--files=${sampleFiles.join(",")}`, "--rounds=120"]),
    ]);
    const made = fs.existsSync(raceBackups) ? fs.readdirSync(raceBackups).filter((n) => n.startsWith("panorama-backup-")) : [];
    const bad = Object.keys(bk).filter((k) => k.startsWith("crash") || (k.startsWith("err:") && !["err:busy", "err:lease_lost"].includes(k)));
    check(`копирование против уборки и загрузок: успешных копий ${bk.ok ?? 0}, уборка видела живую аренду ${cl2.leaseLiveRuns ?? 0} раз`, (bk.ok ?? 0) >= 1 && bad.length === 0 && (cl2.leaseLiveRuns ?? 0) > 0 && (cl2.errors ?? 0) === 0 && Object.keys(up2).every((k) => !k.startsWith("error")), JSON.stringify({ bk, cl2, up2 }));
    let allGood = made.length === (bk.ok ?? 0);
    const problems: string[] = [];
    for (const name of made) {
      const result = await verifyBackupDir(path.join(raceBackups, name));
      if (result.problems.length > 0) {
        allGood = false;
        problems.push(`${name}: ${result.problems.slice(0, 2).join("; ")}`);
      }
    }
    check(`каждая из ${made.length} успешных копий проходит полную проверку (файлы из снимка на месте, хэши, нет аренды)`, allGood && made.length >= 1, problems.join(" | "));
    check("незавершённых папок .incomplete не осталось", fs.existsSync(raceBackups) && fs.readdirSync(raceBackups).every((n) => !n.startsWith(".incomplete")));
    check("в базе нет оставшейся аренды после всех копирований", (db.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n === 0);

    // ── 7. Скрипты ──
    console.log("\n7. Скрипты обслуживания (npm run media:*):");
    const run = (script: string, args: string[], extraEnv: Partial<NodeJS.ProcessEnv> = {}) =>
      spawnSync(TSX, [path.join("scripts", script), ...args], { encoding: "utf-8", env: { ...env, ...extraEnv } });
    const pending = await upload();
    setState(pending.id, 3 * 86400);
    const fpCli = fingerprint();
    const cliDry = run("media-cleanup.ts", []);
    check("media:cleanup без аргументов — dry-run: код 0, ничего не изменено", cliDry.status === 0 && /dry-run/.test(cliDry.stdout) && fingerprint() === fpCli, cliDry.stderr);
    check("первая строка вывода называет базу и папку фото", cliDry.stdout.startsWith(`База: ${DB_FILE}`) && cliDry.stdout.includes(`Фото: ${MEDIA}`));
    const cliApply = run("media-cleanup.ts", ["--apply"]);
    check("media:cleanup --apply: выполнено", cliApply.status === 0 && /УБОРКА ВЫПОЛНЕНА/.test(cliApply.stdout), cliApply.stderr + cliApply.stdout.slice(-300));
    const cliBad = run("media-cleanup.ts", ["--aply"]);
    check("опечатка в аргументе — отказ, а не молчаливый dry-run", cliBad.status === 1 && /Неизвестный/.test(cliBad.stderr));
    const cliVerify = run("media-verify.ts", ["--deep"]);
    check("media:verify --deep: код 0", cliVerify.status === 0 && /Согласовано/.test(cliVerify.stdout), cliVerify.stdout.slice(-300));
    const some = db.prepare("SELECT path FROM media WHERE source = 'uploaded' AND trashed_at IS NULL LIMIT 1").get() as { path: string } | undefined;
    if (some) {
      const keep = fs.readFileSync(path.join(MEDIA, path.basename(some.path)));
      fs.rmSync(path.join(MEDIA, path.basename(some.path)));
      const brokenVerify = run("media-verify.ts", []);
      check("media:verify видит строку без файла: код 1", brokenVerify.status === 1 && /ОШИБКА/.test(brokenVerify.stdout));
      fs.writeFileSync(path.join(MEDIA, path.basename(some.path)), keep);
    }
    const cliBackup = run("media-backup.ts", [`--out=${path.join(workDir, "cli-backups")}`]);
    const cliDir = (cliBackup.stdout.match(/Копия создана: (.+)/) ?? [])[1];
    check("media:backup: копия создана, сказано, что она локальная", cliBackup.status === 0 && Boolean(cliDir) && /ЛОКАЛЬНАЯ/.test(cliBackup.stdout), cliBackup.stderr + cliBackup.stdout.slice(-300));
    const cliCheckBackup = run("media-verify.ts", [`--backup=${cliDir}`]);
    check("media:verify --backup: копия цела", cliCheckBackup.status === 0 && /Копия цела/.test(cliCheckBackup.stdout), cliCheckBackup.stdout + cliCheckBackup.stderr);
    const cliOnly = run("media-restore.ts", [`--from=${cliDir}`, "--verify-only"]);
    check("media:restore --verify-only: код 0", cliOnly.status === 0);
    const cliRestore = run("media-restore.ts", [`--from=${cliDir}`, `--db=${path.join(workDir, "cli-restore", "hotel.db")}`, `--media=${path.join(workDir, "cli-restore", "media")}`]);
    check("media:restore в новое место: код 0", cliRestore.status === 0 && fs.existsSync(path.join(workDir, "cli-restore", "hotel.db")), cliRestore.stderr);
    const cliRestoreAgain = run("media-restore.ts", [`--from=${cliDir}`, `--db=${path.join(workDir, "cli-restore", "hotel.db")}`, `--media=${path.join(workDir, "cli-restore", "media")}`]);
    check("повторное восстановление в то же место — отказ (код 1)", cliRestoreAgain.status === 1 && /не перезаписывает/.test(cliRestoreAgain.stderr));
    const cliNoTarget = run("media-restore.ts", [`--from=${cliDir}`]);
    check("restore без явных --db/--media — отказ, не берёт DATABASE_PATH", cliNoTarget.status === 1 && /--db/.test(cliNoTarget.stderr));

    // Непереведённая база: скрипты отказывают и ничего не меняют
    const oldDb = path.join(workDir, "old", "hotel.db");
    fs.mkdirSync(path.dirname(oldDb), { recursive: true });
    const od = new Database(oldDb);
    od.exec("CREATE TABLE media (id INTEGER PRIMARY KEY, source TEXT NOT NULL, path TEXT NOT NULL);");
    od.close();
    const oldHash = sha(fs.readFileSync(oldDb));
    const results = ["media-cleanup.ts", "media-backup.ts", "media-verify.ts"].map((s) => run(s, [], { DATABASE_PATH: oldDb, MEDIA_DIR: path.join(workDir, "old", "media") }));
    check(
      "непереведённая база: три скрипта отказывают (код 1), не мигрируют и не трогают файл базы",
      results.every((r) => r.status === 1 && /ещё не обновлена/.test(r.stderr)) && sha(fs.readFileSync(oldDb)) === oldHash && fs.readdirSync(path.dirname(oldDb)).length === 1,
      results.map((r) => r.stderr.slice(0, 80)).join(" | ")
    );
    const noDb = run("media-cleanup.ts", [], { DATABASE_PATH: path.join(workDir, "нет", "hotel.db") });
    check("нет файла базы — отказ, пустая база не создаётся", noDb.status === 1 && !fs.existsSync(path.join(workDir, "нет")));

    check("рабочая папка data/media не создана и не изменена", (fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет") === workingMediaBefore);
  } finally {
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}`);
  if (failures.length > 0) process.exit(1);
}

const workerRole = process.argv.find((a) => a.startsWith("--worker="));
(workerRole ? worker(workerRole.slice("--worker=".length)) : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
