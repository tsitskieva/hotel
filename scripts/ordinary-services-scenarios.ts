import "./requireScratchDb";
import { db } from "@/lib/db";
import { fillExpandedContent } from "./expandedFixture";
import { quoteStay } from "@/lib/bookingQuote";
import { hotelToday, shiftDays } from "@/lib/dates";
import { deriveModel, readLegacy } from "@/lib/contentBootstrap/derive";
import { configSources } from "@/lib/contentBootstrap/sources";
import { servicePublicMigration } from "@/config/service-public-migration";
import { siteConfig } from "@/config/site.config";
import { listServiceCategories, reorderServiceCategories, updateServiceCategory } from "@/lib/db/serviceCategories";
import {
  HOME_CARE_SERVICES,
  createService,
  listActiveServices,
  listOrdinaryByCategory,
  listShownKeyIds,
  reorderCategoryServices,
  setKeyComposition,
  updateService,
} from "@/lib/db/services";
import { getActiveRooms } from "@/lib/rooms";
import { SERVICE_CATEGORY_NAME_MAX, SERVICE_CATEGORY_TYPES } from "@/lib/serviceCategories";
import { getKeyServiceCards, getOrdinaryServiceCatalog } from "@/lib/showcase";

/**
 * Сценарии списка «Ещё для вашего комфорта» (шаг C5) на копии новой базы после переноса C2.
 * Запускает scripts/ordinary-services-check.ts с DATABASE_PATH копии; сценарии идут по порядку на
 * одной базе. Результат — JSON-строка в stdout.
 */

const results: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: unknown): void {
  results.push({ name, ok, ...(ok || detail === undefined ? {} : { detail: JSON.stringify(detail).slice(0, 600) }) });
}

const raw = (id: string) => db.prepare("SELECT * FROM services WHERE id = ?").get(id) as Record<string, unknown>;
/** Список на сайте: категория → заголовки по порядку */
const site = () => getOrdinaryServiceCatalog().map((c) => [c.key, c.title, c.items.map((i) => i.id)] as const);
const siteIds = (key: string) => getOrdinaryServiceCatalog().find((c) => c.key === key)?.items.map((i) => i.id) ?? null;
const placesIn = (key: string) =>
  (
    db
      .prepare("SELECT category_sort_order AS o FROM services WHERE public_visible = 1 AND representation = 'ordinary' AND category_key = ? ORDER BY o")
      .all(key) as { o: number }[]
  ).map((r) => r.o);
