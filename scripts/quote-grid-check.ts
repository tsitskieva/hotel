import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Проверка решения `quoteStay` «принять или отказать» по сетке случаев. `quoteStay` — одна
 * проверка заявки для сайта, ручного создания и правки брони в админке (lib/bookingQuote.ts);
 * этот скрипт доказывает, что правка не изменила ни одного решения.
 *
 * Снимок занятости (booking-concepts-snapshot.ts) этого не доказывает: он спрашивает
 * `quoteStay` только на одну ночь и одного гостя — без вместимости, без снятой с продажи
 * категории, без многоночных диапазонов, где занятость считается по самой загруженной ночи.
 *
 * Сетка: все категории из getRooms() (включая снятые с продажи) × заезд от вчера до +60 дней
 * по «сегодня» отеля × 1, 2, 3, 7 ночей × 1–4 гостя. Запрос — как у гостя с сайта:
 * без услуг, прошлое и горизонт — bookingWindow, момент занятости = --now. Результат каждой клетки —
 * `ok` с суммой или код ошибки. Сумма строже, чем «принять или отказать»: она же ловит
 * расхождение расчёта цены.
 *
 * РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ. Источник — DATABASE_PATH или data/hotel.db; он открывается на
 * чтение, копия снимается через `backup()` во временную папку ОС, всё остальное — на копии,
 * которая удаляется в конце. Поэтому `npm run dev` можно не останавливать.
 *
 * ЗАНЯТОСТЬ СЕТКА ЗАВОДИТ САМА (applyFixture): без неё проверка занятости зависит от того, что
 * лежит в базе, а на свежей базе после сида в окне сетки нет ни одной полностью занятой ночи —
 * сломанное правило занятости прошло бы с пустым дифом (так было до задачи 17). В копии окно
 * +39…+60 дней от --now очищается от записей базы и у каждой категории заполняется одинаково:
 * полностью занятые ночи, свободная ночь между занятыми, истёкшее, действующее и пустое
 * удержание на последний номер, отменённые и закрытые записи, которые номер не держат. Всё
 * отсчитано от --now и детерминировано: два прогона с одним --now на одной базе совпадают
 * побайтово. Перед сеткой печатается состав фикстуры.
 *
 * Контроль срока и горизонта (задача 11, этап 2; правило одно для гостя и администратора): у
 * каждой категории в продаже — 365 ночей проходят, 366 нет, выезд в последний день горизонта
 * проходит, на день дальше — `beyond_horizon`, вчерашний заезд — отказ. Ответы — в stderr, в файл сравнения не пишутся; расхождение роняет скрипт (код 1).
 *
 * Контрольные клетки (CONTROL): у каждой категории в продаже, по одному гостю, задан ожидаемый
 * ответ — «можно» или «занято». Расхождение печатается и роняет скрипт (код 1) сразу, без
 * второго прогона. Код 1 и тогда, когда в сетке нет ни одного отказа «unavailable»: проверка
 * занятости пустая. Контрольные ответы — правило занятости из раздела 9.1 файла состояния;
 * меняется правило намеренно — меняется и этот список.
 *
 * Запускать оба раза на ОДНОЙ базе и с ОДНИМ --now, иначе диф покажет то, чего нет. Прогонов
 * два: со всеми категориями в продаже и со снятой (снятой категории `quoteStay` отказывает
 * раньше проверки занятости, и её занятость в таком прогоне не проверяется):
 *
 *   NOW=$(date -Iseconds)
 *   npx tsx scripts/quote-grid-check.ts --now="$NOW" --out=all-before.txt
 *   npx tsx scripts/quote-grid-check.ts --now="$NOW" --withdraw=panoramic --out=withdrawn-before.txt
 *   # правка — и те же два прогона в *-after.txt
 *   diff all-before.txt all-after.txt; diff withdrawn-before.txt withdrawn-after.txt
 *
 * Рефакторинг — диф пуст. Намеренное изменение правила — каждое расхождение объясняется.
 * Если между прогонами меняется сама база (например, работает `npm run dev` и в неё пишут),
 * сравнивать надо на одной сохранённой копии: DATABASE_PATH=/путь/base.db у обоих прогонов.
 *
 * --withdraw=<roomId> снимает категорию с продажи в копии — чтобы сетка проверяла и отказ
 * `room_inactive`. Цену и описание категории не трогает.
 *
 * --multi (задача 11) дописывает после сетки заявки на несколько номеров — `quoteRequest`:
 * - k номеров одной категории (k = 1…units+1) по тем же заездам и ночам, по одному гостю;
 * - пары разных категорий по одному номеру — «всё или ничего».
 * Эталон независим от проверки нескольких номеров: те же номера по одному, подряд — одиночная
 * проверка (`quoteStay`, её доказывает сетка выше) и сырая вставка занятого номера в копию,
 * после клетки откат. Заявка принимается ровно тогда, когда принялся бы каждый номер по очереди;
 * сумма заявки = сумма одиночных расчётов; у одной категории совпадает и код отказа. Расхождение
 * роняет скрипт (код 1), как и пустая проверка (нет ни одной принятой заявки на 2+ номера или ни
 * одного отказа, когда свободно меньше, чем нужно, но больше нуля). Без флага вывод прежний.
 */

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

