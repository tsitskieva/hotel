import "./requireScratchDb";
import { db } from "@/lib/db";
import { listShownKeyIds, publishedCounts, setKeyComposition, updateService } from "@/lib/db/services";
import { getKeyServiceCards } from "@/lib/showcase";
import { keyCompositionSchema, servicePatchSchema } from "@/lib/validation";

/**
 * Сценарии блока «Ключевые услуги» (шаг C4) на копии новой базы после переноса C2. Запускает
 * scripts/key-services-check.ts с DATABASE_PATH копии; сценарии идут по порядку на одной базе.
 * Результат — JSON-строка в stdout. Режим `--race=<имя> --at=<ms>` — одна правка для гонки.
 */

const results: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: unknown): void {
  results.push({ name, ok, ...(ok || detail === undefined ? {} : { detail: JSON.stringify(detail).slice(0, 500) }) });
}

const raw = (id: string) => db.prepare("SELECT * FROM services WHERE id = ?").get(id) as Record<string, unknown>;
const factsOf = (id: string) => db.prepare("SELECT fact_key, value, sort_order FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id);
const mediaOf = (id: string) => db.prepare("SELECT media_id, sort_order, alt FROM service_media WHERE service_id = ? ORDER BY sort_order").all(id);
const cardIds = () => getKeyServiceCards().map((c) => c.id);
const shownOrders = () =>
  (db.prepare("SELECT key_sort_order AS o FROM services WHERE public_visible = 1 AND representation = 'key' ORDER BY o").all() as { o: number }[]).map((r) => r.o);
/** Всё, что может задеть запись состава: публичные поля услуг, факты, фото */
const snapshot = () =>
  JSON.stringify([
    db.prepare("SELECT id, public_visible, representation, key_sort_order, category_key, category_sort_order, is_active, updated_at FROM services ORDER BY id").all(),
    db.prepare("SELECT * FROM service_facts ORDER BY service_id, sort_order").all(),
    db.prepare("SELECT * FROM service_media ORDER BY service_id, sort_order").all(),
  ]);
const set = (ids: string[]) => setKeyComposition(ids, listShownKeyIds());

/** Фикстура: фото и текст карточки (загрузки фото ещё нет) */
function giveCard(id: string) {
  const media = db.prepare("SELECT id FROM media ORDER BY id LIMIT 1").get() as { id: number };
  db.prepare("INSERT OR IGNORE INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 0)").run(id, media.id);
  db.prepare("UPDATE services SET detail_description = COALESCE(detail_description, 'Текст карточки для проверки') WHERE id = ?").run(id);
}

function scenarios() {
  const start = listShownKeyIds();
  check("исходно: ключевые из переноса по порядку", JSON.stringify(start) === JSON.stringify(["breakfast", "svc_amenity_parking", "transfer", "svc_amenity_support"]), start);
  check("сайт: те же карточки в том же порядке", JSON.stringify(cardIds()) === JSON.stringify(start), cardIds());

  // ── публичный читатель: поля карточки ──
  const [breakfast] = getKeyServiceCards();
  check(
    "карточка: заголовок карточки, текст, фото с подписью, статус",
    breakfast?.title === "Завтрак без спешки" &&
      breakfast.description.length > 0 &&
      breakfast.image?.src === "/images/services/breakfest.png" &&
      breakfast.image.alt === "Завтрак у окна в ресторане отеля" &&
      breakfast.status === "paid",
    breakfast
  );
  check(
    "карточка: первые 2 факта по порядку (третий — только в окне подробностей), «Стоимость» из цены заявки",
    JSON.stringify(breakfast?.facts.map((f) => [f.key, f.value, f.icon])) ===
      JSON.stringify([
        ["hours", "Ежедневно 7:30–11:00", "clock"],
        ["price", "500 ₽ с человека за ночь", "wallet"],
      ]),
    breakfast?.facts
  );
  const parking = getKeyServiceCards()[1]!;
  check("услуга из возможности отеля: заголовок — название, факты типизированные", parking.title === "Парковка для гостей" && parking.facts.length === 2 && parking.status === "on_request", parking);
  check("на карточке нет прежних строк расписания и фактов (нет полей schedule/details/note)", !("schedule" in parking) && !("details" in parking) && !("note" in parking));
  db.prepare("UPDATE services SET display_name = NULL WHERE id = 'breakfast'").run();
  check("заголовок пуст — название услуги", getKeyServiceCards()[0]?.title === "Завтрак «шведский стол»");
  db.prepare("UPDATE services SET display_name = 'Завтрак без спешки' WHERE id = 'breakfast'").run();

  // ── сайт не читает прежний блок ──
  const before = JSON.stringify(getKeyServiceCards());
  db.prepare("DELETE FROM showcase_placements WHERE block = 'services_featured'").run();
  db.prepare("UPDATE hotel_amenities SET detail_description = 'Прежний текст', card_status = 'paid', schedule = 'Прежнее расписание'").run();
  db.prepare("UPDATE services SET schedule = 'Прежнее расписание', details = '[\"Прежний факт\"]', note = 'Прежнее примечание'").run();
  check("правка прежнего блока (строки, возможности, расписание, факты-строки) не меняет карточки", JSON.stringify(getKeyServiceCards()) === before);

  // ── состав: 0 ──
  const facts = Object.fromEntries(start.map((id) => [id, JSON.stringify([factsOf(id), mediaOf(id), raw(id).detail_description])]));
  const zero = set([]);
  check("0 — можно: блока на сайте нет", zero.ok && listShownKeyIds().length === 0 && getKeyServiceCards().length === 0, zero);
  check(
    "убранные из блока — скрытые ключевые, факты, фото и текст на месте",
    start.every((id) => raw(id).public_visible === 0 && raw(id).representation === "key" && JSON.stringify([factsOf(id), mediaOf(id), raw(id).detail_description]) === facts[id])
  );
  check("скрытые ключевые лимит не занимают", publishedCounts().key === 0);

  // ── 1 и 0 → 2 ──
  const snap1 = snapshot();
  const single = set(["breakfast"]);
  check("1 — отказ, ничего не записано", !single.ok && single.error === "key_count_invalid" && single.count === 1 && snapshot() === snap1, single);
  const two = set(["transfer", "breakfast"]);
  check("0 → 2 одним сохранением", two.ok && JSON.stringify(cardIds()) === JSON.stringify(["transfer", "breakfast"]), cardIds());
  check("места 0..N−1 по порядку", JSON.stringify([raw("transfer").key_sort_order, raw("breakfast").key_sort_order]) === "[0,1]");
  check("3 — можно", set(["transfer", "breakfast", "svc_amenity_parking"]).ok && cardIds().length === 3);
  check("4 — можно", set(["transfer", "breakfast", "svc_amenity_parking", "svc_amenity_support"]).ok && cardIds().length === 4);
  const laundry = "svc_amenity_laundry";
  giveCard(laundry);
  const snap5 = snapshot();
  const five = set([...listShownKeyIds(), laundry]);
  check("5 — отказ, ничего не записано", !five.ok && five.error === "key_count_invalid" && five.count === 5 && snapshot() === snap5, five);

  // ── порядок ──
  const reversed = [...listShownKeyIds()].reverse();
  check("порядок сохраняется и меняется", set(reversed).ok && JSON.stringify(cardIds()) === JSON.stringify(reversed) && JSON.stringify(shownOrders()) === "[0,1,2,3]");

  // ── 4 → другой состав 4: одну убрать, другую добавить, порядок сменить ──
  const laundryBefore = { category: raw(laundry).category_key, categoryOrder: raw(laundry).category_sort_order, facts: JSON.stringify(factsOf(laundry)) };
  const supportBefore = JSON.stringify([factsOf("svc_amenity_support"), mediaOf("svc_amenity_support"), raw("svc_amenity_support").detail_description]);
  const swap = set([laundry, "breakfast", "transfer", "svc_amenity_parking"]);
  check("4 → другой состав 4 одним сохранением", swap.ok && JSON.stringify(cardIds()) === JSON.stringify([laundry, "breakfast", "transfer", "svc_amenity_parking"]), cardIds());
  check(
    "обычная, выбранная в блок, — ключевая на сайте; категория и факты на месте, место в списке «Ещё для вашего комфорта» освобождено (шаг C5)",
    raw(laundry).representation === "key" &&
      raw(laundry).public_visible === 1 &&
      raw(laundry).category_key === laundryBefore.category &&
      laundryBefore.categoryOrder !== null &&
      raw(laundry).category_sort_order === null &&
      JSON.stringify(factsOf(laundry)) === laundryBefore.facts
  );
  check(
    "убранная — скрытая ключевая, данные на месте",
    raw("svc_amenity_support").public_visible === 0 &&
      raw("svc_amenity_support").representation === "key" &&
      JSON.stringify([factsOf("svc_amenity_support"), mediaOf("svc_amenity_support"), raw("svc_amenity_support").detail_description]) === supportBefore
  );
  check("заявку не трогает: прачечная не предлагается", raw(laundry).is_active === 0);

  // ── отказы ──
  const taxi = "svc_amenity_taxi";
  db.prepare("INSERT OR IGNORE INTO service_media (service_id, media_id, sort_order) VALUES (?, (SELECT id FROM media ORDER BY id LIMIT 1), 0)").run(taxi);
  const snapRefuse = snapshot();
  const current = listShownKeyIds();
  const noTeaser = set([...current.slice(0, 3), taxi]);
  check("без текста карточки — отказ, ничего не записано", !noTeaser.ok && noTeaser.error === "key_teaser_required" && noTeaser.id === taxi && snapshot() === snapRefuse, noTeaser);
  const elevator = "svc_amenity_elevator";
  db.prepare("UPDATE services SET detail_description = 'Текст лифта' WHERE id = ?").run(elevator);
  const snapImage = snapshot();
  const noImage = set([...current.slice(0, 3), elevator]);
  check("без фото — отказ, ничего не записано", !noImage.ok && noImage.error === "key_image_required" && noImage.id === elevator && snapshot() === snapImage, noImage);
  const unknown = set([...current.slice(0, 3), "svc_nothere"]);
  check("несуществующая — отказ", !unknown.ok && unknown.error === "not_found", unknown);
  const dup = set([current[0]!, current[0]!, current[1]!]);
  check("повтор — отказ", !dup.ok && dup.error === "duplicate", dup);
  // Первые три верны, четвёртая — нет: ни скрытия, ни показа, ни мест
  const partial = set(["svc_amenity_support", "breakfast", "transfer", taxi]);
  check("частичная ошибка — ничего не записано", !partial.ok && snapshot() === snapImage, partial);
  const stale = setKeyComposition(["breakfast", "transfer"], ["breakfast", "svc_amenity_support"]);
  check("устаревший состав — stale, ничего не записано", !stale.ok && stale.error === "stale" && snapshot() === snapImage, stale);
  check("ручка: чужие поля и не список — отказ", !keyCompositionSchema.safeParse({ ids: [], expected: [], extra: 1 }).success && !keyCompositionSchema.safeParse({ ids: "breakfast", expected: [] }).success);

  // ── правка одной услуги не обходит правило ──
  set(["breakfast", "transfer"]);
  const hideOne = updateService("transfer", { public: { visible: false } });
  check("правка одной: оставить одну ключевую — отказ", !hideOne.ok && hideOne.error === "key_count_invalid", hideOne);
  const showOne = updateService("svc_amenity_parking", { public: { visible: true } });
  check("правка одной: показать скрытую ключевую — в конец блока", showOne.ok && JSON.stringify(cardIds()) === JSON.stringify(["breakfast", "transfer", "svc_amenity_parking"]) && JSON.stringify(shownOrders()) === "[0,1,2]");
  const hideMiddle = updateService("transfer", { public: { visible: false } });
  check("правка одной: скрыть из середины — места снова 0..N−1", hideMiddle.ok && JSON.stringify(shownOrders()) === "[0,1]" && JSON.stringify(cardIds()) === JSON.stringify(["breakfast", "svc_amenity_parking"]));

  // ── стоимость на карточке ──
  set(["breakfast", "svc_amenity_parking", laundry]);
  updateService(laundry, { isActive: true, price: 0, facts: [{ key: "price", value: null }] });
  check("бесплатная предлагаемая: «Стоимость» — «Бесплатно»", getKeyServiceCards().find((c) => c.id === laundry)?.facts[0]?.value === "Бесплатно", getKeyServiceCards().find((c) => c.id === laundry));
  updateService("svc_amenity_parking", { facts: [{ key: "price", value: "от 300 ₽ в сутки" }, { key: "hours", value: "24/7" }] });
  check("непредлагаемая: «Стоимость» — значение владельца", getKeyServiceCards().find((c) => c.id === "svc_amenity_parking")?.facts[0]?.value === "от 300 ₽ в сутки");
  updateService("breakfast", {
    facts: [
      { key: "hours", value: "Ежедневно 7:30–11:00" },
      { key: "price", value: null },
      { key: "booking", value: "Ранний завтрак по запросу" },
      { key: "location", value: "Ресторан на втором этаже" },
    ],
  });
  // Услуга хранит четыре факта; карточка показывает первые 2 по порядку, окно подробностей — все
  check(
    "четыре факта у услуги — на карточке первые 2 по порядку",
    JSON.stringify(getKeyServiceCards()[0]?.facts.map((f) => f.key)) === JSON.stringify(["hours", "price"]),
    getKeyServiceCards()[0]?.facts
  );

  // ── текст ключевой карточки — до 300 символов (на сайте сейчас: завтрак, парковка, прачечная) ──
  const t300 = "а".repeat(300);
  const t301 = "а".repeat(301);
  const teaserOf = (id: string) => String(raw(id).detail_description ?? "");
  const was = teaserOf(laundry);
  const long1 = updateService(laundry, { showcase: { detailDescription: t301 } });
  check("показанная ключевая: 301 символ — отказ, текст прежний", !long1.ok && long1.error === "key_teaser_too_long" && teaserOf(laundry) === was, long1);
  const exact = updateService(laundry, { showcase: { detailDescription: t300 } });
  check("показанная ключевая: ровно 300 — можно", exact.ok && teaserOf(laundry).length === 300, exact);
  check("на сайте — все 300 символов", getKeyServiceCards().find((c) => c.id === laundry)?.description.length === 300);
  updateService(laundry, { public: { visible: false } });
  const hiddenLong = updateService(laundry, { showcase: { detailDescription: t301 } });
  check("скрытая ключевая хранит 301 символ, без обрезки", hiddenLong.ok && teaserOf(laundry) === t301, hiddenLong);
  const snapLong = snapshot();
  const batchLong = set([...listShownKeyIds(), laundry]);
  check("состав блока: ключевая с текстом длиннее 300 — отказ, ничего не записано", !batchLong.ok && batchLong.error === "key_teaser_too_long" && snapshot() === snapLong, batchLong);
  const showLong = updateService(laundry, { public: { visible: true } });
  check("правка одной: показать ключевую с текстом длиннее 300 — отказ", !showLong.ok && showLong.error === "key_teaser_too_long" && raw(laundry).public_visible === 0, showLong);
  const ordinaryLong = updateService("svc_amenity_wifi", { showcase: { detailDescription: t301 } });
  check("обычная на сайте хранит 301 символ, без обрезки", ordinaryLong.ok && teaserOf("svc_amenity_wifi") === t301, ordinaryLong);
  check("ручка не ограничивает поле 300 символами вообще (только показ ключевой)", servicePatchSchema.safeParse({ showcase: { detailDescription: t301 } }).success);
  updateService(laundry, { showcase: { detailDescription: t300 } });
  check("сократили до 300 — снова можно в блок", set([...listShownKeyIds(), laundry]).ok && listShownKeyIds().includes(laundry));

  // ── недопустимая одна (ручная правка базы) — блока нет ──
  db.prepare("UPDATE services SET public_visible = 0 WHERE id IN ('svc_amenity_parking', ?)").run(laundry);
  check("одна показанная в базе — блока на сайте нет", getKeyServiceCards().length === 0);
}

function race(name: string): unknown {
  switch (name) {
    case "prepare":
      giveCard("svc_amenity_laundry");
      giveCard("svc_amenity_taxi");
      return listShownKeyIds();
    case "a":
      return setKeyComposition(["breakfast", "transfer"], ["breakfast", "svc_amenity_parking", "transfer", "svc_amenity_support"]);
    case "b":
      return setKeyComposition(
        ["svc_amenity_laundry", "svc_amenity_taxi", "breakfast", "svc_amenity_support", "transfer"].slice(0, 4),
        ["breakfast", "svc_amenity_parking", "transfer", "svc_amenity_support"]
      );
    case "c":
      return setKeyComposition(["svc_amenity_support", "svc_amenity_parking", "breakfast"], ["breakfast", "svc_amenity_parking", "transfer", "svc_amenity_support"]);
    case "state":
      return { shown: listShownKeyIds(), orders: shownOrders(), cards: cardIds() };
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
