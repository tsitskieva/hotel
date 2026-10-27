import "./requireScratchDb";
import { db } from "@/lib/db";
import { fillExpandedContent } from "./expandedFixture";
import { listActiveServices, getServiceForAdmin, publishedCounts, updateService, type ServicePatch } from "@/lib/db/services";
import { formatServiceCost } from "@/components/booking/formatting";
import { quoteStay } from "@/lib/bookingQuote";
import { hotelToday, shiftDays } from "@/lib/dates";
import { getActiveRooms } from "@/lib/rooms";
import { serviceCostMode } from "@/lib/servicePublicRules";
import { servicePatchSchema } from "@/lib/validation";

/**
 * Сценарии правки публичного контекста услуги (шаг C3) на копии базы после переноса C2. Запускает
 * scripts/service-admin-check.ts в дочернем процессе с DATABASE_PATH копии; сценарии идут по
 * порядку на одной базе, состояние переносится. Результат — JSON-строка в stdout.
 *
 * Режим `--race=<имя>` — одна правка для проверки гонки: процесс ждёт общего момента старта
 * (`--at=<ms>`), делает правку и печатает её результат.
 */

const results: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: unknown): void {
  results.push({ name, ok, ...(ok || detail === undefined ? {} : { detail: JSON.stringify(detail).slice(0, 400) }) });
}

const admin = (id: string) => getServiceForAdmin(id)!;
const update = (id: string, patch: ServicePatch) => updateService(id, patch);
const raw = (id: string) => db.prepare("SELECT * FROM services WHERE id = ?").get(id) as Record<string, unknown>;
const factsOf = (id: string) =>
  db.prepare("SELECT fact_key AS key, value, sort_order FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id) as {
    key: string;
    value: string | null;
    sort_order: number;
  }[];
const bookingOrder = () => listActiveServices().map((s) => s.id);
const error = (r: ReturnType<typeof updateService>) => (r.ok ? "ok" : r.error);

/** Дать услуге фото и текст карточки напрямую — фикстура (загрузки фото ещё нет) */
function giveCard(id: string) {
  const media = db.prepare("SELECT id FROM media ORDER BY id LIMIT 1").get() as { id: number };
  db.prepare("INSERT OR IGNORE INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 0)").run(id, media.id);
  db.prepare("UPDATE services SET detail_description = COALESCE(detail_description, 'Текст карточки для проверки') WHERE id = ?").run(id);
}

