import fs from "node:fs";
import path from "node:path";
import { DB_PATH } from "@/lib/db/path";

/**
 * Проверка решения `quoteStay` «принять или отказать» по сетке случаев. `quoteStay` — одна
 * проверка заявки для сайта, ручного создания и правки брони в админке (lib/bookingQuote.ts);
 * этот скрипт доказывает, что её перестройка не изменила ни одного решения.
 *
 * Снимок занятости (booking-concepts-snapshot.ts) этого не доказывает: он спрашивает
 * `quoteStay` только на одну ночь и одного гостя — без вместимости, без снятой с продажи
 * категории, без многоночных диапазонов, где занятость считается по самой загруженной ночи.
 *
 * Сетка: все категории из getRooms() (включая снятые с продажи) × заезд от вчера до +60 дней
 * по «сегодня» отеля × 1, 2, 3, 7 ночей × 1–4 гостя. Запрос — как у гостя с сайта:
 * без услуг, `notBefore` = сегодня отеля, момент занятости = --now. Результат каждой клетки —
 * `ok` с суммой или код ошибки. Сумма строже, чем «принять или отказать»: она же ловит
 * расхождение расчёта цены.
 *
 * Запускать оба раза на ОДНОЙ копии базы и с ОДНИМ --now, иначе диф покажет то, чего нет.
 * Прогонов два: со всеми категориями в продаже и со снятой (снятой категории `quoteStay`
 * отказывает раньше проверки занятости, и её занятость в таком прогоне не проверяется):
 *
 *   cp data/hotel.db /путь/base.db
 *   NOW=$(date -Iseconds)
 *   cp /путь/base.db /путь/grid.db
 *   DATABASE_PATH=/путь/grid.db npx tsx scripts/quote-grid-check.ts --now="$NOW" --out=all-before.txt
 *   cp /путь/base.db /путь/grid.db
 *   DATABASE_PATH=/путь/grid.db npx tsx scripts/quote-grid-check.ts --now="$NOW" \
 *     --withdraw=panoramic --out=withdrawn-before.txt
 *   # правка — и те же два прогона в *-after.txt, каждый на свежей копии base.db
 *   diff all-before.txt all-after.txt; diff withdrawn-before.txt withdrawn-after.txt
 *
 * Рефакторинг — диф пуст. Намеренное изменение правила — каждое расхождение объясняется.
 *
 * --withdraw=<roomId> снимает категорию с продажи в той базе, на которой запущен скрипт, —
 * чтобы сетка проверяла и отказ `room_inactive`. Цену и описание категории не трогает. Флаг
 * пишет в базу, поэтому без явного DATABASE_PATH или с путём к рабочей базе data/hotel.db
 * скрипт отказывается запускаться: рабочую базу он менять не должен. Проверка стоит до
 * открытия базы — модули базы грузятся уже после неё (import в main), потому что само открытие
 * соединения гоняет миграции.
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
if (withdraw) {
  const workingDb = path.resolve(process.cwd(), "data", "hotel.db");
  if (!process.env.DATABASE_PATH || path.resolve(DB_PATH) === workingDb) {
    console.error(
      "--withdraw пишет в базу. Задайте DATABASE_PATH на копию базы — рабочую data/hotel.db скрипт не меняет."
    );
    process.exit(2);
  }
}

const NIGHTS = [1, 2, 3, 7];
const GUESTS = [1, 2, 3, 4];
const FIRST_OFFSET = -1;
const LAST_OFFSET = 60;

async function main() {
  const { quoteStay } = await import("@/lib/bookingQuote");
  const { hotelDateOf, shiftDays } = await import("@/lib/dates");
  const { db } = await import("@/lib/db");
  const { getRooms } = await import("@/lib/rooms");

  if (withdraw) {
    if (!getRooms().some((room) => room.id === withdraw)) {
      console.error(`Нет категории «${withdraw}». Есть: ${getRooms().map((room) => room.id).join(", ")}`);
      process.exit(2);
    }
    // Только флаг продажи: цена и описание, переопределённые в админке, остаются как были
    db.prepare(
      `INSERT INTO room_overrides (room_id, is_active) VALUES (?, 0)
       ON CONFLICT (room_id) DO UPDATE SET is_active = 0`
    ).run(withdraw);
  }

  const today = hotelDateOf(now);
  const rooms = getRooms();
  const lines: string[] = [
    `now=${now.toISOString()} today=${today}`,
    ...rooms.map(
      (room) =>
        `room ${room.id} active=${room.isActive} units=${room.unitsCount} capacity=${room.capacity} ` +
        `price=${room.pricePerNight}`
    ),
  ];

  const tally = new Map<string, number>();

  for (const room of rooms) {
    for (let offset = FIRST_OFFSET; offset <= LAST_OFFSET; offset++) {
      const checkIn = shiftDays(today, offset);
      for (const nights of NIGHTS) {
        const checkOut = shiftDays(checkIn, nights);
        for (const guests of GUESTS) {
          const quote = quoteStay(
            { roomId: room.id, checkIn, checkOut, guests, upsellIds: [] },
            { notBefore: today, now }
          );
          const kind = quote.ok ? "ok" : quote.error;
          tally.set(kind, (tally.get(kind) ?? 0) + 1);
          lines.push(`${room.id} ${checkIn} ${nights}n ${guests}g ${quote.ok ? `ok ${quote.totalPrice}` : kind}`);
        }
      }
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
}

void main();
