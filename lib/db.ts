import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { DB_PATH } from "@/lib/db/path";
import { runMigrations } from "@/lib/db/migrate";
import { ensureAdminSeeded, ensureServicesSeeded } from "@/lib/db/firstRun";
import { handoffHomeCare } from "@/lib/db/homeCareHandoff";
import { handoffLeisureCatalog } from "@/lib/db/leisureCatalogHandoff";
import { handoffLeisureIllustrations } from "@/lib/db/leisureIllustrationsHandoff";
import { handoffHotelContacts } from "@/lib/db/hotelContactsHandoff";
import { handoffSocialLinks } from "@/lib/db/hotelSocialLinksHandoff";
import { handoffLegalDetails } from "@/lib/db/legalDetailsHandoff";
import { handoffRestaurantHours } from "@/lib/db/restaurantHoursHandoff";
import { handoffRoomAmenities } from "@/lib/db/roomAmenitiesHandoff";
import { handoffRoomCardSpecs } from "@/lib/db/roomCardSpecsHandoff";
import { handoffRoomCategories } from "@/lib/db/roomCategoriesHandoff";
import { handoffRoomFeatures } from "@/lib/db/roomFeatureHandoff";
import { handoffRoomPhotos } from "@/lib/db/roomPhotosHandoff";
import { handoffServiceExpanded } from "@/lib/db/serviceExpandedHandoff";
import { handoffServicePublicModel } from "@/lib/db/servicePublicHandoff";
import { handoffServiceShowcase } from "@/lib/db/serviceShowcaseHandoff";

declare global {
  var __hotelDb: Database.Database | undefined;
}

function createConnection() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const database = new Database(DB_PATH);
  database.pragma("journal_mode = WAL");
  return database;
}

/**
 * SQL-функции для поиска броней. Встроенные LOWER() и LIKE регистр не игнорируют для
 * кириллицы («анна» не нашла бы «Анна»), а телефон гость и администратор пишут по-разному
 * («+7 900 000-00-05» и «9000000005») — сравниваем только цифры.
 */
function registerSqlFunctions(database: Database.Database) {
  database.function("casefold", { deterministic: true }, (value: unknown) =>
    typeof value === "string" ? value.toLocaleLowerCase("ru-RU") : value
  );
  database.function("digits", { deterministic: true }, (value: unknown) =>
    typeof value === "string" ? value.replace(/\D/g, "") : value
  );
}

/**
 * Всё идемпотентно и выполняется при каждой загрузке модуля, а не только при открытии
 * соединения: соединение переживает hot-reload в dev, а новые миграции и функции из
 * изменённого кода должны примениться без перезапуска сервера.
 *
 * Всё, что вызывается отсюда, не должно импортировать `@/lib/db` ни прямо, ни через соседей:
 * соединение передаётся параметром. При цикле этот модуль исполняется посреди импортов того
 * модуля, который первым загрузил базу, и видит его зависимости неподключёнными. Упавшее
 * исполнение Next запоминает на весь процесс: все маршруты API отдают 500 до перезапуска
 * (задача 19, lib/db/firstRun.ts).
 */