const rawNow = arg("now");
if (!rawNow) {
  console.error("Нужен --now=<ISO-момент>: без него два прогона сравнивать нельзя.");
  process.exit(2);
}
const now = new Date(rawNow);
if (Number.isNaN(now.getTime())) {
  console.error(`Не разобран --now=${rawNow}. Нужен ISO-момент, например 2026-09-26T14:30:00+03:00`);
  process.exit(2);
}

const withdraw = arg("withdraw");
const multi = process.argv.includes("--multi");

// Путь считается здесь, а не берётся из lib/db/path.ts: тот читает DATABASE_PATH при загрузке,
// а модули базы должны загрузиться уже с путём к копии
const SOURCE = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-quote-grid-"));
const COPY = path.join(WORK_DIR, "grid.db");

const NIGHTS = [1, 2, 3, 7];
const GUESTS = [1, 2, 3, 4];
const FIRST_OFFSET = -1;
const LAST_OFFSET = 60;

/**
 * Окно фикстуры в днях от «сегодня»: ночи с FIXTURE_FIRST по FIXTURE_LAST включительно.
 * Ночь 39 остаётся пустой, чтобы проверить выезд в день, с которого начинается занятая ночь.
 * Окно лежит за демо-данными сида (они кончаются на +23), но очищается в любом случае:
 * на базе клиента в нём могут быть настоящие брони, и «свободная ночь» оказалась бы занятой.
 */
const FIXTURE_FIRST = 39;
const FIXTURE_LAST = 60;

/**
 * Статусы, которые номер держат, — литералом, а не из lib/roomHold.ts: фикстура проверяет
 * правило, и брать состав из самого правила нельзя. Все остальные статусы жизненного цикла
 * (сейчас отменённая, неявка, выехавший) кладутся на свободную ночь как обратный контроль:
 * место обязано остаться. Новый статус попадает туда сам.
 */
const OPEN_STATUSES = ["pending", "confirmed", "checked_in"];

type Hold = "expired" | "active" | "none";
interface FixtureRecord {
  status: string;
  hold?: Hold;
}
interface FixtureBlock {
  name: string;
  from: number;
  to: number;
  records: (units: number, closedStatuses: string[]) => FixtureRecord[];
}

const confirmed = (count: number): FixtureRecord[] =>
  Array.from({ length: Math.max(0, count) }, () => ({ status: "confirmed" }));

