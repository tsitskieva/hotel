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
    "карточка: до 3 фактов по порядку (все три факта завтрака), «Стоимость» из цены заявки",
    JSON.stringify(breakfast?.facts.map((f) => [f.key, f.value, f.icon])) ===
      JSON.stringify([
        ["hours", "Ежедневно 7:30–11:00", "clock"],
        ["price", "500 ₽ с человека за ночь", "wallet"],
        ["booking", "Ранний завтрак по запросу", "booking"],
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

  // ── прежний текст длиннее общего лимита (демо: парковка 133, трансфер 122 знака) ──
  // Уже показанные остаются в блоке и показываются целиком; порядок блока меняется без отказа
  check(
    "карточка с прежним текстом длиннее лимита показывается целиком, не обрезана",
    getKeyServiceCards().some((c) => c.id === "svc_amenity_parking" && c.description.length === 133)
  );
  const reorderLegacy = set([...start].reverse());
  check("порядок блока с прежними длинными текстами меняется без отказа", reorderLegacy.ok && JSON.stringify(cardIds()) === JSON.stringify([...start].reverse()), reorderLegacy);
  check("и возвращается", set(start).ok);
  const factsUntouched = updateService("svc_amenity_parking", { description: "Парковка — правка другого поля" });
  check("правка другого поля показанной ключевой с прежним длинным текстом проходит", factsUntouched.ok, factsUntouched);
  // Владелец сокращает длинные демо-тексты (дальше сценарии работают с допустимыми)
  const shorten = db.prepare("UPDATE services SET detail_description = ? WHERE id = ?");
  shorten.run("Оставьте автомобиль рядом с отелем. Место можно запросить заранее.", "svc_amenity_parking");
  shorten.run("Встретим в аэропорту или на вокзале и довезём прямо до отеля.", "transfer");

  // ── подробности (окно) у ключевой не бывают ──
  const popupOn = updateService("breakfast", { public: { popupEnabled: true, popupDescription: "Текст окна" } });
  check("включить подробности ключевой — отказ", !popupOn.ok && popupOn.error === "popup_not_for_key", popupOn);
  db.prepare("UPDATE services SET popup_enabled = 1, popup_description = 'Прежний текст окна', popup_action = 'contact' WHERE id = 'breakfast'").run();
  const legacyPopupCard = getKeyServiceCards().find((c) => c.id === "breakfast") as Record<string, unknown> | undefined;
  check("прежние подробности ключевой: карточка без окна, данные в колонках на месте", !!legacyPopupCard && !("popup" in legacyPopupCard) && raw("breakfast").popup_description === "Прежний текст окна");
  const touchLegacyPopup = updateService("breakfast", { description: "Завтрак — правка другого поля" });
  check("правка другого поля ключевой с прежними подробностями проходит, подробности не тронуты", touchLegacyPopup.ok && raw("breakfast").popup_enabled === 1 && raw("breakfast").popup_description === "Прежний текст окна", touchLegacyPopup);
  db.prepare("UPDATE services SET popup_enabled = 0, popup_description = NULL, popup_action = 'none' WHERE id = 'breakfast'").run();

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
    ],
  });
  check("три факта у ключевой — все на карточке", JSON.stringify(getKeyServiceCards()[0]?.facts.map((f) => f.key)) === JSON.stringify(["hours", "price", "booking"]));
  const four = updateService("breakfast", {
    facts: [
      { key: "hours", value: "Ежедневно 7:30–11:00" },
      { key: "price", value: null },
      { key: "booking", value: "Ранний завтрак по запросу" },
      { key: "location", value: "Ресторан на втором этаже" },
    ],
  });
  check("четвёртый факт у показанной ключевой — отказ, набор прежний", !four.ok && four.error === "key_facts_too_many" && factsOf("breakfast").length === 3, four);
  // Прежние данные (четыре факта): карточка показывает первые три, остальное хранится, правки других полей проходят
  db.prepare("INSERT INTO service_facts (service_id, fact_key, value, sort_order) VALUES ('breakfast', 'location', 'Ресторан на втором этаже', 3)").run();
  check("прежние четыре факта: на карточке первые три, четвёртый хранится", getKeyServiceCards()[0]?.facts.length === 3 && factsOf("breakfast").length === 4);
  const otherEdit = updateService("breakfast", { description: "Завтрак — другая правка" });
  check("правка другого поля с прежними четырьмя фактами проходит", otherEdit.ok, otherEdit);
  db.prepare("DELETE FROM service_facts WHERE service_id = 'breakfast' AND fact_key = 'location'").run();

  // ── текст ключевой карточки — до 120 символов (общий лимит ключевой и расширенной) ──
  const t120 = "а".repeat(120);
  const t121 = "а".repeat(121);
  const teaserOf = (id: string) => String(raw(id).detail_description ?? "");
  const was = teaserOf(laundry);
  const long1 = updateService(laundry, { showcase: { detailDescription: t121 } });
  check("показанная ключевая: 121 символ — отказ, текст прежний", !long1.ok && long1.error === "key_teaser_too_long" && teaserOf(laundry) === was, long1);
  const exact = updateService(laundry, { showcase: { detailDescription: t120 } });
  check("показанная ключевая: ровно 120 — можно", exact.ok && teaserOf(laundry).length === 120, exact);
  check("на сайте — все 120 символов", getKeyServiceCards().find((c) => c.id === laundry)?.description.length === 120);
  updateService(laundry, { public: { visible: false } });
  const hiddenLong = updateService(laundry, { showcase: { detailDescription: t121 } });
  check("новый текст длиннее лимита отклоняется и у скрытой", !hiddenLong.ok && hiddenLong.error === "key_teaser_too_long", hiddenLong);
  // Прежний длинный текст (осталось от старого лимита 300) хранится как есть — через базу, как у настоящих данных
  db.prepare("UPDATE services SET detail_description = ? WHERE id = ?").run("а".repeat(250), laundry);
  const snapLong = snapshot();
  const batchLong = set([...listShownKeyIds(), laundry]);
  check("состав блока: впервые показываемая с прежним текстом длиннее 120 — отказ, ничего не записано", !batchLong.ok && batchLong.error === "key_teaser_too_long" && snapshot() === snapLong, batchLong);
  const showLong = updateService(laundry, { public: { visible: true } });
  check("правка одной: показать ключевую с прежним текстом длиннее 120 — отказ", !showLong.ok && showLong.error === "key_teaser_too_long" && raw(laundry).public_visible === 0, showLong);
  const ordinaryLong = updateService("svc_amenity_wifi", { description: "Обычная услуга не упирается в текст карточки" });
  check("обычная услуга лимита текста карточки не знает", ordinaryLong.ok, ordinaryLong);
  check("ручка хранит поле до предела хранения (лимит показа проверяет запись)", servicePatchSchema.safeParse({ showcase: { detailDescription: t121 } }).success);
  updateService(laundry, { showcase: { detailDescription: t120 } });
  check("сократили до 120 — снова можно в блок", set([...listShownKeyIds(), laundry]).ok && listShownKeyIds().includes(laundry));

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