function scenarios() {
  const start = publishedCounts();
  check("исходно после переноса: ключевых 4, расширенных 0", start.key === 4 && start.expanded === 0, start);

  // Демо-тексты парковки (133) и трансфера (122 знака) длиннее общего лимита карточки (120): скрытую услугу с таким
  // текстом снова показать нельзя, пока владелец его не сократит, — сценарии «скрыть и вернуть» начинаются с сокращённых
  db.prepare("UPDATE services SET detail_description = ? WHERE id = ?").run("Оставьте автомобиль рядом с отелем. Место можно запросить заранее.", "svc_amenity_parking");
  db.prepare("UPDATE services SET detail_description = ? WHERE id = ?").run("Встретим в аэропорту или на вокзале и довезём прямо до отеля.", "transfer");

  // ── показ на сайте: скрыть и вернуть ──
  const wifi = "svc_amenity_wifi";
  const prepared = update(wifi, {
    facts: [{ key: "hours", value: "24/7" }, { key: "location", value: "Во всём отеле" }],
    public: { popupEnabled: true, popupDescription: "Подробности о Wi-Fi", popupAction: "contact" },
  });
  check("обычная: факты и подробности сохраняются", prepared.ok, prepared);
  const before = { row: raw(wifi), facts: factsOf(wifi) };
  const hidden = update(wifi, { public: { visible: false } });
  const hiddenRow = raw(wifi);
  check(
    "скрыть с сайта: представление, категория, факты и подробности на месте; места в списке нет (шаг C5)",
    hidden.ok &&
      hiddenRow.public_visible === 0 &&
      hiddenRow.category_sort_order === null &&
      ["representation", "category_key", "key_sort_order", "popup_enabled", "popup_description", "popup_action"].every(
        (c) => hiddenRow[c] === before.row[c]
      ) &&
      JSON.stringify(factsOf(wifi)) === JSON.stringify(before.facts),
    hiddenRow
  );
  const shown = update(wifi, { public: { visible: true } });
  const shownRow = raw(wifi);
  check(
    "вернуть на сайт: всё как было, в списке — в конце своей категории (шаг C5)",
    shown.ok &&
      shownRow.category_sort_order ===
        (db.prepare("SELECT MAX(category_sort_order) AS m FROM services WHERE public_visible = 1 AND representation = 'ordinary' AND category_key = ?").get(
          shownRow.category_key
        ) as { m: number }).m &&
      ["public_visible", "representation", "category_key", "popup_enabled", "popup_description", "popup_action"].every(
        (c) => shownRow[c] === before.row[c]
      ) &&
      JSON.stringify(factsOf(wifi)) === JSON.stringify(before.facts)
  );
  check("заявка не задета: Wi-Fi не предлагается", raw(wifi).is_active === 0);

  // ── представление ──
  const laundry = "svc_amenity_laundry";
  check("показанная без представления — отказ", error(update(laundry, { public: { representation: null } })) === "public_representation_required");
  check("обычная без категории — отказ", error(update(laundry, { public: { category: null } })) === "public_category_required");
  // Текст есть, фото нет — отказ называет именно фото
  db.prepare("UPDATE services SET detail_description = 'Текст карточки для проверки' WHERE id = ?").run(laundry);
  check("ключевая без фото — отказ", error(update(laundry, { public: { representation: "key" } })) === "key_image_required");
  const noTeaser = "svc_amenity_taxi";
  db.prepare("INSERT OR IGNORE INTO service_media (service_id, media_id, sort_order) VALUES (?, (SELECT id FROM media ORDER BY id LIMIT 1), 0)").run(noTeaser);
  check("ключевая без текста карточки — отказ", error(update(noTeaser, { public: { representation: "key" } })) === "key_teaser_required");
  const hiddenAny = update("svc_amenity_printing", { public: { visible: false, representation: null, category: null } });
  check("скрытая может быть без представления и категории", hiddenAny.ok, hiddenAny);
  // Место в конце категории — после всех, у кого она записана (и скрытых: они вернутся на своё место)
  const lastInWork = (db.prepare("SELECT MAX(category_sort_order) AS m FROM services WHERE category_key = 'work' AND id <> 'svc_amenity_printing'").get() as { m: number }).m;
  const reShown = update("svc_amenity_printing", { public: { visible: true, representation: "ordinary", category: "work" } });
  check(
    "вернуть обычной в категорию — встаёт в конец категории",
    reShown.ok && raw("svc_amenity_printing").category_sort_order === lastInWork + 1,
    { lastInWork, row: raw("svc_amenity_printing").category_sort_order }
  );
  const expandedKept = update("svc_amenity_meeting_room", { public: { visible: false, representation: "expanded" } });
  check(
    "смена представления не стирает категорию",
    expandedKept.ok && raw("svc_amenity_meeting_room").category_key === "work" && raw("svc_amenity_meeting_room").representation === "expanded"
  );

  // ── ключевые: 0 или 2–4, считаются только показанные ──
  giveCard(laundry);
  const fifth = update(laundry, { public: { representation: "key" } });
  check("пятая показанная ключевая — отказ", !fifth.ok && fifth.error === "key_count_invalid" && fifth.count === 5, fifth);
  const hiddenKey = update(laundry, { public: { visible: false, representation: "key" } });
  check("скрытая ключевая сохраняется и не занимает место", hiddenKey.ok && publishedCounts().key === 4 && raw(laundry).representation === "key");
  const edited = update(laundry, { showcase: { detailDescription: "Новый текст скрытой ключевой" } });
  check("правка скрытой ключевой при 4 показанных — можно", edited.ok);
  check("скрыть одну из 4 — можно (3)", update("svc_amenity_support", { public: { visible: false } }).ok && publishedCounts().key === 3);
  check("скрыть ещё одну — можно (2)", update("svc_amenity_parking", { public: { visible: false } }).ok && publishedCounts().key === 2);
  const one = update("transfer", { public: { visible: false } });
  check("оставить одну — отказ, ничего не записано", !one.ok && one.error === "key_count_invalid" && one.count === 1 && raw("transfer").public_visible === 1, one);
  check("вернуть до 3 — можно", update("svc_amenity_parking", { public: { visible: true } }).ok && publishedCounts().key === 3);
  check("до 4 — можно", update(laundry, { public: { visible: true } }).ok && publishedCounts().key === 4);
  // Шаг C4: места показанных — 0..N−1; показанная по одной встаёт в конец блока
  const shownOrders = (db.prepare("SELECT key_sort_order AS o FROM services WHERE public_visible = 1 AND representation = 'key' ORDER BY o").all() as { o: number }[]).map((r) => r.o);
  check("показанная по одной — в конце блока, места показанных 0..N−1", raw(laundry).key_sort_order === 3 && JSON.stringify(shownOrders) === "[0,1,2,3]", shownOrders);
  // 0 — допустимый состав: его ставит инструмент блока (C4); здесь — фикстурой, с возвратом того же состава
  const shownKeys = (db.prepare("SELECT id FROM services WHERE public_visible = 1 AND representation = 'key'").all() as { id: string }[]).map((r) => r.id);
  db.prepare("UPDATE services SET public_visible = 0 WHERE representation = 'key'").run();
  check("при 0 показанных правка скрытой ключевой — можно", update("breakfast", { showcase: { displayName: "Завтрак без спешки" } }).ok);
  const fromZero = update("breakfast", { public: { visible: true } });
  check("из 0 показать одну — отказ (стало бы 1)", !fromZero.ok && fromZero.error === "key_count_invalid" && fromZero.count === 1, fromZero);
  const restore = db.prepare("UPDATE services SET public_visible = 1 WHERE id = ?");
  for (const id of shownKeys) restore.run(id);
  check("фикстура вернула прежний состав ключевых", publishedCounts().key === shownKeys.length && shownKeys.length === 4);

  // ── расширенные: до 3 показанных ──
  const expandedIds = ["svc_amenity_cleaning", "svc_amenity_elevator", "svc_amenity_non_smoking"];
  // С C8 показанной расширенной нужно готовое содержимое страницы — фикстура, лимит проверяется прежний
  for (const id of [...expandedIds, "svc_amenity_route_help"]) fillExpandedContent(db, id);
  check(
    "три расширенных — можно",
    expandedIds.every((id) => update(id, { public: { representation: "expanded" } }).ok) && publishedCounts().expanded === 3
  );
  const fourth = update("svc_amenity_route_help", { public: { representation: "expanded" } });
  check("четвёртая расширенная — отказ", !fourth.ok && fourth.error === "expanded_limit" && fourth.count === 4, fourth);
  check("скрытая расширенная — можно и не считается", update("svc_amenity_route_help", { public: { visible: false, representation: "expanded" } }).ok && publishedCounts().expanded === 3);
  check(
    "скрыли одну — четвёртую можно показать",
    update("svc_amenity_cleaning", { public: { visible: false } }).ok && update("svc_amenity_route_help", { public: { visible: true } }).ok && publishedCounts().expanded === 3
  );

  // ── факты ──
  const pets = "svc_amenity_pets";
  const five = update(pets, {
    facts: [
      { key: "hours", value: "1" },
      { key: "booking", value: "2" },
      { key: "capacity", value: "3" },
      { key: "location", value: "4" },
      { key: "duration", value: "5" },
    ],
  });
  check("пять фактов — отказ", !five.ok && five.error === "facts_invalid" && five.problem.code === "too_many", five);
  const dup = update(pets, { facts: [{ key: "hours", value: "1" }, { key: "hours", value: "2" }] });
  check("повтор типа — отказ", !dup.ok && dup.error === "facts_invalid" && dup.problem.code === "duplicate", dup);
  const empty = update(pets, { facts: [{ key: "age", value: " " }] });
  check("пустое значение — отказ", !empty.ok && empty.error === "facts_invalid" && empty.problem.code === "value_missing", empty);
  update(pets, { facts: [{ key: "age", value: "С 18 лет" }, { key: "restriction", value: "Не больше двух" }] });
  update(pets, { facts: [{ key: "restriction", value: "Не больше двух" }, { key: "age", value: "С 18 лет" }] });
  check(
    "порядок фактов сохраняется",
    JSON.stringify(factsOf(pets)) ===
      JSON.stringify([
        { key: "restriction", value: "Не больше двух", sort_order: 0 },
        { key: "age", value: "С 18 лет", sort_order: 1 },
      ]),
    factsOf(pets)
  );
  check("убрать все факты", update(pets, { facts: [] }).ok && factsOf(pets).length === 0);
  check("справочник: незнакомый тип отклоняет ручка", !servicePatchSchema.safeParse({ facts: [{ key: "wifi", value: "x" }] }).success);
  check("ручка: больше 4 фактов — отказ", !servicePatchSchema.safeParse({ facts: Array.from({ length: 5 }, () => ({ key: "hours", value: "x" })) }).success);

  // ── «Стоимость» ──
  const excursion = "excursion";
  const auto = update(excursion, { facts: [{ key: "price", value: "999 ₽" }] });
  check("предлагаемая: «Стоимость» хранится без значения (из цены)", auto.ok && JSON.stringify(factsOf(excursion)) === JSON.stringify([{ key: "price", value: null, sort_order: 0 }]), factsOf(excursion));
  const off = update(excursion, { isActive: false });
  check("снять с заявки молча — отказ, ничего не записано", !off.ok && off.error === "facts_invalid" && off.problem.code === "price_value_required" && raw(excursion).is_active === 1, off);
  const manual = update(excursion, { isActive: false, facts: [{ key: "price", value: "от 1 500 ₽" }] });
  check("снять с заявки с ручной «Стоимостью» — можно", manual.ok && raw(excursion).is_active === 0 && factsOf(excursion)[0]?.value === "от 1 500 ₽", factsOf(excursion));
  const order = bookingOrder();
  const on = update(excursion, { isActive: true });
  check("включить в заявку: ручное значение снято, «Стоимость» — из цены", on.ok && JSON.stringify(factsOf(excursion)) === JSON.stringify([{ key: "price", value: null, sort_order: 0 }]), factsOf(excursion));
  check("включённая — в конце формы заявки, остальные на местах", JSON.stringify(bookingOrder()) === JSON.stringify([...order, excursion]), bookingOrder());
  const removed = update(excursion, { isActive: false, facts: [] });
  check("снять с заявки, убрав «Стоимость», — можно", removed.ok && factsOf(excursion).length === 0);
  check("снятая исчезла из формы заявки", !bookingOrder().includes(excursion));
  check("непредлагаемая: «Стоимость» без значения — отказ", error(update(laundry, { facts: [{ key: "price", value: "" }] })) === "facts_invalid");
  check("непредлагаемая: ручная «Стоимость» — можно", update(laundry, { facts: [{ key: "price", value: "Бесплатно" }] }).ok && factsOf(laundry)[0]?.value === "Бесплатно");
  const laundryOrder = bookingOrder();
  // Цена 0 у непредлагаемой — «не решено»: включить без явной цены нельзя, с ценой 0 — «Бесплатно»
  const undecided = update(laundry, { isActive: true });
  check("включить услугу с ценой 0 без выбора стоимости — отказ", !undecided.ok && undecided.error === "price_choice_required" && raw(laundry).is_active === 0, undecided);
  const laundryOn = update(laundry, { isActive: true, price: 0 });
  check("публичная услуга включена в заявку: в конце формы, публичное на месте", laundryOn.ok && JSON.stringify(bookingOrder()) === JSON.stringify([...laundryOrder, laundry]) && raw(laundry).public_visible === 1 && raw(laundry).representation === "key");
  check("выключить в заявке: публичное на месте", update(laundry, { isActive: false, facts: [] }).ok && raw(laundry).public_visible === 1 && !bookingOrder().includes(laundry));

  // ── подробности ──
  const baby = "svc_amenity_baby_cot";
  check("подробности без текста — отказ", error(update(baby, { public: { popupEnabled: true } })) === "popup_description_required");
  check("подробности с текстом — можно", update(baby, { public: { popupEnabled: true, popupDescription: "Кроватка до 3 лет", popupAction: "contact" } }).ok);
  const popupOff = update(baby, { public: { popupEnabled: false } });
  check("выключить подробности: текст и действие на месте", popupOff.ok && raw(baby).popup_description === "Кроватка до 3 лет" && raw(baby).popup_action === "contact");
  check("ручка: незнакомое действие — отказ", !servicePatchSchema.safeParse({ public: { popupAction: "url" } }).success);

  // ── стоимость в заявке: «Бесплатно» / «Платно» ──
  check(
    "режим: предлагаемая с ценой 0 — «Бесплатно», цена больше 0 — «Платно», непредлагаемая с 0 — не выбрано",
    serviceCostMode(true, 0) === "free" && serviceCostMode(true, 500) === "paid" && serviceCostMode(false, 500) === "paid" && serviceCostMode(false, 0) === null
  );
  const freeId = "svc_amenity_route_help";
  const freeOn = update(freeId, { isActive: true, price: 0 });
  check("бесплатная сохраняется и предлагается в заявке", freeOn.ok && raw(freeId).price === 0 && bookingOrder().includes(freeId), freeOn);
  const room = getActiveRooms()[0]!;
  const stay = { roomId: room.id, checkIn: shiftDays(hotelToday(), 120), checkOut: shiftDays(hotelToday(), 122), guests: 2 };
  const without = quoteStay({ ...stay, upsellIds: [] });
  const withFree = quoteStay({ ...stay, upsellIds: [freeId] });
  check(
    "бесплатная в заявке: сумма не растёт",
    without.ok && withFree.ok && withFree.totalPrice === without.totalPrice,
    { without, withFree }
  );
  const freeFact = update(freeId, { facts: [{ key: "price", value: null }] });
  check(
    "у бесплатной «Стоимость» — из заявки и показывается словом «Бесплатно», без «0 ₽» и способа расчёта",
    freeFact.ok && factsOf(freeId)[0]?.value === null && formatServiceCost({ price: 0, unit: "per_person_per_night" }) === "Бесплатно",
    factsOf(freeId)
  );
  check("у платной «Стоимость» — цена и способ расчёта", formatServiceCost({ price: 500, unit: "per_person_per_night" }) === "500 ₽ с человека за ночь", formatServiceCost({ price: 500, unit: "per_person_per_night" }));
  const toPaid = update(freeId, { price: 700, unit: "per_person" });
  check("Бесплатно → Платно: цена больше 0 записана", toPaid.ok && raw(freeId).price === 700 && raw(freeId).unit === "per_person");
  const toFree = update(freeId, { price: 0 });
  check("Платно → Бесплатно: записан 0, прежняя цена не хранится", toFree.ok && raw(freeId).price === 0);
  check("ручка: отрицательная цена — отказ", !servicePatchSchema.safeParse({ price: -1 }).success);
  const freeOff = update(freeId, { isActive: false });
  check("бесплатную снять с заявки молча — отказ («Стоимость» из заявки)", !freeOff.ok && freeOff.error === "facts_invalid" && raw(freeId).is_active === 1, freeOff);
  const freeManual = update(freeId, { isActive: false, facts: [{ key: "price", value: "Бесплатно для гостей" }] });
  check("снять с ручной «Стоимостью» — можно, значение владельца", freeManual.ok && factsOf(freeId)[0]?.value === "Бесплатно для гостей");
  const freeBack = update(freeId, { isActive: true, price: 0 });
  check("снова в заявку бесплатной: ручное значение снято, «Стоимость» — из заявки", freeBack.ok && factsOf(freeId)[0]?.value === null);

  // ── перенесённые услуги: правка не теряет факты, фото, категорию ──
  const breakfastBefore = { facts: factsOf("breakfast"), images: admin("breakfast").images, row: raw("breakfast") };
  check("правка цены завтрака", update("breakfast", { price: Number(breakfastBefore.row.price) + 1 }).ok);
  check(
    "у перенесённой ключевой факты, фото и место на месте",
    JSON.stringify(factsOf("breakfast")) === JSON.stringify(breakfastBefore.facts) &&
      JSON.stringify(admin("breakfast").images) === JSON.stringify(breakfastBefore.images) &&
      raw("breakfast").key_sort_order === breakfastBefore.row.key_sort_order
  );
}