const FIXTURE: FixtureBlock[] = [
  {
    name: "занято целиком",
    from: 40,
    to: 43,
    records: (units) => [{ status: "checked_in" }, ...confirmed(units - 1)],
  },
  { name: "занятая ночь перед свободной", from: 45, to: 46, records: (units) => confirmed(units) },
  {
    name: "свободная ночь: последний номер свободен, закрытые записи его не держат",
    from: 46,
    to: 47,
    records: (units, closed) => [...confirmed(units - 1), ...closed.map((status) => ({ status }))],
  },
  { name: "занятая ночь после свободной", from: 47, to: 48, records: (units) => confirmed(units) },
  {
    name: "истёкшее удержание на последний номер",
    from: 50,
    to: 52,
    records: (units) => [...confirmed(units - 1), { status: "pending", hold: "expired" }],
  },
  {
    name: "действующее удержание на последний номер",
    from: 54,
    to: 56,
    records: (units) => [...confirmed(units - 1), { status: "pending", hold: "active" }],
  },
  {
    name: "заявка без срока удержания на последний номер",
    from: 58,
    to: 60,
    records: (units) => [...confirmed(units - 1), { status: "pending", hold: "none" }],
  },
];

/**
 * Контрольные клетки: заезд и выезд в днях от «сегодня», ожидаемый ответ для одного гостя.
 * «ok» — можно, «unavailable» — отказ по занятости.
 */
