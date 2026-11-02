import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findRequestIntegrityIssues } from "@/lib/db/requestIntegrity";

/**
 * Проверка заявок из нескольких строк (задача 11) — на уровне функций, без сервера и писем.
 *
 *   npm run check:requests
 *
 * Строка bookings — один номер, заявка — группа строк с общим request_id. Проверяется:
 * 1. Согласованность заявок в копии базы — ДО загрузки lib/db (что нашлось бы при запуске) и
 *    после (что осталось после разделения при запуске: обязано быть пусто).
 * 2. На датах через 200 дней (внутри горизонта), в копии: триггер на сырой вставке; заявка из трёх номеров
 *    (общие поля, моменты, свои токены, суммы номеров = суммы одиночных расчётов); подсчёты по
 *    заявкам (список, новые, заезды, курсор нового, гости, история гостя, письма, строка → якорь);
 *    «всё или ничего» (номеров категории нужно больше, чем свободно; пара категорий); смена
 *    статуса всей заявкой и откат при разошедшейся строке; отказ подтверждения по занятости;
 *    продление всей заявки и откат; заметка; правка состава (убран номер 1, добавлен номер,
 *    пересчёт, перенос писем, запреты); разделение и выравнивание разошедшихся заявок;
 *    отметка для отката дважды.
 * 3. Наличие для страницы заявки (этап 2), на датах внутри горизонта гостя: `free` из
 *    GET /api/availability/stay совпадает с границей quoteRequest у каждой категории в продаже
 *    (`free` номеров проходят, `free + 1` — отказ с нехваткой в тех же числах), занятость по
 *    правилу удержания (истёкшая заявка не считается), нехватки нескольких категорий, снятая
 *    категория не показывается, отказы ручки по датам; предел номеров и взрослый в номере у
 *    гостя и их отсутствие у администратора; горизонт у гостя и администратора (создание и правка
 *    дат), правка заявки, принятой до правила, без смены выезда.
 * Любой провал — код 1.
 *
 * РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ. Источник — DATABASE_PATH или data/hotel.db, копия через
 * `backup()` во временную папку ОС, удаляется в конце (при провале остаётся для разбора).
 * Этой же командой проверяется база после репетиции отката: DATABASE_PATH=/путь/копия.db.
 */

const SOURCE = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-requests-check-"));
const COPY = path.join(WORK_DIR, "requests.db");

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
}

function describe(issues: ReturnType<typeof findRequestIntegrityIssues>["issues"]): string {
  return issues
    .map((i) => `№${i.requestId} ${i.kind}${i.fields.length ? ` (${i.fields.join(", ")})` : ""}: ${i.rowIds.join(",")}`)
    .join("; ");
}