function prepareDatabase(database: Database.Database) {
  const schema = fs.readFileSync(path.join(process.cwd(), "lib/db/schema.sql"), "utf-8");
  database.exec(schema);
  runMigrations(database, schema);
  registerSqlFunctions(database);
  ensureAdminSeeded(database);
  ensureServicesSeeded(database);
  // Ядро категорий номеров: переключение базы или перенос правок старого кода (задача 20, этап 5)
  handoffRoomCategories(database);
  // Удобства номеров: один раз — из конфига в каталог, дальше конфиг не читается (этап 7).
  // После категорий: связям нужны категории
  handoffRoomAmenities(database);
  // «Главное в номере»: один раз — из конфига в колонки категории, дальше конфиг не читается
  // (этап 8). После категорий: блок — колонки их строк
  handoffRoomFeatures(database);
  // Фото категорий: один раз — из конфига в связи категорий, дальше конфиг не читается (C7). После
  // категорий и «Главного в номере»: общая с блоком строка media находится, а не создаётся заново
  handoffRoomPhotos(database);
  // Витрина услуг, возможности отеля и «Ключевые услуги»: один раз — из конфига в базу, дальше
  // конфиг витрины не читается (этап 9). После услуг (ensureServicesSeeded) и категорий
  handoffServiceShowcase(database);
  // Единая модель услуг (шаг C2): один раз — возможности отеля в услуги, «Ключевые услуги» и список
  // «Ещё для вашего комфорта» в публичные поля и факты услуг. Сайт и админка её пока не читают.
  // После витрины: берёт её возможности отеля и «Ключевые услуги»
  handoffServicePublicModel(database);
  // Прежний тизер SPA (C8): один раз — в черновое промо и фото первого экрана услуги из карты, дальше
  // конфиг тизера не читается. После услуг: пишет в их строки
  handoffServiceExpanded(database);
  // «Сервис и забота» на главной: один раз — из конфига в home_care_block и размещения блока
  // (пункты — услуги), дальше конфиг блока не читается (lib/db/homeCareHandoff.ts). После переносов
  // услуг: пункт — услуга из карты, её строка должна уже быть
  handoffHomeCare(database);
  // Характеристики карточки номера (lib/db/roomCardSpecsHandoff.ts): два одноразовых шага со
  // своими метками. Первый ('room_card_specs') включает Вместимость (значение — из системной
  // вместимости при чтении) и Площадь — ручное значение, один раз скопированное из старой колонки
  // площади. Второй ('room_card_layout') переносит старую кровать / планировку со стандартной
  // подписью в «Спальные места» / «Количество комнат». После категорий: читает их строки
  handoffRoomCardSpecs(database);
  // Контакты и расположение отеля: один раз — из конфига в hotel_contacts, дальше конфиг не
  // читается (lib/db/hotelContactsHandoff.ts). Ни от чего не зависит
  handoffHotelContacts(database);
  // Соцсети отеля: один раз — прежняя страница ВКонтакте (hotel_contacts.vk_url) в список hotel_social_links, дальше
  // прежнее поле не читается, а удалённая владельцем соцсеть не возвращается (lib/db/hotelSocialLinksHandoff.ts).
  // После контактов: читает их строку
  handoffSocialLinks(database);
  // Реквизиты организации: один раз — из конфига в legal_details, дальше конфиг не читается, а
  // очистка владельцем метку не снимает (lib/db/legalDetailsHandoff.ts). Ни от чего не зависит
  handoffLegalDetails(database);
  // «Чем заняться»: один раз — каталог объектов и выбор для главной переносятся из студийного набора в базу; прежний
  // исходный выбор, которого владелец не менял, заменяется выбором по умолчанию (одной транзакцией с меткой), изменённый
  // выбор не трогается, расхождение — отказ без записи (lib/db/leisureCatalogHandoff.ts). Ни от чего не зависит
  handoffLeisureCatalog(database);
  // Замена трёх фото CC BY-SA на сгенерированные иллюстрации в уже созданном каталоге (lib/db/leisureIllustrationsHandoff.ts, метка
  // 'leisure_illustrations'). После каталога; фото, изменённые владельцем, не трогаются
  handoffLeisureIllustrations(database);
  // Часы ресторана и завтрака: один раз — прежние структурные расписания в текст (restaurant_hours), дальше они не читаются, а
  // правки и очистка владельцем не перезаписываются (lib/db/restaurantHoursHandoff.ts). Ни от чего не зависит; пустая база строку не получает
  handoffRestaurantHours(database);
}

// Синглтон через globalThis: без него hot-reload в dev открывал бы новый
// файловый дескриптор на каждую правку и мог словить "database is locked".
export const db = globalThis.__hotelDb ?? (globalThis.__hotelDb = createConnection());
prepareDatabase(db);
