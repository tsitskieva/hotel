import { listRoomCategoriesForAdmin, createRoomCategoryDraft, publishRoomCategory, updateRoomCategory } from "@/lib/db/rooms";
import { DB_PATH } from "@/lib/db/path";

/**
 * ОДНОРАЗОВОЕ добавление семи категорий номеров в действующую локальную базу (для наполнения /rooms и /booking).
 * Не часть приложения, миграций и сида: запускается вручную, ничего не делает без `--apply`.
 *
 *   npx tsx --env-file=.env scripts/add-booking-categories.ts            # план: база, существующие категории, что добавится
 *   npx tsx --env-file=.env scripts/add-booking-categories.ts --apply    # добавить (перед этим — media:backup)
 *
 * Работает только штатными функциями lib/db/rooms.ts (черновик → правка → первая публикация): зеркало для отката,
 * порядок, адреса и проверки те же, что в админке. Существующие категории, цены, наличие и брони не меняются.
 * Повторный запуск дублей не создаёт: категория с тем же названием пропускается. «Инвентарь» — число номеров
 * категории (`unitsCount`), других физических номеров в модели нет. Фото — уже загруженные у существующих
 * категорий (одна строка media может стоять у нескольких категорий); новые файлы не ищутся и не создаются.
 */

interface Plan {
  name: string;
  capacity: number;
  units: number;
  price: number;
  description: string;
  area: string;
  beds: string;
  rooms?: string;
  /** Чьи фото использовать: индекс существующей категории по порядку */
  photoFrom: number;
}

const PLAN: Plan[] = [
  { name: "Стандарт Twin", capacity: 2, units: 4, price: 6200, area: "22 м²", beds: "2 односпальные", description: "Номер с двумя раздельными кроватями для друзей и коллег.", photoFrom: 0 },
  { name: "Улучшенный двухместный", capacity: 2, units: 3, price: 7400, area: "27 м²", beds: "King Size", description: "Просторный номер с большой кроватью и зоной отдыха у окна.", photoFrom: 1 },
  { name: "Комфорт", capacity: 3, units: 3, price: 8600, area: "30 м²", beds: "King Size + диван", description: "Номер для небольшой компании или семьи с одним ребёнком.", photoFrom: 2 },
  { name: "Семейный", capacity: 4, units: 2, price: 10200, area: "38 м²", beds: "King Size + 2 места", rooms: "2 комнаты", description: "Две комнаты и место для четверых гостей.", photoFrom: 0 },
  { name: "Полулюкс", capacity: 3, units: 2, price: 11800, area: "42 м²", beds: "King Size + диван", description: "Спальня и гостиная зона в одном пространстве.", photoFrom: 1 },
  { name: "Люкс с террасой", capacity: 4, units: 2, price: 14500, area: "50 м²", beds: "King Size + диван", rooms: "спальня + гостиная", description: "Отдельная гостиная и терраса с видом на город.", photoFrom: 2 },
  { name: "Апартаменты", capacity: 4, units: 2, price: 16800, area: "62 м²", beds: "King Size + 2 места", rooms: "2 спальни", description: "Две спальни, гостиная и всё для длительного проживания.", photoFrom: 1 },
];

const apply = process.argv.includes("--apply");
const existing = listRoomCategoriesForAdmin();
const norm = (value: string | null) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

console.log(`База: ${DB_PATH}`);
console.log(`Категорий сейчас: ${existing.length} (опубликовано ${existing.filter((c) => c.status === "published").length}, в продаже ${existing.filter((c) => c.isActive).length})`);
for (const category of existing) {
  const f = category.fields;
  console.log(`  - ${f.name} · ${f.capacity} гост. · ${f.unitsCount} ном. · ${f.pricePerNight} ₽ · фото ${category.images.length} · ${category.status}${category.isActive ? "" : " (не в продаже)"}`);
}

// Фото берём у существующих опубликованных категорий с фото, в их порядке
const donors = existing.filter((category) => category.status === "published" && category.images.length > 0);
if (donors.length === 0) throw new Error("Нет существующих категорий с фото — брать фото неоткуда");
const amenityDonor = existing.find((category) => category.amenityIds.length > 0);
const group = existing.find((category) => category.fields.catalogGroup)?.fields.catalogGroup ?? null;

const todo = PLAN.filter((item) => !existing.some((category) => norm(category.fields.name) === norm(item.name)));
console.log(`\nК добавлению: ${todo.length} из ${PLAN.length}${todo.length === 0 ? " (всё уже есть)" : ""}`);
for (const item of todo) console.log(`  + ${item.name} · до ${item.capacity} · ${item.units} ном. · ${item.price} ₽`);

if (!apply) {
  console.log("\nПлан показан. Для записи добавьте --apply.");
  process.exit(0);
}

for (const item of todo) {
  const { id } = createRoomCategoryDraft(item.name);
  const donor = donors[item.photoFrom % donors.length];
  const specs = [
    { key: "area" as const, value: item.area },
    { key: "capacity" as const, value: null },
    { key: "beds" as const, value: item.beds },
    ...(item.rooms ? [{ key: "rooms" as const, value: item.rooms }] : []),
  ].slice(0, 4);
  const updated = updateRoomCategory(id, {
    pricePerNight: item.price,
    capacity: item.capacity,
    unitsCount: item.units,
    description: item.description,
    ...(group ? { catalogGroup: group } : {}),
    cardSpecs: specs,
    ...(amenityDonor ? { amenityIds: amenityDonor.amenityIds } : {}),
    media: { expected: [], items: donor.images.map((image) => ({ mediaId: image.mediaId, alt: null })) },
  });
  if (!updated.ok) throw new Error(`«${item.name}»: правка отклонена (${updated.error}); черновик ${id} оставлен`);
  const published = publishRoomCategory(id);
  if (!published.ok) throw new Error(`«${item.name}»: публикация отклонена (${published.error}); черновик ${id} оставлен`);
  console.log(`  + добавлена «${item.name}» (${id})`);
}
console.log("\nГотово.");