async function main() {
  if (!fs.existsSync(SOURCE)) throw new Error(`Нет базы ${SOURCE}. Запустите сначала «npm run db:seed».`);
  const source = new Database(SOURCE, { readonly: true, fileMustExist: true });
  await source.backup(COPY);
  source.close();

  // ── 1. Согласованность до запуска ──────────────────────────────────────────
  console.log(`Копия базы: ${COPY}\n\nСогласованность заявок:`);
  const raw = new Database(COPY);
  const hasColumn = (raw.prepare("PRAGMA table_info(bookings)").all() as { name: string }[]).some(
    (c) => c.name === "request_id"
  );
  if (hasColumn) {
    const before = findRequestIntegrityIssues(raw);
    console.log(
      `  до запуска: нарушений ${before.issues.length}${before.issues.length ? ` — ${describe(before.issues)}` : ""}, ` +
        `строк без номера заявки ${before.emptyRequestIds}`
    );
  } else {
    console.log("  до запуска: в базе ещё нет request_id — её откроет миграция задачи 11");
  }
  raw.close();

  process.env.DATABASE_PATH = COPY;
  // Модули базы — только после подмены пути: при загрузке lib/db открывает соединение и
  // выполняет миграции, в том числе разделение разошедшихся заявок
  const { db } = await import("@/lib/db");
  const bookings = await import("@/lib/db/bookings");
  const { findGuestEmails, logGuestEmail } = await import("@/lib/db/guestEmails");
  const { getGuestById } = await import("@/lib/db/guests");
  const { createRequest, transitionRequest, updateRequest } = await import("@/lib/requestWrites");
  const { extendRequestHold } = await import("@/lib/holdExtension");
  const { quoteRequest, quoteStay, requestShortages } = await import("@/lib/bookingQuote");
  const { parseAdminRequestCreate, parseBookingPatch, parseGuestRequest } = await import("@/lib/validation");
  const { bookingWindow } = await import("@/lib/availability");
  const { siteConfig } = await import("@/config/site.config");
  // Ручка наличия страницы заявки (задача 11, этап 2) — её обработчик целиком, без сервера
  const { GET: stayAvailabilityGET } = await import("@/app/api/availability/stay/route");
  const { NextRequest } = await import("next/server");
  const { markMultiroomRequests, multiroomNoteLine, repairRequestIntegrity } = await import("@/lib/db/requestIntegrity");
  const { hotelToday, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
  const { getActiveRooms } = await import("@/lib/rooms");
  const { requestEditVersion } = await import("@/lib/requestEditVersion");
  // Снимать с продажи — только писателями задачи 20: сайт читает room_categories и services,
  // а зеркало room_overrides держит lib/db/rooms.ts
  const { setRoomCategorySale } = await import("@/lib/db/rooms");
  const { updateService } = await import("@/lib/db/services");

  try {
    const after = findRequestIntegrityIssues(db);
    check(
      "после запуска нарушений нет",
      after.issues.length === 0 && after.emptyRequestIds === 0,
      `${describe(after.issues)}; без номера ${after.emptyRequestIds}`
    );

    // ── 2. Сценарии ────────────────────────────────────────────────────────────
    const rooms = [...getActiveRooms()].sort((a, b) => b.unitsCount - a.unitsCount);
    const A = rooms[0];
    const B = rooms[1];
    if (!A || !B || A.unitsCount < 2) {
      throw new Error("Нужны две категории в продаже, в одной не меньше двух номеров.");
    }
    console.log(`\nКатегории: A = ${A.id} (${A.unitsCount} ном.), B = ${B.id} (${B.unitsCount} ном.)\n`);

    const now = new Date();
    const today = hotelToday(now);
    // Внутри горизонта бронирования: правка дат проверяет его и у администратора (задача 11)
    const BASE = shiftDays(today, 200);
    let windowIndex = 0;
    /** Окно в две ночи — своё у каждого сценария */
    const nextWindow = () => {
      const checkIn = shiftDays(BASE, windowIndex++ * 4);
      return { checkIn, checkOut: shiftDays(checkIn, 2) };
    };
    // Окна очищаются от записей базы: в копии могут быть настоящие брони на эти даты
    const lastDay = shiftDays(BASE, 40 * 4);
    db.prepare(
      "DELETE FROM guest_emails WHERE booking_id IN (SELECT id FROM bookings WHERE check_in < ? AND check_out > ?)"
    ).run(lastDay, BASE);
    db.prepare("DELETE FROM bookings WHERE check_in < ? AND check_out > ?").run(lastDay, BASE);

    const activeHold = toSqliteTimestamp(new Date(now.getTime() + 86_400_000));
    let phone = 0;
    const contact = () => `+7 900 000 03 ${String(++phone).padStart(2, "0")}`;
    const room = (roomId: string, guests = 1) => ({ roomId, guests, children: null, upsellIds: [] as string[] });

    type Status = "pending" | "confirmed" | "checked_in";
    function create(w: { checkIn: string; checkOut: string }, list: ReturnType<typeof room>[], status: Status = "pending", name = "Проверка заявок") {
      return createRequest(
        {
          ...w,
          rooms: list,
          guestName: name,
          contact: contact(),
          status,
          source: "admin",
          internalNote: "",
          holdUntil: status === "pending" ? activeHold : null,
        },
        { now }
      );
    }
    function mustCreate(...args: Parameters<typeof create>) {
      const result = create(...args);
      if (!result.ok) throw new Error(`Подготовка: заявка не создана (${result.error})`);
      return result.booking;
    }
    const rowsOf = (requestId: number) => bookings.getRequestRows(requestId);
    /** Отпечаток заявки, как его берёт только что открытая форма (задача 11, этап 3) */
    const version = (requestId: number) => {
      const rows = rowsOf(requestId);
      return requestEditVersion(rows[0], rows);
    };
    const fill = (w: { checkIn: string; checkOut: string }, roomId: string, count: number) => {
      for (let i = 0; i < count; i++) mustCreate(w, [room(roomId)], "confirmed", "Проверка заявок: занято");
    };
    const rowsInWindow = (w: { checkIn: string }) =>
      (db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE check_in = ?").get(w.checkIn) as { n: number }).n;

    console.log("Триггер и создание:");
    {
      const w = nextWindow();
      const inserted = db
        .prepare(
          `INSERT INTO bookings (room_id, check_in, check_out, guests, guest_name, contact, total_price, status)
           VALUES (?, ?, ?, 1, 'Проверка заявок: сырая вставка', '+7 900 000 03 99', 1, 'cancelled')`
        )
        .run(A.id, w.checkIn, w.checkOut);
      const id = Number(inserted.lastInsertRowid);
      check("сырая вставка без request_id получает request_id = id", bookings.resolveRequestId(id) === id);
    }

    const baseline = {
      total: bookings.findBookings({}, { limit: 1, offset: 0 }).total,
      pending: bookings.findBookings({ statuses: ["pending"] }, { limit: 1, offset: 0 }).total,
    };
    const w1 = nextWindow();
    const dashboardBefore = bookings.getDashboardCounts(w1.checkIn, now);
    const r1 = mustCreate(w1, [room(A.id, 2), room(A.id, 1), room(B.id, 2)]);
    const rows1 = rowsOf(r1.id);
    {
      check("три строки, номер заявки — id первой", rows1.length === 3 && rows1.every((r) => r.requestId === r1.id) && r1.requestId === r1.id);
      const common = (r: (typeof rows1)[number]) =>
        JSON.stringify([r.checkIn, r.checkOut, r.status, r.holdUntil, r.createdAt, r.confirmedAt, r.guestName, r.contact, r.guestId, r.internalNote, r.source]);
      check("поля заявки одинаковы во всех строках, моменты — один", rows1.every((r) => common(r) === common(rows1[0])));
      check("у каждой строки свой токен", new Set(rows1.map((r) => r.guestToken)).size === 3);
      const single = rows1.map((r) => {
        const q = quoteStay({ roomId: r.roomId, checkIn: r.checkIn, checkOut: r.checkOut, guests: r.guests, upsellIds: [] }, { excludeRequestId: r1.id, now });
        return q.ok ? q.totalPrice : NaN;
      });
      check(
        "сумма номера = одиночный расчёт, сумма заявки = сумма номеров",
        rows1.every((r, i) => r.totalPrice === single[i]),
        `${rows1.map((r) => r.totalPrice).join("+")} против ${single.join("+")}`
      );
    }

    console.log("\nПодсчёты по заявкам:");
    {
      const total = bookings.findBookings({}, { limit: 1, offset: 0 }).total;
      const pending = bookings.findBookings({ statuses: ["pending"] }, { limit: 1, offset: 0 }).total;
      check("список: заявка на три номера — одна строка", total === baseline.total + 1, `${baseline.total} → ${total}`);
      check("фильтр «Новая заявка» — одна заявка", pending === baseline.pending + 1, `${baseline.pending} → ${pending}`);
      const byPhone = bookings.findBookings({ query: r1.contact }, { limit: 10, offset: 0 });
      check("поиск по телефону — одна строка, это якорь", byPhone.total === 1 && byPhone.bookings[0]?.id === r1.id);
      const dashboard = bookings.getDashboardCounts(w1.checkIn, now);
      check("«Новых заявок» +1", dashboard.newRequests === dashboardBefore.newRequests + 1);
      check(
        "«Свободно номеров» считает номера: A −2, B −1",
        (dashboard.occupiedByRoom[A.id] ?? 0) === (dashboardBefore.occupiedByRoom[A.id] ?? 0) + 2 &&
          (dashboard.occupiedByRoom[B.id] ?? 0) === (dashboardBefore.occupiedByRoom[B.id] ?? 0) + 1
      );
      check("курсор нового — номер заявки", bookings.latestPendingId() === r1.id);
      const recent = bookings.recentPendingSummaries(20).map((r) => r.id);
      check("уведомление: заявка одна, вторых строк нет", recent.includes(r1.id) && !recent.includes(rows1[1].id) && !recent.includes(rows1[2].id));
      const guest = getGuestById(r1.guestId!, today);
      check("у гостя «Обращений» 1, не 3", guest?.bookingsCount === 1, `${guest?.bookingsCount}`);
      check("история гостя — одна заявка", bookings.findBookingsByGuest(r1.guestId!).length === 1);
      check("строка → якорь для карточки", rows1.every((r) => bookings.resolveRequestId(r.id) === r1.id));
      logGuestEmail({ bookingId: rows1[2].id, kind: "received", outcome: "demo", address: "check@example.com" });
      logGuestEmail({ bookingId: r1.id, kind: "received", outcome: "demo", address: "check@example.com" });
      check("письма заявки — со всех её строк", findGuestEmails(r1.id).length === 2);

      const confirmed = transitionRequest(rows1[1].id, "confirmed", { today, now });
      const after = rowsOf(r1.id);
      check(
        "подтверждение по id второй строки — вся заявка, один момент",
        confirmed.ok && after.every((r) => r.status === "confirmed" && r.confirmedAt === after[0].confirmedAt && r.confirmedAt !== null)
      );
      const arrivals = bookings.getDashboardCounts(w1.checkIn, now).arrivals;
      check("«Заезды сегодня» — одна заявка", arrivals === dashboardBefore.arrivals + 1, `${dashboardBefore.arrivals} → ${arrivals}`);
      const again = transitionRequest(r1.id, "confirmed", { today, now });
      check("повторное подтверждение — отказ not_allowed", !again.ok && again.error === "not_allowed");
    }

    console.log("\n«Всё или ничего»:");
    {
      const w = nextWindow();
      fill(w, A.id, A.unitsCount - 1);
      const rowsBefore = rowsInWindow(w);
      const two = create(w, [room(A.id), room(A.id)]);
      check(
        "два номера A при одном свободном — отказ, называет категорию",
        !two.ok && two.error === "unavailable" && two.roomId === A.id && two.need === 2 && two.free === 1,
        JSON.stringify(two.ok ? "ok" : two)
      );
      check("ничего не записано", rowsInWindow(w) === rowsBefore);
      const one = create(w, [room(A.id)]);
      check("один номер A на тот же последний — принят", one.ok);

      const pair = create(w, [room(B.id), room(A.id)]);
      check(
        "B свободна, A занята — отказ всей заявке по A (номер 2)",
        !pair.ok && pair.error === "unavailable" && pair.roomId === A.id && pair.roomIndex === 1,
        JSON.stringify(pair.ok ? "ok" : pair)
      );
      check("B не записана", rowsInWindow(w) === rowsBefore + 1);

      const w2 = nextWindow();
      const all = create(w2, Array.from({ length: A.unitsCount }, () => room(A.id)));
      check(`все ${A.unitsCount} номеров A одной заявкой — приняты`, all.ok);
      const w3 = nextWindow();
      const tooMany = create(w3, Array.from({ length: A.unitsCount + 1 }, () => room(A.id)));
      check(`${A.unitsCount + 1} номеров A — отказ`, !tooMany.ok && tooMany.error === "unavailable");
      const capacity = create(w3, [room(A.id), room(B.id, B.capacity + 1)]);
      check(
        "гостей больше вместимости во втором номере — too_many_guests с его индексом",
        !capacity.ok && capacity.error === "too_many_guests" && capacity.roomIndex === 1
      );
    }

    console.log("\nСтатус заявки целиком:");
    {
      const w = nextWindow();
      const r = mustCreate(w, [room(A.id), room(B.id)]);
      const [anchor, second] = rowsOf(r.id);
      db.prepare("UPDATE bookings SET status = 'confirmed' WHERE id = ?").run(second.id);
      const declined = transitionRequest(anchor.id, "declined", { today, now });
      check("строки разошлись — отказ status_changed", !declined.ok && declined.error === "status_changed");
      check("и откат: первая строка осталась «Новой»", rowsOf(r.id)[0].status === "pending");
      db.prepare("UPDATE bookings SET status = 'pending' WHERE id = ?").run(second.id);

      const cancelled = transitionRequest(second.id, "cancelled", { today, now });
      const after = rowsOf(r.id);
      check(
        "«Гость отказался» — все строки, closed_from = pending",
        cancelled.ok && after.every((row) => row.status === "cancelled" && row.closedFrom === "pending" && row.closedAt === after[0].closedAt)
      );

      const w2 = nextWindow();
      const expired = mustCreate(w2, [room(A.id), room(A.id)]);
      db.prepare("UPDATE bookings SET hold_until = '2000-01-01 00:00:00' WHERE request_id = ?").run(expired.id);
      fill(w2, A.id, A.unitsCount - 1);
      const taken = transitionRequest(expired.id, "confirmed", { today, now });
      check("истёкшая заявка на 2 номера при одном свободном — room_taken", !taken.ok && taken.error === "room_taken");
      check("статус не изменился", rowsOf(expired.id).every((row) => row.status === "pending"));
    }

    console.log("\nПродление удержания:");
    {
      const w = nextWindow();
      const r = mustCreate(w, [room(A.id), room(B.id)]);
      const until = new Date(now.getTime() + 2 * 86_400_000);
      const second = rowsOf(r.id)[1];
      const extended = extendRequestHold(second.id, { expectedHoldUntil: r.holdUntil, until, now });
      const after = rowsOf(r.id);
      check(
        "продление по id второй строки — срок и история во всех строках",
        extended.ok &&
          after.every((row) => row.holdUntil === toSqliteTimestamp(until) && row.holdExtensions.length === 1) &&
          JSON.stringify(after[0].holdExtensions) === JSON.stringify(after[1].holdExtensions)
      );
      db.prepare("UPDATE bookings SET hold_until = '2099-01-01 00:00:00' WHERE id = ?").run(second.id);
      const later = new Date(now.getTime() + 3 * 86_400_000);
      const diverged = extendRequestHold(r.id, { expectedHoldUntil: after[0].holdUntil, until: later, now });
      check("срок второй строки разошёлся — отказ status_changed", !diverged.ok && diverged.error === "status_changed");
      check("и откат: срок первой строки прежний", rowsOf(r.id)[0].holdUntil === toSqliteTimestamp(until));
      db.prepare("UPDATE bookings SET hold_until = ? WHERE id = ?").run(toSqliteTimestamp(until), second.id);

      bookings.updateRequestNote(r.id, "Заметка заявки", now);
      check("заметка — во всех строках", rowsOf(r.id).every((row) => row.internalNote === "Заметка заявки"));
    }

    console.log("\nПравка состава:");
    {
      const w = nextWindow();
      const r = mustCreate(w, [room(A.id, 2), room(B.id, 1), room(A.id, 1)]);
      const [row1, row2, row3] = rowsOf(r.id);
      logGuestEmail({ bookingId: row3.id, kind: "received", outcome: "demo", address: "check@example.com" });
      const edit = (list: (ReturnType<typeof room> & { rowId?: number })[], dates = w) => ({
        ...dates,
        guestName: r.guestName,
        contact: r.contact,
        contactEmail: r.contactEmail,
        rooms: list,
      });

      const one = updateRequest(r.id, edit([{ ...room(A.id, 2), rowId: row1.id }]), { today, now, singleRoomOnly: true });
      check("ручка этапа 1 не правит заявку из нескольких номеров", !one.ok && one.error === "multiroom_edit_unavailable");

      const removed = updateRequest(r.id, edit([{ ...room(B.id, 1), rowId: row2.id }, { ...room(A.id, 1), rowId: row3.id }]), { today, now, expectedVersion: version(r.id) });
      const afterRemove = rowsOf(r.id);
      check(
        "убран номер 1: якорь цел и получил номер 2 с его суммой, третья строка удалена",
        removed.ok &&
          afterRemove.length === 2 &&
          afterRemove[0].id === r.id &&
          afterRemove[0].roomId === B.id &&
          afterRemove[0].totalPrice === row2.totalPrice &&
          afterRemove[1].id === row2.id &&
          afterRemove[1].totalPrice === row3.totalPrice &&
          bookings.resolveRequestId(row3.id) === undefined
      );
      const emails = findGuestEmails(r.id);
      check("письма удалённой строки перенесены на якорь", emails.length === 1 && emails[0].bookingId === r.id);

      const added = updateRequest(
        r.id,
        edit([{ ...room(B.id, 1), rowId: r.id }, { ...room(A.id, 1), rowId: row2.id }, room(A.id, 2)]),
        { today, now, expectedVersion: version(r.id) }
      );
      const afterAdd = rowsOf(r.id);
      const newRow = afterAdd[2];
      const expected = quoteStay({ roomId: A.id, checkIn: w.checkIn, checkOut: w.checkOut, guests: 2, upsellIds: [] }, { now });
      check(
        "добавлен номер: поля заявки якоря, сумма по текущим ценам",
        added.ok &&
          afterAdd.length === 3 &&
          newRow.status === afterAdd[0].status &&
          newRow.holdUntil === afterAdd[0].holdUntil &&
          newRow.createdAt === afterAdd[0].createdAt &&
          newRow.requestId === r.id &&
          expected.ok &&
          newRow.totalPrice === expected.totalPrice
      );

      const moved = nextWindow();
      const redated = updateRequest(
        r.id,
        edit(afterAdd.map((row) => ({ ...room(row.roomId, row.guests), rowId: row.id })), { ...moved, checkOut: shiftDays(moved.checkIn, 3) }),
        { today, now, expectedVersion: version(r.id) }
      );
      const afterDates = rowsOf(r.id);
      const repriced = afterDates.map((row) => {
        const q = quoteStay({ roomId: row.roomId, checkIn: row.checkIn, checkOut: row.checkOut, guests: row.guests, upsellIds: [] }, { excludeRequestId: r.id, now });
        return q.ok ? q.totalPrice : NaN;
      });
      check(
        "смена дат — все номера по текущим ценам, даты во всех строках",
        redated.ok && afterDates.every((row, i) => row.checkIn === moved.checkIn && row.totalPrice === repriced[i])
      );

      db.prepare("UPDATE bookings SET status = 'checked_in' WHERE request_id = ?").run(r.id);
      const locked = updateRequest(r.id, edit([{ ...room(B.id, 1), rowId: r.id }], { checkIn: afterDates[0].checkIn, checkOut: afterDates[0].checkOut }), { today, now, expectedVersion: version(r.id) });
      check("после заезда номера не убираются — rooms_locked", !locked.ok && locked.error === "rooms_locked");
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE request_id = ?").run(r.id);
    }

    console.log("\nЗанятость при подтверждении и продлении — независимо от прочих проверок (этап 3):");
    {
      const EXPIRED = "2000-01-01 00:00:00";
      const until = new Date(now.getTime() + 2 * 86_400_000);
      /** Освободить один номер категории в окне: отменить одну бронь-заполнитель */
      const freeOne = (w: { checkIn: string }, roomId: string) =>
        db
          .prepare(
            `UPDATE bookings SET status = 'cancelled' WHERE id = (
               SELECT id FROM bookings WHERE check_in = ? AND room_id = ? AND guest_name = 'Проверка заявок: занято'
               AND status = 'confirmed' LIMIT 1)`
          )
          .run(w.checkIn, roomId);

      // Вместимость уменьшили в данных после приёма заявки — в строке гостей больше, чем
      // вмещает категория. Раньше проверка останавливалась на вместимости и занятость не смотрела
      const w = nextWindow();
      const over = mustCreate(w, [room(B.id), room(A.id)]);
      db.prepare("UPDATE bookings SET hold_until = ? WHERE request_id = ?").run(EXPIRED, over.id);
      db.prepare("UPDATE bookings SET guests = ? WHERE id = ?").run(B.capacity + 1, over.id);
      fill(w, B.id, B.unitsCount);
      const confirmOver = transitionRequest(over.id, "confirmed", { today, now });
      check(
        "гостей больше вместимости, категория занята — подтверждение room_taken, нужно 1, свободно 0",
        !confirmOver.ok &&
          confirmOver.error === "room_taken" &&
          JSON.stringify(confirmOver.shortages) === JSON.stringify([{ roomId: B.id, need: 1, free: 0 }])
      );
      const extendOver = extendRequestHold(over.id, { expectedHoldUntil: EXPIRED, until, now });
      check(
        "то же — продление room_taken с той же нехваткой",
        !extendOver.ok && extendOver.error === "room_taken" && extendOver.shortages?.[0]?.roomId === B.id
      );
      check("статус и срок не изменились", rowsOf(over.id).every((row) => row.status === "pending" && row.holdUntil === EXPIRED));
      freeOne(w, B.id);
      const extendFree = extendRequestHold(over.id, { expectedHoldUntil: EXPIRED, until, now });
      check("номер освободился — продление проходит (вместимость продлению не мешает)", extendFree.ok);
      const confirmFree = transitionRequest(over.id, "confirmed", { today, now });
      check("и подтверждение проходит", confirmFree.ok && rowsOf(over.id).every((row) => row.status === "confirmed"));

      // Услугу удалили после приёма заявки — тот же класс: занятость проверяется всё равно
      const w2 = nextWindow();
      const ghost = bookings.insertRequestRows(
        { ...w2, guestName: "Проверка заявок", contact: contact(), status: "pending", source: "admin", holdUntil: EXPIRED },
        [{ roomId: B.id, guests: 1, children: 0, upsellIds: ["udalennaya-usluga"], totalPrice: 1 }],
        now
      );
      fill(w2, B.id, B.unitsCount);
      const confirmGhost = transitionRequest(ghost.id, "confirmed", { today, now });
      check("удалённая услуга, категория занята — подтверждение room_taken", !confirmGhost.ok && confirmGhost.error === "room_taken");

      // Нехватка в двух категориях сразу — отказ называет обе, по порядку появления в заявке
      const w3 = nextWindow();
      const both = mustCreate(w3, [room(A.id), room(B.id), room(A.id)]);
      db.prepare("UPDATE bookings SET hold_until = ? WHERE request_id = ?").run(EXPIRED, both.id);
      fill(w3, A.id, A.unitsCount - 1);
      fill(w3, B.id, B.unitsCount);
      const confirmBoth = transitionRequest(both.id, "confirmed", { today, now });
      check(
        "не хватает двух категорий — названы обе: A нужно 2, свободен 1; B нужно 1, свободно 0",
        !confirmBoth.ok &&
          JSON.stringify(confirmBoth.shortages) ===
            JSON.stringify([
              { roomId: A.id, need: 2, free: 1 },
              { roomId: B.id, need: 1, free: 0 },
            ])
      );
      const direct = requestShortages({ ...w3, rooms: rowsOf(both.id) }, { excludeRequestId: both.id, now });
      check("requestShortages отдаёт то же", JSON.stringify(direct) === JSON.stringify(confirmBoth.ok ? [] : confirmBoth.shortages));
      const created = create(w3, [room(A.id), room(A.id), room(B.id)]);
      check(
        "создание при нехватке — unavailable, все нехватки, номер 1 — первая категория",
        !created.ok &&
          created.error === "unavailable" &&
          created.roomIndex === 0 &&
          created.shortages?.length === 2
      );
    }

    console.log("\nПравка по строкам заявки (rowId, этап 3):");
    {
      const w = nextWindow();
      const r = mustCreate(w, [room(A.id, 1), room(B.id, 1), room(A.id, 2)]);
      const [row1, row2, row3] = rowsOf(r.id);
      const edit = (list: (ReturnType<typeof room> & { rowId?: number })[], dates: { checkIn: string; checkOut: string } = w) => ({
        ...dates,
        guestName: r.guestName,
        contact: r.contact,
        contactEmail: r.contactEmail,
        rooms: list,
      });
      const as = (row: typeof row1) => ({ ...room(row.roomId, row.guests), upsellIds: row.upsellIds, rowId: row.id });

      const reordered = updateRequest(r.id, edit([as(row3), as(row1), as(row2)]), { today, now, expectedVersion: version(r.id) });
      const afterReorder = rowsOf(r.id);
      check(
        "перестановка без изменений — суммы номеров переехали вместе с номерами",
        reordered.ok &&
          afterReorder.length === 3 &&
          afterReorder[0].id === r.id &&
          afterReorder.map((row) => `${row.roomId}:${row.guests}:${row.totalPrice}`).join() ===
            [row3, row1, row2].map((row) => `${row.roomId}:${row.guests}:${row.totalPrice}`).join()
      );

      const [n1, , n3] = afterReorder;
      const middle = updateRequest(r.id, edit([as(n1), as(n3)]), { today, now, expectedVersion: version(r.id) });
      const afterMiddle = rowsOf(r.id);
      check(
        "убран средний номер — остались первый и третий со своими суммами",
        middle.ok &&
          afterMiddle.length === 2 &&
          afterMiddle[0].roomId === n1.roomId &&
          afterMiddle[0].totalPrice === n1.totalPrice &&
          afterMiddle[1].roomId === n3.roomId &&
          afterMiddle[1].totalPrice === n3.totalPrice
      );

      const dup = parseBookingPatch({
        type: "details",
        ...w,
        guestName: "Проверка",
        contact: "+7 900 000 03 99",
        expectedVersion: version(r.id),
        rooms: [
          { rowId: afterMiddle[0].id, roomId: A.id, adults: 1, children: 0, upsellIds: [] },
          { rowId: afterMiddle[0].id, roomId: A.id, adults: 1, children: 0, upsellIds: [] },
        ],
      });
      check(
        "одна строка дважды в теле правки — отказ разбора",
        !dup.success && dup.error.issues.some((issue) => issue.message === "Номер заявки указан дважды")
      );
      const unknownChildren = parseBookingPatch({
        type: "details",
        ...w,
        guestName: "Проверка",
        contact: "+7 900 000 03 99",
        expectedVersion: version(r.id),
        rooms: [{ rowId: afterMiddle[0].id, roomId: A.id, adults: 2, children: null, upsellIds: [] }],
      });
      check(
        "«дети не записаны» (null) в правке принимается и остаётся null",
        unknownChildren.success && unknownChildren.data.type === "details" && unknownChildren.data.edit.rooms[0].children === null
      );

      // После заезда — те же строки: замена номера другим при том же числе номеров — отказ
      db.prepare("UPDATE bookings SET status = 'checked_in' WHERE request_id = ?").run(r.id);
      const [c1] = afterMiddle;
      const swapped = updateRequest(r.id, edit([as(c1), room(B.id, 1)]), { today, now, expectedVersion: version(r.id) });
      check("после заезда номер нельзя заменить другим при том же числе — rooms_locked", !swapped.ok && swapped.error === "rooms_locked");
      const regrouped = updateRequest(r.id, edit([as(c1), { ...as(afterMiddle[1]), guests: 1 }]), { today, now, expectedVersion: version(r.id) });
      check("после заезда гостей у того же номера менять можно", regrouped.ok && rowsOf(r.id)[1].guests === 1);
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE request_id = ?").run(r.id);
    }

    console.log("\nПравка: «в продаже» — только у добавленного (этап 3):");
    {
      const w = nextWindow();
      const serviceId = (db.prepare("SELECT id FROM services WHERE is_active = 1 ORDER BY sort_order LIMIT 1").get() as { id: string } | undefined)?.id;
      if (!serviceId) throw new Error("Подготовка: нет услуги в продаже");
      const r = mustCreate(w, [{ ...room(A.id), upsellIds: [serviceId] }, room(B.id)]);
      const [row1, row2] = rowsOf(r.id);
      const edit = (list: (ReturnType<typeof room> & { rowId?: number })[], dates: { checkIn: string; checkOut: string } = w) => ({
        ...dates,
        guestName: r.guestName,
        contact: r.contact,
        contactEmail: r.contactEmail,
        rooms: list,
      });
      const as = (row: typeof row1) => ({ ...room(row.roomId, row.guests), upsellIds: row.upsellIds, rowId: row.id });
      if (setRoomCategorySale(B.id, false) !== "ok") throw new Error(`Подготовка: не снять с продажи ${B.id}`);
      if (!updateService(serviceId, { isActive: false }).ok) throw new Error(`Подготовка: не снять услугу ${serviceId}`);
      try {
        const moved = nextWindow();
        const redated = updateRequest(r.id, edit([as(row1), as(row2)], moved), { today, now, expectedVersion: version(r.id) });
        check("снятые прежние категория и услуга не мешают правке дат", redated.ok);
        const [k1, k2] = rowsOf(r.id);
        const addedRoom = updateRequest(r.id, edit([as(k1), as(k2), room(B.id)], moved), { today, now, expectedVersion: version(r.id) });
        check(
          "добавленный номер в снятой категории — room_inactive, номер 3",
          !addedRoom.ok && addedRoom.error === "room_inactive" && addedRoom.roomIndex === 2
        );
        const switched = updateRequest(r.id, edit([{ ...as(k1), roomId: B.id, upsellIds: [] }, as(k2)], moved), { today, now, expectedVersion: version(r.id) });
        check("смена категории на снятую — room_inactive", !switched.ok && switched.error === "room_inactive" && switched.roomIndex === 0);
        const addedService = updateRequest(r.id, edit([as(k1), { ...as(k2), upsellIds: [serviceId] }], moved), { today, now, expectedVersion: version(r.id) });
        check(
          "добавленная снятая услуга — service_inactive, номер 2",
          !addedService.ok && addedService.error === "service_inactive" && addedService.roomIndex === 1
        );
      } finally {
        setRoomCategorySale(B.id, true);
        updateService(serviceId, { isActive: true });
        db.prepare("UPDATE bookings SET status = 'cancelled' WHERE request_id = ?").run(r.id);
      }
    }

    console.log("\nУстаревшая форма (этап 3): отпечаток заявки при правке:");
    {
      const serviceId = (db.prepare("SELECT id FROM services WHERE is_active = 1 ORDER BY sort_order LIMIT 1").get() as { id: string } | undefined)?.id;
      if (!serviceId) throw new Error("Подготовка: нет услуги в продаже");
      type Row = ReturnType<typeof rowsOf>[number];
      /** Всё, что форма способна перезаписать, плюс суммы, — чтобы видеть «ничего не записано» */
      const COLUMNS = [
        "id", "checkIn", "checkOut", "guestName", "contact", "contactEmail",
        "roomId", "guests", "children", "upsellIds", "totalPrice",
      ] as const;
      type Column = (typeof COLUMNS)[number];
      const rowsState = (id: number) =>
        rowsOf(id).map((row) => [
          row.id, row.checkIn, row.checkOut, row.guestName, row.contact, row.contactEmail,
          row.roomId, row.guests, row.children, [...row.upsellIds].sort(), row.totalPrice,
        ]);
      const state = (id: number) => JSON.stringify(rowsState(id));
      /** Какие поля строк отличаются между двумя состояниями (число строк то же) */
      const changedColumns = (before: ReturnType<typeof rowsState>, after: ReturnType<typeof rowsState>) =>
        new Set(
          COLUMNS.filter((_, c) => before.some((row, i) => JSON.stringify(row[c]) !== JSON.stringify(after[i]?.[c])))
        );
      const as = (row: Row) => ({ roomId: row.roomId, guests: row.guests, children: row.children, upsellIds: row.upsellIds, rowId: row.id });
      type Fields = { checkIn: string; checkOut: string; guestName: string; contact: string; contactEmail: string | null };
      const fieldsOf = (row: Row): Fields => ({
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        guestName: row.guestName,
        contact: row.contact,
        contactEmail: row.contactEmail ?? null,
      });
      /** Форма, открытая сейчас: её поля, номера и отпечаток */
      const openForm = (id: number) => {
        const rows = rowsOf(id);
        return { fields: fieldsOf(rows[0]), rooms: rows.map(as), expectedVersion: version(id) };
      };
      type Form = ReturnType<typeof openForm>;
      /** Сохранить форму: поля и номера — как в форме, с правками поверх */
      type EditedRoom = { roomId: string; guests: number; children: number | null; upsellIds: string[]; rowId?: number };
      const save = (id: number, form: Form, patch: Partial<Fields> = {}, rooms: EditedRoom[] = form.rooms) =>
        updateRequest(id, { ...form.fields, ...patch, rooms }, { today, now, expectedVersion: form.expectedVersion });
      const mustSave = (label: string, ...args: Parameters<typeof save>) => {
        const result = save(...args);
        if (!result.ok) throw new Error(`Подготовка: ${label} не сохранено (${result.error})`);
      };

      const w = nextWindow();
      const r = mustCreate(w, [room(A.id, 2), room(B.id, 1)]);

      // 1. A видит [r1, r2], B убирает r2, A сохраняет своё — номер не возвращается
      {
        const a = openForm(r.id);
        const b = openForm(r.id);
        mustSave("B убирает номер 2", r.id, b, {}, [b.rooms[0]]);
        const afterB = state(r.id);
        const result = save(r.id, a, { guestName: "Проверка заявок: A" });
        check(
          "B убрала номер 2, A сохраняет прежнюю форму — edit_conflict, номер не вернулся, ничего не записано",
          !result.ok && result.error === "edit_conflict" && state(r.id) === afterB && rowsOf(r.id).length === 1
        );
      }

      // 2. B добавляет номер, A сохраняет своё — добавленный номер на месте
      {
        const a = openForm(r.id);
        const b = openForm(r.id);
        mustSave("B добавляет номер", r.id, b, {}, [...b.rooms, { ...room(B.id, 1), children: 0 }]);
        const afterB = state(r.id);
        const result = save(r.id, a, { guestName: "Проверка заявок: A" });
        check(
          "B добавила номер, A сохраняет прежнюю форму — edit_conflict, добавленный номер на месте",
          !result.ok && result.error === "edit_conflict" && state(r.id) === afterB && rowsOf(r.id).length === 2
        );
      }

      // 3. Каждое поле, которое форма перезаписывает, — в отпечатке: B меняет одно, A получает отказ
      // Правка B меняет ровно одно поле отпечатка (сумма номера может пересчитаться вслед за
      // категорией, гостями, услугами или датами) — это проверяется, чтобы случай ловил именно
      // своё поле: убери его из отпечатка — упадёт именно он
      const mutations: [string, Column, (b: Form) => Parameters<typeof save>][] = [
        ["категорию номера 2", "roomId", (b) => [r.id, b, {}, [b.rooms[0], { ...b.rooms[1], roomId: b.rooms[1].roomId === A.id ? B.id : A.id }]]],
        ["взрослых номера 1", "guests", (b) => [r.id, b, {}, [{ ...b.rooms[0], guests: b.rooms[0].guests === 1 ? 2 : 1 }, b.rooms[1]]]],
        ["детей номера 1 (гостей столько же)", "children", (b) => [r.id, b, {}, [{ ...b.rooms[0], children: b.rooms[0].children === 1 ? 0 : 1 }, b.rooms[1]]]],
        ["услуги номера 2", "upsellIds", (b) => [r.id, b, {}, [b.rooms[0], { ...b.rooms[1], upsellIds: b.rooms[1].upsellIds.length ? [] : [serviceId] }]]],
        ["даты", "checkOut", (b) => [r.id, b, { checkOut: shiftDays(b.fields.checkOut, b.fields.checkOut === w.checkOut ? 1 : -1) }]],
        ["имя гостя", "guestName", (b) => [r.id, b, { guestName: `${b.fields.guestName} (B)` }]],
        ["телефон", "contact", (b) => [r.id, b, { contact: contact() }]],
        ["почту", "contactEmail", (b) => [r.id, b, { contactEmail: b.fields.contactEmail ? null : "check@example.com" }]],
      ];
      for (const [label, column, change] of mutations) {
        const a = openForm(r.id);
        const b = openForm(r.id);
        const before = rowsState(r.id);
        mustSave(`B меняет ${label}`, ...change(b));
        const afterB = state(r.id);
        const changed = changedColumns(before, rowsState(r.id));
        const onlyItsField = changed.has(column) && [...changed].every((c) => c === column || c === "totalPrice");
        const result = save(r.id, a, { guestName: "Проверка заявок: A" });
        check(
          `B поменяла ${label}, A сохраняет прежнюю форму — edit_conflict, данные B целы`,
          onlyItsField && !result.ok && result.error === "edit_conflict" && state(r.id) === afterB,
          onlyItsField ? String(result.ok ? "сохранено" : result.error) : `B поменяла не только ${column}: ${[...changed].join(", ")}`
        );
      }

      // 4. После конфликта заново открытая форма сохраняется, правка ложится поверх данных B
      {
        const stale = openForm(r.id);
        const b = openForm(r.id);
        mustSave("B меняет гостей", r.id, b, {}, [{ ...b.rooms[0], guests: b.rooms[0].guests === 1 ? 2 : 1, children: 0 }, b.rooms[1]]);
        const refused = save(r.id, stale, { guestName: "Проверка заявок: A" });
        const afterB = rowsOf(r.id);
        const fresh = openForm(r.id);
        const saved = save(r.id, fresh, { guestName: "Проверка заявок: A заново" });
        const after = rowsOf(r.id);
        check(
          "после конфликта свежая форма сохраняется: имя A, гости и суммы B",
          !refused.ok &&
            refused.error === "edit_conflict" &&
            saved.ok &&
            after.every((row) => row.guestName === "Проверка заявок: A заново") &&
            after.map((row) => `${row.guests}:${row.totalPrice}`).join() === afterB.map((row) => `${row.guests}:${row.totalPrice}`).join()
        );
      }

      // 5. Своя перестановка при свежем отпечатке — не конфликт, суммы едут с номерами
      {
        const a = openForm(r.id);
        const before = rowsOf(r.id);
        const result = save(r.id, a, {}, [a.rooms[1], a.rooms[0]]);
        const after = rowsOf(r.id);
        check(
          "номера в другом порядке, чем в открытой форме, — не конфликт, суммы переехали с номерами",
          result.ok &&
            after.map((row) => `${row.roomId}:${row.guests}:${row.totalPrice}`).join() ===
              [before[1], before[0]].map((row) => `${row.roomId}:${row.guests}:${row.totalPrice}`).join()
        );
      }

      // 6. Изменения не из формы — продление, заметка, подтверждение — ложного конфликта не дают
      {
        const a = openForm(r.id);
        const hold = rowsOf(r.id)[0].holdUntil;
        const until = new Date(now.getTime() + 2 * 86_400_000);
        const extended = extendRequestHold(r.id, { expectedHoldUntil: hold, until, now });
        bookings.updateRequestNote(r.id, "Проверка заявок: заметка", now);
        const confirmed = transitionRequest(r.id, "confirmed", { today, now });
        const beforeSave = rowsOf(r.id);
        const result = save(r.id, a, { guestName: "Проверка заявок: A после продления" });
        const after = rowsOf(r.id);
        check(
          "продление, заметка и подтверждение после открытия формы — правка имени проходит",
          extended.ok && confirmed.ok && result.ok && after.every((row) => row.guestName === "Проверка заявок: A после продления")
        );
        check(
          "и не затирает их: срок, история продлений, заметка, статус, суммы — прежние",
          after.every(
            (row, i) =>
              row.status === "confirmed" &&
              row.holdUntil === beforeSave[i].holdUntil &&
              JSON.stringify(row.holdExtensions) === JSON.stringify(beforeSave[i].holdExtensions) &&
              row.holdExtensions.length === 1 &&
              row.internalNote === "Проверка заявок: заметка" &&
              row.totalPrice === beforeSave[i].totalPrice
          )
        );
      }

      // 7. Изменили и вернули как было — данные формы те же, конфликта нет
      {
        const a = openForm(r.id);
        const b1 = openForm(r.id);
        mustSave("B меняет категорию", r.id, b1, {}, [b1.rooms[0], { ...b1.rooms[1], roomId: b1.rooms[1].roomId === A.id ? B.id : A.id }]);
        const b2 = openForm(r.id);
        mustSave("B возвращает категорию", r.id, b2, {}, [b2.rooms[0], { ...b2.rooms[1], roomId: a.rooms[1].roomId }]);
        const result = save(r.id, a, { guestName: "Проверка заявок: A после возврата" });
        check("изменили и вернули как было — не конфликт", result.ok);
      }

      // 8. Чужой и несуществующий rowId — отказ, а не новый номер
      {
        const other = mustCreate(nextWindow(), [room(A.id)]);
        const a = openForm(r.id);
        const before = state(r.id);
        const foreign = save(r.id, a, {}, [a.rooms[0], { ...a.rooms[1], rowId: other.id }]);
        const missing = save(r.id, a, {}, [a.rooms[0], { ...a.rooms[1], rowId: 2_000_000_000 }]);
        check(
          "rowId чужой заявки и несуществующий — unknown_row, ничего не записано",
          !foreign.ok && foreign.error === "unknown_row" && !missing.ok && missing.error === "unknown_row" && state(r.id) === before
        );
        db.prepare("UPDATE bookings SET status = 'cancelled' WHERE request_id = ?").run(other.id);
      }
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE request_id = ?").run(r.id);

      // 9. Заявка из одного номера: новое тело с отпечатком и прежнее тело без него
      {
        const single = mustCreate(nextWindow(), [room(A.id, 1)]);
        const a = openForm(single.id);
        const b = openForm(single.id);
        const fresh = save(single.id, a, { guestName: "Проверка заявок: один номер" });
        const stale = save(single.id, b, { guestName: "Проверка заявок: устаревшая" });
        const [row] = rowsOf(single.id);
        const legacy = updateRequest(
          single.id,
          { ...fieldsOf(row), guestName: "Проверка заявок: прежнее тело", rooms: [{ ...room(A.id, 2), rowId: single.id }] },
          { today, now, singleRoomOnly: true }
        );
        const after = rowsOf(single.id);
        check("один номер, новое тело со свежим отпечатком — сохраняется", fresh.ok);
        check("один номер, устаревшая форма — edit_conflict", !stale.ok && stale.error === "edit_conflict");
        check(
          "один номер, прежнее тело без отпечатка — сохраняется, как до задачи 11",
          legacy.ok && after.length === 1 && after[0].guestName === "Проверка заявок: прежнее тело" && after[0].guests === 2
        );
        db.prepare("UPDATE bookings SET status = 'cancelled' WHERE request_id = ?").run(single.id);
      }

      // 10. Разбор тела правки
      {
        const body = {
          type: "details",
          ...w,
          guestName: "Проверка",
          contact: "+7 900 000 03 99",
          rooms: [{ rowId: r.id, roomId: A.id, adults: 1, children: 0, upsellIds: [] as string[] }],
        };
        check("новое тело без отпечатка — отказ разбора", !parseBookingPatch(body).success);
        const newRoomNull = parseBookingPatch({
          ...body,
          expectedVersion: version(r.id),
          rooms: [...body.rooms, { roomId: A.id, adults: 1, children: null, upsellIds: [] }],
        });
        check("добавленный номер с «дети не записаны» (null) — отказ разбора", !newRoomNull.success);
        const passed = parseBookingPatch({ ...body, expectedVersion: version(r.id) });
        check(
          "отпечаток из тела доходит до правки без изменений",
          passed.success &&
            passed.data.type === "details" &&
            !passed.data.legacy &&
            JSON.stringify(passed.data.expectedVersion) === JSON.stringify(version(r.id))
        );
        // Самая большая заявка, которую можно править: 100 номеров, у каждого все услуги
        const allServices = (db.prepare("SELECT id FROM services").all() as { id: string }[]).map((s) => s.id);
        const hundred = Array.from({ length: 100 }, (_, i) => ({
          rowId: 1_000_000 + i,
          roomId: A.id,
          guests: 50,
          children: i % 2 ? null : 50,
          upsellIds: allServices,
        }));
        const big = parseBookingPatch({
          ...body,
          guestName: "Я".repeat(200),
          expectedVersion: {
            request: { ...fieldsOf(rowsOf(r.id)[0]), guestName: "Я".repeat(200), contactEmail: "check@example.com" },
            rooms: hundred,
          },
          rooms: hundred.map((row) => ({ rowId: row.rowId, roomId: A.id, adults: 1, children: 0, upsellIds: allServices })),
        });
        check(
          `отпечаток заявки на 100 номеров со всеми услугами (${allServices.length}) проходит разбор целиком`,
          big.success && big.data.type === "details" && !big.data.legacy && big.data.expectedVersion.rooms.length === 100 &&
            big.data.expectedVersion.rooms.every((row) => row.upsellIds.length === allServices.length)
        );
      }
    }

    console.log("\nНаличие для страницы заявки (этап 2):");
    {
      const guest = { ...bookingWindow(now), now };
      // Окна внутри горизонта гостя, свои: очищаются от записей базы, как окна выше
      const NEAR = shiftDays(today, 400);
      const nearLast = shiftDays(NEAR, 40);
      db.prepare(
        "DELETE FROM guest_emails WHERE booking_id IN (SELECT id FROM bookings WHERE check_in < ? AND check_out > ?)"
      ).run(nearLast, NEAR);
      db.prepare("DELETE FROM bookings WHERE check_in < ? AND check_out > ?").run(nearLast, NEAR);
      let nearIndex = 0;
      const nearWindow = () => {
        const checkIn = shiftDays(NEAR, nearIndex++ * 4);
        return { checkIn, checkOut: shiftDays(checkIn, 2) };
      };
      type Listed = { roomId: string; units: number; free: number };
      const availability = async (query: Record<string, string>) => {
        const response = await stayAvailabilityGET(
          new NextRequest(`http://localhost/api/availability/stay?${new URLSearchParams(query)}`)
        );
        return { status: response.status, json: (await response.json()) as { error?: string; rooms?: Listed[] } };
      };
      const listOf = async (w: { checkIn: string; checkOut: string }) => (await availability(w)).json.rooms ?? [];
      const guestQuote = (w: { checkIn: string; checkOut: string }, roomIds: string[]) =>
        quoteRequest({ ...w, rooms: roomIds.map((roomId) => room(roomId)) }, guest);
      const ids = (roomId: string, n: number) => Array.from({ length: n }, () => roomId);

      // A: занято всё, кроме одного, — подтверждённые и действующая заявка; истёкшая не считается.
      // B: занята целиком. Остальные — свободны
      const w = nearWindow();
      fill(w, A.id, A.unitsCount - 2);
      mustCreate(w, [room(A.id)], "pending", "Проверка заявок: действующая заявка");
      const expired = mustCreate(w, [room(A.id)], "pending", "Проверка заявок: истёкшая заявка");
      db.prepare("UPDATE bookings SET hold_until = ? WHERE request_id = ?").run("2000-01-01 00:00:00", expired.id);
      fill(w, B.id, B.unitsCount);

      const listed = await listOf(w);
      const active = getActiveRooms();
      check(
        "ручка: все категории в продаже, всего номеров — из данных отеля",
        listed.length === active.length && active.every((r) => listed.some((l) => l.roomId === r.id && l.units === r.unitsCount)),
        JSON.stringify(listed)
      );
      const freeOf = (roomId: string) => listed.find((l) => l.roomId === roomId)?.free;
      check("A: свободно 1 (истёкшая заявка номер не держит)", freeOf(A.id) === 1, String(freeOf(A.id)));
      check("B: свободно 0", freeOf(B.id) === 0, String(freeOf(B.id)));

      let boundaries = 0;
      for (const item of listed) {
        if (item.free > 0) {
          const fits = guestQuote(w, ids(item.roomId, item.free));
          check(`${item.roomId}: ${item.free} ном. (свободно по ручке) — принимается`, fits.ok, JSON.stringify(fits.ok ? "ok" : fits));
        }
        const over = guestQuote(w, ids(item.roomId, item.free + 1));
        check(
          `${item.roomId}: ${item.free + 1} ном. — отказ с нехваткой {нужно ${item.free + 1}, свободно ${item.free}}`,
          !over.ok &&
            over.error === "unavailable" &&
            JSON.stringify(over.shortages) === JSON.stringify([{ roomId: item.roomId, need: item.free + 1, free: item.free }]),
          JSON.stringify(over.ok ? "ok" : over)
        );
        boundaries++;
      }
      check("границы сверены у каждой категории в продаже", boundaries === active.length && boundaries >= 2);

      const both = guestQuote(w, [A.id, A.id, B.id]);
      check(
        "нехватки двух категорий — обе, по порядку появления",
        !both.ok &&
          JSON.stringify(both.shortages) === JSON.stringify([
            { roomId: A.id, need: 2, free: 1 },
            { roomId: B.id, need: 1, free: 0 },
          ]),
        JSON.stringify(both.ok ? "ok" : both)
      );

      // Заявка с сайта занимает последний номер A — ручка это видит
      const taken = createRequest(
        { ...w, rooms: [room(A.id)], guestName: "Проверка заявок: гость", contact: contact(), status: "pending", source: "guest", internalNote: "", holdUntil: activeHold },
        guest
      );
      check("заявка с сайта на последний номер A — принята", taken.ok);
      check("после неё A: свободно 0", (await listOf(w)).find((l) => l.roomId === A.id)?.free === 0);

      // Снятая с продажи категория в ответе не появляется
      const hidden = active[active.length - 1];
      if (setRoomCategorySale(hidden.id, false) !== "ok") throw new Error(`Подготовка: не снять с продажи ${hidden.id}`);
      try {
        check(`снятая с продажи ${hidden.id} в ответе не показывается`, !(await listOf(w)).some((l) => l.roomId === hidden.id));
      } finally {
        setRoomCategorySale(hidden.id, true);
      }

      // Даты ручки — тем же правилом, что заявка
      const { notAfter } = bookingWindow(now);
      const cases: [string, Record<string, string>, number, string | undefined][] = [
        ["заезд вчера — past_date", { checkIn: shiftDays(today, -1), checkOut: shiftDays(today, 1) }, 400, "past_date"],
        ["366 ночей — invalid_dates", { checkIn: shiftDays(today, 1), checkOut: shiftDays(today, 367) }, 400, "invalid_dates"],
        ["365 ночей — 200", { checkIn: shiftDays(today, 1), checkOut: shiftDays(today, 366) }, 200, undefined],
        ["выезд в последний день горизонта — 200", { checkIn: shiftDays(notAfter, -2), checkOut: notAfter }, 200, undefined],
        ["выезд на день позже — beyond_horizon", { checkIn: shiftDays(notAfter, -2), checkOut: shiftDays(notAfter, 1) }, 400, "beyond_horizon"],
        ["выезд в день заезда — invalid_dates", { checkIn: w.checkIn, checkOut: w.checkIn }, 400, "invalid_dates"],
        ["несуществующая дата — invalid_input", { checkIn: "2027-02-30", checkOut: "2027-03-02" }, 400, "invalid_input"],
        ["без дат — invalid_input", {}, 400, "invalid_input"],
      ];
      for (const [what, query, status, error] of cases) {
        const reply = await availability(query);
        check(`ручка: ${what}`, reply.status === status && reply.json.error === error, `${reply.status} ${reply.json.error}`);
      }
      const started = performance.now();
      await availability({ checkIn: shiftDays(today, 1), checkOut: shiftDays(today, 366) });
      const elapsed = Math.round(performance.now() - started);
      console.log(`  (ручка на 365 ночей: ${elapsed} мс)`);
      check("ручка на 365 ночей — быстрее секунды", elapsed < 1000, `${elapsed} мс`);

      // Тело гостя: предел номеров и взрослый в каждом; у администратора — нет
      const max = siteConfig.booking.maxRoomsPerRequest;
      const body = (rooms: { adults: number; children: number }[]) => ({
        ...nearWindow(),
        guestName: "Проверка заявок",
        contact: "+7 900 000 03 98",
        rooms: rooms.map((r) => ({ roomId: A.id, ...r, upsellIds: [] })),
      });
      const adultEach = (n: number) => Array.from({ length: n }, () => ({ adults: 1, children: 0 }));
      check(`гость: ${max} номеров — разбор проходит`, parseGuestRequest(body(adultEach(max)), { maxRooms: max }).success);
      check(`гость: ${max + 1} номеров — отказ разбора`, !parseGuestRequest(body(adultEach(max + 1)), { maxRooms: max }).success);
      check("гость: номер без взрослого — отказ разбора", !parseGuestRequest(body([{ adults: 1, children: 0 }, { adults: 0, children: 2 }]), { maxRooms: max }).success);
      check(
        `администратор: ${max + 1} номеров и номер без взрослого — разбор проходит`,
        parseAdminRequestCreate({ ...body([...adultEach(max), { adults: 0, children: 1 }]), status: "confirmed" }).success
      );

      // Горизонт — один для гостя и администратора: отказ без записи
      const far = { checkIn: shiftDays(notAfter, -1), checkOut: shiftDays(notAfter, 1) };
      db.prepare("DELETE FROM guest_emails WHERE booking_id IN (SELECT id FROM bookings WHERE check_in < ? AND check_out > ?)").run(far.checkOut, far.checkIn);
      db.prepare("DELETE FROM bookings WHERE check_in < ? AND check_out > ?").run(far.checkOut, far.checkIn);
      const fields = { guestName: "Проверка заявок: горизонт", contact: contact(), internalNote: "", holdUntil: activeHold };
      const guestFar = createRequest({ ...far, rooms: [room(A.id), room(B.id)], ...fields, status: "pending", source: "guest" }, guest);
      check(
        "гость: выезд за горизонтом — beyond_horizon, ничего не записано",
        !guestFar.ok && guestFar.error === "beyond_horizon" && rowsInWindow(far) === 0,
        JSON.stringify(guestFar.ok ? "ok" : guestFar)
      );
      // Опции — как у POST /api/admin/bookings
      const adminFar = createRequest(
        { ...far, rooms: [room(A.id), room(B.id)], ...fields, status: "confirmed", holdUntil: null, source: "admin" },
        { ...bookingWindow(now), now }
      );
      check(
        "администратор: те же даты — beyond_horizon, ничего не записано",
        !adminFar.ok && adminFar.error === "beyond_horizon" && rowsInWindow(far) === 0,
        JSON.stringify(adminFar.ok ? "ok" : adminFar)
      );

      // Правка администратором: перенос выезда за горизонт — отказ, заявка прежняя
      const inside = nearWindow();
      const movable = mustCreate(inside, [room(A.id)], "confirmed", "Проверка заявок: перенос за горизонт");
      const editOf = (requestId: number, dates: { checkIn: string; checkOut: string }, extra: ReturnType<typeof room>[] = []) => {
        const rows = rowsOf(requestId);
        return {
          ...dates,
          guestName: rows[0].guestName,
          contact: rows[0].contact,
          contactEmail: rows[0].contactEmail,
          rooms: [...rows.map((row) => ({ ...room(row.roomId, row.guests), rowId: row.id })), ...extra],
        };
      };
      const moved = updateRequest(movable.id, editOf(movable.id, far), { today, now, expectedVersion: version(movable.id) });
      check(
        "администратор: перенос дат за горизонт — beyond_horizon, даты прежние",
        !moved.ok && moved.error === "beyond_horizon" && rowsOf(movable.id)[0].checkOut === inside.checkOut,
        JSON.stringify(moved.ok ? "ok" : moved)
      );

      // Заявка, принятая до правила (за горизонтом), правится, пока выезд не меняется
      const legacy = mustCreate(far, [room(A.id)], "confirmed", "Проверка заявок: до правила");
      const renamed = updateRequest(
        legacy.id,
        { ...editOf(legacy.id, far), guestName: "Проверка заявок: до правила, имя" },
        { today, now, expectedVersion: version(legacy.id) }
      );
      check("заявка за горизонтом, принятая до правила: правка имени проходит", renamed.ok, JSON.stringify(renamed.ok ? "ok" : renamed));
      const grown = updateRequest(legacy.id, editOf(legacy.id, far, [room(B.id)]), { today, now, expectedVersion: version(legacy.id) });
      check("и добавление номера без смены дат проходит", grown.ok && rowsOf(legacy.id).length === 2, JSON.stringify(grown.ok ? "ok" : grown));
      const later = updateRequest(
        legacy.id,
        editOf(legacy.id, { checkIn: far.checkIn, checkOut: shiftDays(far.checkOut, 1) }),
        { today, now, expectedVersion: version(legacy.id) }
      );
      check(
        "а продление выезда — beyond_horizon",
        !later.ok && later.error === "beyond_horizon" && rowsOf(legacy.id)[0].checkOut === far.checkOut,
        JSON.stringify(later.ok ? "ok" : later)
      );
    }

    console.log("\nРазделение и выравнивание:");
    {
      const w = nextWindow();
      const split = mustCreate(w, [room(A.id), room(B.id), room(A.id)]);
      const splitRows = rowsOf(split.id);
      db.prepare("UPDATE bookings SET status = 'confirmed' WHERE id = ?").run(splitRows[1].id);

      const soft = mustCreate(w, [room(A.id), room(B.id)]);
      const softRows = rowsOf(soft.id);
      db.prepare("UPDATE bookings SET guest_name = 'Другое имя' WHERE id = ?").run(softRows[1].id);

      const orphan = mustCreate(w, [room(A.id), room(B.id)]);
      const orphanRows = rowsOf(orphan.id);
      db.prepare("DELETE FROM bookings WHERE id = ?").run(orphan.id);

      const found = findRequestIntegrityIssues(db).issues;
      check(
        "найдены: строгое расхождение, мягкое, нет якоря",
        found.some((i) => i.requestId === split.id && i.kind === "strict") &&
          found.some((i) => i.requestId === soft.id && i.kind === "soft") &&
          found.some((i) => i.requestId === orphan.id && i.kind === "no_anchor"),
        describe(found)
      );

      const summary = repairRequestIntegrity(db);
      check("исправлено: разделено 2, выровнено 1", summary.split === 2 && summary.aligned === 1, JSON.stringify(summary));
      const afterSplit = splitRows.map((row) => bookings.getBookingById(row.id)!);
      check(
        "разошедшаяся — три заявки, в заметке «Была номером k из 3 заявки №…»",
        afterSplit.every(
          (row, i) => row.requestId === row.id && row.internalNote.startsWith(`Была номером ${i + 1} из 3 заявки №${split.id}`)
        )
      );
      const afterSoft = rowsOf(soft.id);
      check("мягкое расхождение — заявка цела, имя по якорю", afterSoft.length === 2 && afterSoft[1].guestName === afterSoft[0].guestName);
      const orphanRow = bookings.getBookingById(orphanRows[1].id)!;
      check(
        "без якоря — строка стала своей заявкой с заметкой",
        orphanRow.requestId === orphanRow.id && orphanRow.internalNote.startsWith(`Была в заявке №${orphan.id}`)
      );
      check("повторный запуск ничего не делает", JSON.stringify(repairRequestIntegrity(db)) === JSON.stringify({ split: 0, aligned: 0 }));
    }

    console.log("\nОтметка для отката (db:mark-multiroom):");
    {
      const w = nextWindow();
      const r = mustCreate(w, [room(A.id), room(B.id)]);
      bookings.updateRequestNote(r.id, "Текст персонала", now);
      const first = markMultiroomRequests(db);
      const line = multiroomNoteLine(r.id, rowsOf(r.id).map((row) => row.id));
      check(
        "строка отметки над текстом персонала во всех строках",
        first.requests >= 1 && rowsOf(r.id).every((row) => row.internalNote === `${line}\nТекст персонала`),
        line
      );
      const second = markMultiroomRequests(db);
      check("повторный запуск ничего не дублирует", second.requests === 0 && second.rows === 0);
      check("после отметки согласованность цела", findRequestIntegrityIssues(db).issues.length === 0);
    }

    const final = findRequestIntegrityIssues(db);
    check("в конце нарушений нет", final.issues.length === 0 && final.emptyRequestIds === 0, describe(final.issues));
  } finally {
    db.close();
  }

  if (failures.length > 0) {
    console.log(`\nПРОВАЛ — ${failures.length}:`);
    for (const failure of failures) console.log(`  • ${failure}`);
    console.log(`\nКопия базы оставлена для разбора: ${WORK_DIR}`);
    process.exitCode = 1;
  } else {
    console.log("\nЗаявки согласованы, проверки пройдены.");
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    console.log(`Копия базы оставлена для разбора: ${WORK_DIR}`);
    process.exitCode = 1;
  })
  .finally(() => {
    if (process.exitCode !== 1) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  });
