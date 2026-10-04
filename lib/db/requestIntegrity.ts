import type Database from "better-sqlite3";
import { roomsWord } from "@/components/booking/formatting";

/**
 * Согласованность заявок из нескольких строк (задача 11).
 *
 * Строка bookings — один номер, заявка — группа строк с общим request_id. Поля заявки новый код
 * пишет во все строки сразу (функции уровня заявки, lib/requestWrites.ts) и читает из якоря —
 * строки с id = request_id. Разойтись строки могут только мимо этого слоя: после отката старый
 * код видит заявку из трёх номеров как три брони и может подтвердить, перенести или продлить
 * одну из них. При следующем запуске нового кода такая группа не должна молча читаться по якорю:
 * - разошлись статус, даты или срок удержания (или якоря нет вовсе) — «всё или ничего» для
 *   группы уже нарушено, поэтому каждая строка становится своей заявкой, а в заметку пишется,
 *   откуда она взялась;
 * - разошлись гость, контакты или заметка — выравниваются по якорю.
 *
 * Модуль вызывается из lib/db/migrate.ts при загрузке базы и потому не импортирует `@/lib/db`
 * (правило задачи 19, lib/db.ts): соединение передаётся параметром.
 */

export type RequestIssueKind = "no_anchor" | "strict" | "soft";

export interface RequestIssue {
  requestId: number;
  kind: RequestIssueKind;
  /** Какие поля разошлись; у no_anchor — пусто */
  fields: string[];
  rowIds: number[];
}

/** Строгие поля: по ним решается занятость и судьба всей заявки */
const STRICT_FIELDS: Record<string, string> = {
  status: "status",
  check_in: "check_in",
  check_out: "check_out",
  hold_until: "COALESCE(hold_until, '')",
};

/** Мягкие поля: читаются из якоря, остальные строки лишь повторяют их для старого кода */
const SOFT_FIELDS: Record<string, string> = {
  guest_name: "guest_name",
  contact: "contact",
  contact_email: "COALESCE(contact_email, '')",
  guest_id: "COALESCE(guest_id, -1)",
  internal_note: "internal_note",
};

interface GroupRow {
  request_id: number;
  ids: string;
  anchors: number;
  [field: string]: number | string;
}

/**
 * Все нарушения: группы без якоря, со строгим и с мягким расхождением. Плюс строки без номера
 * заявки — их бэкфилл при запуске заполняет всегда, поэтому здесь они означают, что запуск
 * нового кода эту базу ещё не видел.
 */
export function findRequestIntegrityIssues(db: Database.Database): { issues: RequestIssue[]; emptyRequestIds: number } {
  const fields = { ...STRICT_FIELDS, ...SOFT_FIELDS };
  const counts = Object.entries(fields)
    .map(([name, expr]) => `COUNT(DISTINCT ${expr}) AS d_${name}`)
    .join(", ");
  const diverged = Object.keys(fields)
    .map((name) => `d_${name} > 1`)
    .join(" OR ");

  const groups = db
    .prepare(
      `SELECT request_id, GROUP_CONCAT(id) AS ids, SUM(id = request_id) AS anchors, ${counts}
       FROM bookings WHERE request_id IS NOT NULL
       GROUP BY request_id
       HAVING anchors = 0 OR ${diverged}
       ORDER BY request_id`
    )
    .all() as GroupRow[];

  const issues = groups.map((group): RequestIssue => {
    const rowIds = group.ids
      .split(",")
      .map(Number)
      .sort((a, b) => a - b);
    const strict = Object.keys(STRICT_FIELDS).filter((name) => Number(group[`d_${name}`]) > 1);
    const soft = Object.keys(SOFT_FIELDS).filter((name) => Number(group[`d_${name}`]) > 1);
    if (group.anchors === 0) return { requestId: group.request_id, kind: "no_anchor", fields: [], rowIds };
    if (strict.length > 0) return { requestId: group.request_id, kind: "strict", fields: [...strict, ...soft], rowIds };
    return { requestId: group.request_id, kind: "soft", fields: soft, rowIds };
  });

  const { n } = db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE request_id IS NULL").get() as { n: number };
  return { issues, emptyRequestIds: n };
}

/** Строка заметки над прежним текстом персонала; прежний текст не теряется */
function withNoteLine(line: string, note: string): string {
  return note ? `${line}\n${note}` : line;
}

export interface RepairSummary {
  split: number;
  aligned: number;
}