function race(name: string): unknown {
  switch (name) {
    case "key-laundry":
      return updateService("svc_amenity_laundry", { public: { representation: "key", visible: true } });
    case "key-taxi":
      return updateService("svc_amenity_taxi", { public: { representation: "key", visible: true } });
    case "expanded-1":
      return updateService("svc_amenity_cleaning", { public: { representation: "expanded" } });
    case "expanded-2":
      return updateService("svc_amenity_elevator", { public: { representation: "expanded" } });
    case "expanded-3":
      return updateService("svc_amenity_non_smoking", { public: { representation: "expanded" } });
    case "prepare": {
      // 3 показанные ключевые, две готовые к показу; 2 показанные расширенные
      for (const id of ["svc_amenity_laundry", "svc_amenity_taxi"]) giveCard(id);
      db.prepare("UPDATE services SET public_visible = 0 WHERE id = 'svc_amenity_support'").run();
      db.prepare("UPDATE services SET representation = 'expanded' WHERE id IN ('svc_amenity_wifi', 'svc_amenity_luggage')").run();
      for (const id of ["svc_amenity_wifi", "svc_amenity_luggage", "svc_amenity_cleaning", "svc_amenity_elevator", "svc_amenity_non_smoking"]) fillExpandedContent(db, id);
      return publishedCounts();
    }
    case "counts":
      return publishedCounts();
    default:
      throw new Error(`неизвестная гонка ${name}`);
  }
}

const raceArg = process.argv.find((a) => a.startsWith("--race="))?.slice(7);
const at = Number(process.argv.find((a) => a.startsWith("--at="))?.slice(5) ?? 0);
if (raceArg) {
  while (Date.now() < at) {
    // общий момент старта — как одновременные запросы
  }
  console.log(`@@${JSON.stringify(race(raceArg))}`);
} else {
  scenarios();
  console.log(`@@${JSON.stringify(results)}`);
}