/** Места 0..N−1 в каждой категории и NULL у всех, кто не показан обычной */
function placesConsistent(): boolean {
  const stray = db
    .prepare("SELECT 1 FROM services WHERE category_sort_order IS NOT NULL AND NOT (public_visible = 1 AND representation = 'ordinary' AND category_key IS NOT NULL)")
    .get();
  return stray === undefined && SERVICE_CATEGORY_TYPES.every(({ key }) => JSON.stringify(placesIn(key)) === JSON.stringify(placesIn(key).map((_, i) => i)));
}
/** Всё, что не относится к месту в списке: контекст заявки, публичные данные, факты, фото */
const dataOf = (id: string) => {
  const { category_sort_order, updated_at, ...rest } = raw(id);
  void category_sort_order;
  void updated_at;
  return JSON.stringify([
    rest,
    db.prepare("SELECT fact_key, value, sort_order FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id),
    db.prepare("SELECT media_id, sort_order, alt FROM service_media WHERE service_id = ? ORDER BY sort_order").all(id),
  ]);
};
/** Услуги целиком — категория меняется, услуги нет */
const servicesSnapshot = () =>
  JSON.stringify([
    db.prepare("SELECT * FROM services ORDER BY id").all(),
    db.prepare("SELECT * FROM service_facts ORDER BY service_id, sort_order").all(),
    db.prepare("SELECT * FROM service_media ORDER BY service_id, sort_order").all(),
  ]);
const categoriesSnapshot = () => JSON.stringify(db.prepare("SELECT key, display_name, is_enabled, sort_order FROM service_categories ORDER BY key").all());
const booking = () => JSON.stringify(listActiveServices().map((s) => [s.id, s.price, s.unit]));
const keyCards = () => JSON.stringify(getKeyServiceCards());

function giveCard(id: string) {
  const media = db.prepare("SELECT id FROM media ORDER BY id LIMIT 1").get() as { id: number };
  db.prepare("INSERT OR IGNORE INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 0)").run(id, media.id);
  db.prepare("UPDATE services SET detail_description = COALESCE(detail_description, 'Текст карточки для проверки') WHERE id = ?").run(id);
}

function scenarios() {
  const room = getActiveRooms()[0]!;
  const stay = { roomId: room.id, checkIn: shiftDays(hotelToday(), 120), checkOut: shiftDays(hotelToday(), 122), guests: 2 };
  const quoteOf = (ids: string[]) => JSON.stringify(quoteStay({ ...stay, upsellIds: ids }));
  const quote = () => quoteOf(listActiveServices().map((s) => s.id));
  const keyStart = keyCards();
  const bookingStart = booking();
  const startIds = listActiveServices().map((s) => s.id);
  const quoteStart = quoteOf(startIds);

  // ── 1. читатель: только единая модель ──
  check(
    "исходно: категории и услуги по переносу C2, в порядке справочника",
    JSON.stringify(site()) ===
      JSON.stringify([
        ["hotel", "В отеле", ["svc_amenity_wifi", "svc_amenity_cleaning", "svc_amenity_elevator", "svc_amenity_non_smoking"]],
        ["trip", "Для поездки", ["svc_amenity_taxi", "svc_amenity_route_help", "svc_amenity_luggage"]],
        ["work", "Для работы", ["svc_amenity_workspace", "svc_amenity_printing", "svc_amenity_meeting_room", "svc_amenity_conference_hall"]],
        [
          "extra",
          "Дополнительные услуги",
          ["svc_amenity_extra_bed", "svc_amenity_baby_cot", "svc_amenity_laundry", "svc_amenity_pets", "svc_amenity_early_checkin", "svc_amenity_late_checkout"],
        ],
      ]),
    site()
  );
  const keyIds = new Set(listShownKeyIds());
  const allIds = getOrdinaryServiceCatalog().flatMap((c) => c.items.map((i) => i.id));
  check("ключевые в список не попадают, услуга — одной строкой", allIds.every((id) => !keyIds.has(id)) && new Set(allIds).size === allIds.length, allIds);
  check(
    "строка — только id и заголовок (ни статуса, ни стоимости, ни фактов)",
    getOrdinaryServiceCatalog().every((c) => c.items.every((i) => JSON.stringify(Object.keys(i)) === '["id","title"]'))
  );
  check(
    "категории — системные иконки",
    getOrdinaryServiceCatalog().every((c) => c.icon === SERVICE_CATEGORY_TYPES.find((t) => t.key === c.key)!.icon)
  );
  const legacyTitles = (siteConfig.servicesPage?.catalog?.categories ?? []).map((c) => c.title);
  check("заголовки прежних групп конфига не читаются («По запросу» → категория «Дополнительные услуги»)", !site().some(([, title]) => title === "По запросу") && legacyTitles.includes("По запросу"));

  const before = JSON.stringify(getOrdinaryServiceCatalog());
  db.exec(`INSERT INTO showcase_placements (block, group_key, hotel_amenity_id, sort_order)
           SELECT 'services_catalog', 'hotel', id, 0 FROM hotel_amenities ORDER BY id LIMIT 3`);
  db.prepare("UPDATE hotel_amenities SET name = name || ' (прежняя)'").run();
  check("прежний источник (строки блока, возможности отеля) на список не влияет", JSON.stringify(getOrdinaryServiceCatalog()) === before);
  db.exec("DELETE FROM showcase_placements WHERE block = 'services_catalog'");
  db.prepare("UPDATE hotel_amenities SET name = REPLACE(name, ' (прежняя)', '')").run();

  db.prepare("UPDATE services SET display_name = 'Wi-Fi во всём отеле' WHERE id = 'svc_amenity_wifi'").run();
  check("заголовок на сайте — display_name, если задан", getOrdinaryServiceCatalog()[0]?.items[0]?.title === "Wi-Fi во всём отеле");
  db.prepare("UPDATE services SET display_name = NULL WHERE id = 'svc_amenity_wifi'").run();
  check("иначе — название услуги", getOrdinaryServiceCatalog()[0]?.items[0]?.title === "Быстрый Wi-Fi");

  // ── 2. скрыть, переставить, вернуть ──
  const hotel = siteIds("hotel")!;
  const [first, ...rest] = hotel;
  const firstData = dataOf(first!);
  const hidden = updateService(first!, { public: { visible: false } });
  check("скрытая обычная пропадает из списка, категория остаётся", hidden.ok && JSON.stringify(siteIds("hotel")) === JSON.stringify(rest));
  check("у скрытой места нет, остальные сомкнулись 0..N−1", raw(first!).category_sort_order === null && placesConsistent(), placesIn("hotel"));
  check("админка видит скрытую в своей категории", listOrdinaryByCategory().get("hotel")?.hidden.some((i) => i.id === first) === true);
  const reversed = [...rest].reverse();
  check("порядок оставшихся меняется", reorderCategoryServices("hotel", reversed) === "ok" && JSON.stringify(siteIds("hotel")) === JSON.stringify(reversed));
  const shown = updateService(first!, { public: { visible: true } });
  check(
    "вернувшаяся — в конце категории, без дублей, места 0..N−1",
    shown.ok && JSON.stringify(siteIds("hotel")) === JSON.stringify([...reversed, first]) && placesConsistent(),
    siteIds("hotel")
  );
  check("её данные (заявка, показ, факты, фото, подробности) не изменились", dataOf(first!) === firstData);

  // ── 3. последняя в категории ──
  const trip = siteIds("trip")!;
  for (const id of trip) updateService(id, { public: { visible: false } });
  check("скрыта последняя — пустой категории на сайте нет", siteIds("trip") === null && site().length === 3, site());
  for (const id of trip) updateService(id, { public: { visible: true } });
  check("вернули по одной — категория снова на сайте, в порядке возврата", JSON.stringify(siteIds("trip")) === JSON.stringify(trip));

  // ── 4. смена категории ──
  const wifi = "svc_amenity_wifi";
  const wifiData = dataOf(wifi).replace('"category_key":"hotel"', '"category_key":"trip"');
  const moved = updateService(wifi, { public: { category: "trip" } });
  check(
    "перенос в другую категорию — в её конец, в прежней места сомкнулись",
    moved.ok && siteIds("trip")?.at(-1) === wifi && !siteIds("hotel")!.includes(wifi) && placesConsistent(),
    site()
  );
  check("при переносе данные услуги не меняются, представление — обычная", dataOf(wifi) === wifiData && raw(wifi).representation === "ordinary");
  updateService(wifi, { public: { category: "hotel" } });

  // ── 5. представление ──
  const laundry = "svc_amenity_laundry";
  giveCard(laundry);
  const keys = listShownKeyIds();
  const toKey = setKeyComposition([...keys.slice(0, 3), laundry], keys);
  check(
    "обычная → ключевая: из списка ушла, в ключевых есть, места сомкнулись",
    toKey.ok && !siteIds("extra")!.includes(laundry) && getKeyServiceCards().some((c) => c.id === laundry) && placesConsistent(),
    toKey
  );
  setKeyComposition(keys.slice(0, 3), listShownKeyIds());
  const toOrdinary = updateService(laundry, { public: { visible: true, representation: "ordinary" } });
  check(
    "ключевая → обычная: снова в своей категории, в конце, не в ключевых",
    toOrdinary.ok && siteIds("extra")?.at(-1) === laundry && !getKeyServiceCards().some((c) => c.id === laundry) && placesConsistent(),
    toOrdinary
  );
  setKeyComposition(keys, listShownKeyIds());
  fillExpandedContent(db, laundry); // C8: показанной расширенной нужно готовое содержимое страницы
  const toExpanded = updateService(laundry, { public: { representation: "expanded" } });
  check(
    "обычная → расширенная: нет ни в списке, ни в ключевых",
    toExpanded.ok && !getOrdinaryServiceCatalog().some((c) => c.items.some((i) => i.id === laundry)) && !getKeyServiceCards().some((c) => c.id === laundry),
    toExpanded
  );
  check("категория у расширенной хранится, места нет", raw(laundry).category_key === "extra" && raw(laundry).category_sort_order === null);
  updateService(laundry, { public: { representation: "ordinary" } });

  // ── 6. категории: выключение и включение ──
  const work = siteIds("work")!;
  const services = servicesSnapshot();
  check("выключение категории", updateServiceCategory("work", { enabled: false }).ok && siteIds("work") === null);
  check("услуги выключенной категории не меняются (категория, показ, места)", servicesSnapshot() === services);
  check("админка показывает их под выключенной категорией", JSON.stringify(listOrdinaryByCategory().get("work")?.shown.map((i) => i.id)) === JSON.stringify(work));
  check("включение — состав и порядок как были", updateServiceCategory("work", { enabled: true }).ok && JSON.stringify(siteIds("work")) === JSON.stringify(work));

  // ── 7. название ──
  const renamed = updateServiceCategory("trip", { name: "  Для вашего путешествия  " });
  check(
    "переименование: своё название на сайте, услуги не меняются",
    renamed.ok && getOrdinaryServiceCatalog().find((c) => c.key === "trip")?.title === "Для вашего путешествия" && servicesSnapshot() === services
  );
  check("иконка остаётся системной", getOrdinaryServiceCatalog().find((c) => c.key === "trip")?.icon === "trip");
  const snap = categoriesSnapshot();
  const taken = updateServiceCategory("work", { name: "в отеле" });
  check("название другой категории (регистр не важен) — отказ без записи", !taken.ok && taken.error === "name_taken" && categoriesSnapshot() === snap, taken);
  const long = updateServiceCategory("work", { name: "Д".repeat(SERVICE_CATEGORY_NAME_MAX + 1) });
  check("длиннее лимита — отказ без записи", !long.ok && long.error === "name_too_long" && categoriesSnapshot() === snap, long);
  const longOk = updateServiceCategory("family", { name: "Д".repeat(SERVICE_CATEGORY_NAME_MAX) });
  check("ровно лимит — можно", longOk.ok);
  updateServiceCategory("family", { name: null });
  check(
    "название по умолчанию хранится как «по умолчанию»: пусто и совпадающее",
    updateServiceCategory("trip", { name: "" }).ok &&
      updateServiceCategory("hotel", { name: "В отеле" }).ok &&
      listServiceCategories().every((c) => c.customName === null)
  );
  check("неизвестная категория — not_found", (updateServiceCategory("spa", { enabled: false }) as { error?: string }).error === "not_found");

  // ── 8. порядок категорий ──
  const inside = JSON.stringify(SERVICE_CATEGORY_TYPES.map(({ key }) => siteIds(key)));
  const order = ["extra", "work", "hotel", "trip", "family", "food", "wellness"];
  check(
    "порядок категорий на сайте меняется, порядок внутри сохраняется",
    reorderServiceCategories(order) === "ok" &&
      JSON.stringify(site().map(([key]) => key)) === JSON.stringify(["extra", "work", "hotel", "trip"]) &&
      JSON.stringify(SERVICE_CATEGORY_TYPES.map(({ key }) => siteIds(key))) === inside
  );
  const catSnap = categoriesSnapshot();
  check(
    "неполный, повторный или чужой набор категорий — отказ без записи",
    reorderServiceCategories(order.slice(1)) === "invalid" &&
      reorderServiceCategories([...order.slice(0, 6), order[0]!]) === "invalid" &&
      reorderServiceCategories([...order.slice(0, 6), "spa"]) === "invalid" &&
      categoriesSnapshot() === catSnap
  );

  // ── 9. порядок внутри категории ──
  const extra = siteIds("extra")!;
  check("порядок с устаревшим составом — stale без записи", reorderCategoryServices("extra", extra.slice(1)) === "stale" && JSON.stringify(siteIds("extra")) === JSON.stringify(extra));
  check("с чужой услугой — stale", reorderCategoryServices("extra", [...extra.slice(1), "svc_amenity_wifi"]) === "stale");

  // ── 10. пустые категории, одна категория, 0 обычных ──
  check("включённые категории без услуг на сайте не видны", !site().some(([key]) => ["family", "food", "wellness"].includes(key)));
  for (const key of ["hotel", "trip", "work"] as const) updateServiceCategory(key, { enabled: false });
  check("одна категория", JSON.stringify(site().map(([key]) => key)) === '["extra"]');
  const single = siteIds("extra")!;
  for (const id of single.slice(1)) updateService(id, { public: { visible: false } });
  check("одна услуга в категории", JSON.stringify(siteIds("extra")) === JSON.stringify(single.slice(0, 1)));
  updateServiceCategory("extra", { enabled: false });
  check("0 обычных на сайте — список пуст (блока нет)", getOrdinaryServiceCatalog().length === 0);
  check("ключевые при этом не изменились", keyCards() === keyStart);
  for (const key of ["hotel", "trip", "work", "extra"] as const) updateServiceCategory(key, { enabled: true });
  for (const id of single.slice(1)) updateService(id, { public: { visible: true } });

  // ── 11. контекст заявки ──
  const own = createService({ name: "Поздний выезд до 16:00", description: "", price: 1500, unit: "once" });
  const offered = updateService(own.id, { isActive: true, public: { visible: true, representation: "ordinary", category: "trip" } });
  check("предлагаемая в заявке обычная — в списке на сайте", offered.ok && siteIds("trip")?.at(-1) === own.id, offered);
  const bookingWithOwn = booking();
  const quoteWithOwn = quote();
  updateServiceCategory("trip", { enabled: false });
  updateService(own.id, { public: { visible: false } });
  check("скрытие с сайта и выключение категории не меняют заявку (список, цены, расчёт)", booking() === bookingWithOwn && quote() === quoteWithOwn);
  updateServiceCategory("trip", { enabled: true });
  const free = createService({ name: "Утюг в номер", description: "", price: 0, unit: "once" });
  updateService(free.id, { isActive: true, price: 0, public: { visible: true, representation: "ordinary", category: "hotel" } });
  const freeRow = getOrdinaryServiceCatalog().find((c) => c.key === "hotel")?.items.find((i) => i.id === free.id);
  check("бесплатная обычная — только заголовок, без «0 ₽» и «Бесплатно»", JSON.stringify(freeRow) === JSON.stringify({ id: free.id, title: "Утюг в номер" }), freeRow);

  // ── 12. регрессия ──
  check("места во всех категориях 0..N−1, у остальных нет", placesConsistent());
  check("ключевые: те же карточки, что в начале", keyCards() === keyStart);
  const bookingNow = JSON.parse(booking()) as unknown[];
  check(
    "заявка: прежние услуги в прежнем порядке и с прежними ценами, расчёт тот же; новые две — в конце",
    JSON.stringify(bookingNow.slice(0, -2)) === bookingStart && bookingNow.length === (JSON.parse(bookingStart) as unknown[]).length + 2 && quoteOf(startIds) === quoteStart,
    { bookingStart, bookingNow }
  );

  // ── 13. защита удаления ──
  const care = deriveModel(configSources, readLegacy(db), ["placements_home"])
    .placements.filter((p) => p.block === "home_care")
    .map((p) => ("service" in p.ref ? p.ref.service : servicePublicMigration.amenityServices.find((m) => m.amenity === (p.ref as { hotelAmenity: string }).hotelAmenity)?.serviceId))
    .sort();
  check(
    "защита удаления — ровно услуги «Сервиса и заботы» по выводу модели",
    JSON.stringify([...HOME_CARE_SERVICES].sort()) === JSON.stringify(care) && care.every(Boolean),
    { guard: [...HOME_CARE_SERVICES], care }
  );
}

scenarios();
console.log(`@@${JSON.stringify(results)}`);