/**
 * Разделить разошедшиеся группы и выровнять мягкие поля. Проверка — и до транзакции (дёшево,
 * при каждом запуске), и внутри неё: соединений бывает несколько (hot-reload, воркеры сборки),
 * и второе не должно дописывать заметку повторно. IMMEDIATE сразу берёт блокировку записи.
 */
export function repairRequestIntegrity(
  db: Database.Database,
  log: (message: string) => void = () => {}
): RepairSummary {
  const summary: RepairSummary = { split: 0, aligned: 0 };
  if (findRequestIntegrityIssues(db).issues.length === 0) return summary;

  db.transaction(() => {
    const { issues } = findRequestIntegrityIssues(db);
    const read = db.prepare("SELECT id, internal_note FROM bookings WHERE id = ?");
    const detach = db.prepare("UPDATE bookings SET request_id = id, internal_note = ? WHERE id = ?");
    const align = db.prepare(
      `UPDATE bookings SET
         guest_name = a.guest_name, contact = a.contact, contact_email = a.contact_email,
         guest_id = a.guest_id, internal_note = a.internal_note
       FROM (SELECT guest_name, contact, contact_email, guest_id, internal_note
             FROM bookings WHERE id = @requestId) AS a
       WHERE bookings.request_id = @requestId AND bookings.id <> @requestId`
    );

    for (const issue of issues) {
      if (issue.kind === "soft") {
        align.run({ requestId: issue.requestId });
        summary.aligned++;
        log(`заявка №${issue.requestId}: ${issue.fields.join(", ")} выровнены по первому номеру`);
        continue;
      }

      const total = issue.rowIds.length;
      issue.rowIds.forEach((id, index) => {
        const row = read.get(id) as { id: number; internal_note: string };
        const line =
          issue.kind === "no_anchor"
            ? `Была в заявке №${issue.requestId}, первая строка которой удалена`
            : `Была номером ${index + 1} из ${total} заявки №${issue.requestId}`;
        detach.run(withNoteLine(line, row.internal_note), id);
      });
      summary.split++;
      const why = issue.kind === "no_anchor" ? "нет первого номера" : `разошлись ${issue.fields.join(", ")}`;
      log(
        `заявка №${issue.requestId} (записи ${issue.rowIds.map((id) => `№${id}`).join(", ")}): ${why} — ` +
          "разделена на отдельные заявки, в заметке каждой — откуда она"
      );
    }
  }).immediate();

  return summary;
}

/** Строка заметки для отката: «Заявка №41 на 3 номера (№41, №42, №43): …» */
export function multiroomNoteLine(requestId: number, rowIds: number[]): string {
  return (
    `Заявка №${requestId} на ${rowIds.length} ${roomsWord(rowIds.length)} ` +
    `(${rowIds.map((id) => `№${id}`).join(", ")}): подтверждайте, отменяйте и меняйте их вместе`
  );
}

/**
 * Подготовка к откату на код без задачи 11 (`npm run db:mark-multiroom`). Старый код видит
 * заявку из трёх номеров как три брони; одинаковая строка в заметке каждой строки говорит
 * администратору, что это одна заявка. request_id не трогается: при повторной выкладке
 * согласованные группы снова одна заявка. Повторный запуск ничего не дублирует.
 */
export function markMultiroomRequests(db: Database.Database): { requests: number; rows: number } {
  return db
    .transaction(() => {
      const groups = db
        .prepare(
          `SELECT request_id, GROUP_CONCAT(id) AS ids FROM bookings
           WHERE request_id IS NOT NULL GROUP BY request_id HAVING COUNT(*) > 1 ORDER BY request_id`
        )
        .all() as { request_id: number; ids: string }[];
      const read = db.prepare("SELECT internal_note FROM bookings WHERE id = ?");
      const write = db.prepare("UPDATE bookings SET internal_note = ? WHERE id = ?");

      let requests = 0;
      let rows = 0;
      for (const group of groups) {
        const rowIds = group.ids
          .split(",")
          .map(Number)
          .sort((a, b) => a - b);
        const line = multiroomNoteLine(group.request_id, rowIds);
        let changed = false;
        for (const id of rowIds) {
          const { internal_note: note } = read.get(id) as { internal_note: string };
          if (note.split("\n").includes(line)) continue;
          write.run(withNoteLine(line, note), id);
          rows++;
          changed = true;
        }
        if (changed) requests++;
      }
      return { requests, rows };
    })
    .immediate();
}