const CONTROL: { from: number; to: number; expect: "ok" | "unavailable"; why: string }[] = [
  { from: 39, to: 40, expect: "ok", why: "выезд в день, с которого начинается занятая ночь" },
  { from: 39, to: 41, expect: "unavailable", why: "захватывает первую занятую ночь" },
  { from: 42, to: 43, expect: "unavailable", why: "последняя занятая ночь" },
  { from: 43, to: 44, expect: "ok", why: "заезд в день выезда последней занятой ночи" },
  { from: 46, to: 47, expect: "ok", why: "свободная ночь между занятыми" },
  { from: 45, to: 47, expect: "unavailable", why: "свободная ночь с занятой перед ней" },
  { from: 46, to: 48, expect: "unavailable", why: "свободная ночь с занятой после неё" },
  { from: 50, to: 52, expect: "ok", why: "истёкшее удержание номер не держит" },
  { from: 54, to: 56, expect: "unavailable", why: "действующее удержание держит последний номер" },
  { from: 58, to: 60, expect: "ok", why: "заявка без срока удержания номер не держит" },
];

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`Нет базы ${SOURCE}. Запустите сначала «npm run db:seed».`);
    process.exitCode = 2;
    return;
  }
  const source = new Database(SOURCE, { readonly: true, fileMustExist: true });
  await source.backup(COPY);
  source.close();
  process.env.DATABASE_PATH = COPY;

  // Модули базы — только после подмены пути: при загрузке lib/db открывает соединение
  const { quoteRequest, quoteStay } = await import("@/lib/bookingQuote");
  const { BOOKING_STATUSES } = await import("@/lib/bookingLifecycle");
  const { hotelDateOf, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
  const { bookingWindow } = await import("@/lib/availability");
  const { db } = await import("@/lib/db");
  const { getRooms } = await import("@/lib/rooms");

  try {
    if (withdraw) {
      if (!getRooms().some((room) => room.id === withdraw)) {
        console.error(`Нет категории «${withdraw}». Есть: ${getRooms().map((room) => room.id).join(", ")}`);
        process.exitCode = 2;
        return;
      }
      // Только флаг продажи — тем же путём, что «Снять с продажи» в админке; цена и описание
      // остаются как были
      const { saveRoomCore } = await import("@/lib/db/rooms");
      const room = getRooms().find((r) => r.id === withdraw)!;
      saveRoomCore(withdraw, { pricePerNight: room.pricePerNight, description: room.description, isActive: false });
    }

    const today = hotelDateOf(now);
    const day = (offset: number) => shiftDays(today, offset);
    // Прошлое и горизонт — как у заявки с сайта и ручной заявки администратора (задача 11)
    const guest = { ...bookingWindow(now), now };
    const holdValue: Record<Hold, string | null> = {
      expired: toSqliteTimestamp(new Date(now.getTime() - 60_000)),
      active: toSqliteTimestamp(new Date(now.getTime() + 60_000)),
      none: null,
    };
    const closedStatuses = BOOKING_STATUSES.filter((status) => !OPEN_STATUSES.includes(status));

    // ── Фикстура ──────────────────────────────────────────────────────────────
    // Сырой INSERT мимо createBooking, как в снимке занятости: там created_at и токен
    // разные в каждом прогоне. Гость NULL — карточки гостей не нужны.
    const fixtureLines: string[] = [];
    const insert = db.prepare(
      `INSERT INTO bookings (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact,
         total_price, status, source, internal_note, guest_id, created_at, hold_until)
       VALUES (?, ?, ?, 1, '[]', 'Фикстура сетки', '+7 900 000-90-02', 10000, ?, 'admin',
         'фикстура сетки quoteStay', NULL, '2000-01-01 00:00:00', ?)`
    );
    let cleared = 0;
    db.transaction(() => {
      const windowStart = day(FIXTURE_FIRST);
      const windowEnd = day(FIXTURE_LAST + 1);
      db.prepare(
        `DELETE FROM guest_emails WHERE booking_id IN
           (SELECT id FROM bookings WHERE check_in < ? AND check_out > ?)`
      ).run(windowEnd, windowStart);
      cleared = db
        .prepare("DELETE FROM bookings WHERE check_in < ? AND check_out > ?")
        .run(windowEnd, windowStart).changes;

      for (const room of getRooms()) {
        for (const block of FIXTURE) {
          const records = block.records(room.unitsCount, closedStatuses);
          for (const record of records) {
            insert.run(room.id, day(block.from), day(block.to), record.status, holdValue[record.hold ?? "none"]);
          }
          const statuses = records.map((r) => (r.hold ? `${r.status}(${r.hold})` : r.status)).join(" ");
          fixtureLines.push(`fixture ${room.id} ${day(block.from)}..${day(block.to)} ${block.name}: ${statuses}`);
        }
      }
    })();

    const rooms = getRooms();
    const lines: string[] = [
      `now=${now.toISOString()} today=${today}`,
      ...rooms.map(
        (room) =>
          `room ${room.id} active=${room.isActive} units=${room.unitsCount} capacity=${room.capacity} ` +
          `price=${room.pricePerNight}`
      ),
      `fixture window ${day(FIXTURE_FIRST)}..${day(FIXTURE_LAST + 1)}, cleared records of the base: ${cleared}`,
      `hold expired=${holdValue.expired} active=${holdValue.active}`,
      ...fixtureLines,
    ];

    // ── Контрольные клетки ────────────────────────────────────────────────────
    const controlFailures: string[] = [];
    for (const room of rooms.filter((r) => r.isActive)) {
      for (const control of CONTROL) {
        const quote = quoteStay(
          { roomId: room.id, checkIn: day(control.from), checkOut: day(control.to), guests: 1, upsellIds: [] },
          guest
        );
        const got = quote.ok ? "ok" : quote.error;
        if (got !== control.expect) {
          controlFailures.push(
            `${room.id} ${day(control.from)}..${day(control.to)}: ждали ${control.expect}, получили ${got} — ${control.why}`
          );
        }
      }
    }

    // ── Контроль срока и горизонта (задача 11) ────────────────────────────────
    // В точке сохранения: все записи копии после окна фикстуры отменяются, чтобы длинные сроки
    // упирались только в правило дат, а не в чужую занятость; после — откат, сетка видит копию
    // прежней. В файл сравнения не пишется: сетка до и после правки обязана совпасть.
    const horizon = guest.notAfter;
    const afterFixture = day(FIXTURE_LAST + 1);
    const DATE_CONTROL: { checkIn: string; checkOut: string; expect: string; why: string }[] = [
      { checkIn: afterFixture, checkOut: shiftDays(afterFixture, 365), expect: "ok", why: "365 ночей" },
      { checkIn: afterFixture, checkOut: shiftDays(afterFixture, 366), expect: "invalid_dates", why: "366 ночей" },
      { checkIn: shiftDays(horizon, -365), checkOut: horizon, expect: "ok", why: "365 ночей с выездом в последний день горизонта" },
      { checkIn: shiftDays(horizon, -3), checkOut: horizon, expect: "ok", why: "выезд в последний день горизонта" },
      { checkIn: shiftDays(horizon, -2), checkOut: shiftDays(horizon, 1), expect: "beyond_horizon", why: "последняя ночь за горизонтом" },
      { checkIn: horizon, checkOut: shiftDays(horizon, 1), expect: "beyond_horizon", why: "заезд в последний день горизонта" },
      { checkIn: shiftDays(horizon, 30), checkOut: shiftDays(horizon, 395), expect: "beyond_horizon", why: "год за горизонтом" },
      { checkIn: day(-1), checkOut: day(1), expect: "past_date", why: "заезд вчера" },
    ];
    let dateControls = 0;
    db.exec("SAVEPOINT date_controls");
    try {
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE check_out > ?").run(afterFixture);
      for (const room of rooms.filter((r) => r.isActive)) {
        for (const control of DATE_CONTROL) {
          const quote = quoteStay(
            { roomId: room.id, checkIn: control.checkIn, checkOut: control.checkOut, guests: 1, upsellIds: [] },
            guest
          );
          const got = quote.ok ? "ok" : quote.error;
          dateControls++;
          if (got !== control.expect) {
            controlFailures.push(
              `${room.id} ${control.checkIn}..${control.checkOut}: ждали ${control.expect}, получили ${got} — ${control.why}`
            );
          }
        }
      }
    } finally {
      db.exec("ROLLBACK TO date_controls; RELEASE date_controls");
    }
    console.error(`Контроль срока и горизонта: ${dateControls} клеток, горизонт — выезд не позже ${horizon}.`);

    // ── Сетка ─────────────────────────────────────────────────────────────────
    const tally = new Map<string, number>();

    for (const room of rooms) {
      for (let offset = FIRST_OFFSET; offset <= LAST_OFFSET; offset++) {
        const checkIn = day(offset);
        for (const nights of NIGHTS) {
          const checkOut = shiftDays(checkIn, nights);
          for (const guests of GUESTS) {
            const quote = quoteStay(
              { roomId: room.id, checkIn, checkOut, guests, upsellIds: [] },
              guest
            );
            const kind = quote.ok ? "ok" : quote.error;
            tally.set(kind, (tally.get(kind) ?? 0) + 1);
            lines.push(`${room.id} ${checkIn} ${nights}n ${guests}g ${quote.ok ? `ok ${quote.totalPrice}` : kind}`);
          }
        }
      }
    }

    // ── Заявки на несколько номеров (--multi) ─────────────────────────────────
    if (multi) {
      const holdRoom = db.prepare(
        `INSERT INTO bookings (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact,
           total_price, status, source, internal_note, guest_id, created_at, hold_until)
         VALUES (?, ?, ?, 1, '[]', 'Эталон сетки', '+7 900 000-90-03', 1, 'confirmed', 'admin', '', NULL,
           '2000-01-01 00:00:00', NULL)`
      );
      type Answer = { ok: true; total: number } | { ok: false; error: string };
      /** Номера по одному, подряд: одиночная проверка и занятый номер в копии; после — откат */
      const reference = (roomIds: string[], checkIn: string, checkOut: string): Answer => {
        db.exec("SAVEPOINT reference");
        try {
          let total = 0;
          for (const roomId of roomIds) {
            const quote = quoteStay({ roomId, checkIn, checkOut, guests: 1, upsellIds: [] }, guest);
            if (!quote.ok) return { ok: false, error: quote.error };
            total += quote.totalPrice;
            holdRoom.run(roomId, checkIn, checkOut);
          }
          return { ok: true, total };
        } finally {
          db.exec("ROLLBACK TO reference; RELEASE reference");
        }
      };
      const ask = (roomIds: string[], checkIn: string, checkOut: string): Answer => {
        const quote = quoteRequest(
          { checkIn, checkOut, rooms: roomIds.map((roomId) => ({ roomId, guests: 1, upsellIds: [] })) },
          guest
        );
        return quote.ok ? { ok: true, total: quote.totalPrice } : { ok: false, error: quote.error };
      };
      const show = (answer: Answer) => (answer.ok ? `ok ${answer.total}` : answer.error);

      const multiFailures: string[] = [];
      let acceptedMulti = 0;
      let partialRefusals = 0;
      const eligible = rooms.filter((room) => room.unitsCount > 0);

      for (const room of eligible) {
        for (let offset = FIRST_OFFSET; offset <= LAST_OFFSET; offset++) {
          const checkIn = day(offset);
          for (const nights of NIGHTS) {
            const checkOut = shiftDays(checkIn, nights);
            for (let k = 1; k <= room.unitsCount + 1; k++) {
              const ids = Array.from({ length: k }, () => room.id);
              const got = ask(ids, checkIn, checkOut);
              const want = reference(ids, checkIn, checkOut);
              lines.push(`multi ${room.id}×${k} ${checkIn} ${nights}n ${show(got)}`);
              if (show(got) !== show(want)) {
                multiFailures.push(`${room.id}×${k} ${checkIn} ${nights}n: заявка ${show(got)}, по одному ${show(want)}`);
              }
              if (got.ok && k >= 2) acceptedMulti++;
              if (!got.ok && got.error === "unavailable" && k >= 2 && reference(ids.slice(0, 1), checkIn, checkOut).ok) {
                partialRefusals++;
              }
            }
          }
        }
      }

      for (const first of eligible) {
        for (const second of eligible) {
          if (first.id === second.id) continue;
          for (let offset = FIRST_OFFSET; offset <= LAST_OFFSET; offset++) {
            const checkIn = day(offset);
            for (const nights of NIGHTS) {
              const checkOut = shiftDays(checkIn, nights);
              const ids = [first.id, second.id];
              const got = ask(ids, checkIn, checkOut);
              const want = reference(ids, checkIn, checkOut);
              lines.push(`pair ${first.id}+${second.id} ${checkIn} ${nights}n ${show(got)}`);
              // Код отказа у пары может отличаться законно: заявка сначала проверяет все номера
              // без занятости, потом занятость; по одному — номер целиком. Сравниваются
              // «принять или отказать» и сумма.
              if (got.ok !== want.ok || (got.ok && want.ok && got.total !== want.total)) {
                multiFailures.push(`${first.id}+${second.id} ${checkIn} ${nights}n: заявка ${show(got)}, по одному ${show(want)}`);
              }
            }
          }
        }
      }

      console.error(
        `Заявки на несколько номеров: принятых на 2+ номера ${acceptedMulti}, ` +
          `отказов «нужно больше, чем свободно» ${partialRefusals}, расхождений с эталоном ${multiFailures.length}.`
      );
      if (multiFailures.length > 0) {
        console.error(`Заявки на несколько номеров расходятся с эталоном (${multiFailures.length}), первые:`);
        for (const failure of multiFailures.slice(0, 20)) console.error(`  ${failure}`);
        process.exitCode = 1;
      }
      if (rooms.some((room) => room.isActive && room.unitsCount >= 2) && (acceptedMulti === 0 || partialRefusals === 0)) {
        console.error("Проверка нескольких номеров пустая: нет принятых заявок на 2+ номера или частичных отказов.");
        process.exitCode = 1;
      }
    }

    const text = `${lines.join("\n")}\n`;
    const out = arg("out");
    if (out) {
      fs.writeFileSync(out, text);
    } else {
      process.stdout.write(text);
    }

    // Сводка — в stderr, чтобы не попасть в файл сравнения и сразу показать, что сетка не пустая
    const total = [...tally.values()].reduce((sum, n) => sum + n, 0);
    console.error(`Клеток: ${total}. ` + [...tally].sort().map(([kind, n]) => `${kind}: ${n}`).join(", "));

    if (controlFailures.length > 0) {
      console.error(`Контрольные клетки не сошлись (${controlFailures.length}):`);
      for (const failure of controlFailures) console.error(`  ${failure}`);
      process.exitCode = 1;
    }
    if (rooms.some((room) => room.isActive) && !tally.has("unavailable")) {
      console.error("В сетке нет ни одного отказа «unavailable» — проверка занятости пустая, фикстура не сработала.");
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

void main().finally(() => fs.rmSync(WORK_DIR, { recursive: true, force: true }));
