import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import type { ServiceFactKey } from "@/lib/serviceFacts";

/**
 * Карта переноса публичного содержимого услуг в единую модель (задача «Страница услуг», шаг C2;
 * решения владельца от 10 октября 2026). Её читает одноразовый переход при открытии базы
 * (lib/db/servicePublicHandoff.ts) и защита удаления (lib/db/services.ts).
 *
 * Здесь только то, что нельзя вывести без догадки:
 * - какой услугой становится каждая возможность отеля (hotel_amenities) — фиксированный id;
 * - в какую системную категорию идёт группа списка «Ещё для вашего комфорта» и какую категорию
 *   выбрать пункту, стоящему в нескольких группах;
 * - к какому типу факта относится каждая известная строка короткого факта карточки.
 *
 * Возможность узнаётся по названию — тому, под которым её создал переход этапа 9 из конфига и
 * решений config/content-bootstrap.ts (сведённые формулировки там уже сведены), а не по id строки:
 * он зависит от базы. Чего нет в карте — переход не угадывает: отказ без записи.
 *
 * При адаптации под другой отель файл переписывается вместе с блоками витрины в site.config.ts.
 */

export interface AmenityServiceMapping {
  /** Название строки hotel_amenities */
  amenity: string;
  /**
   * id новой услуги: `svc_amenity_<смысл>`. Не пересекается с услугами владельца (`svc_<8 hex>`,
   * lib/db/services.ts) и с id услуг из конфига. Не меняется никогда: попадёт в заявки, если
   * услугу начнут предлагать
   */
  serviceId: string;
  /**
   * Название услуги, если оно не совпадает с названием возможности (нормализованное имя —
   * решение владельца). Нет — услуга называется как возможность
   */
  serviceName?: string;
}

export interface ServicePublicMigration {
  amenityServices: readonly AmenityServiceMapping[];
  /** Группа списка в конфиге (servicesPage.catalog.categories[].id) → системная категория */
  categoryOfGroup: Readonly<Record<string, ServiceCategoryKey>>;
  /** Обычная услуга из нескольких групп списка — её единственная категория (по id услуги) */
  categoryOfMultiGroup: Readonly<Record<string, ServiceCategoryKey>>;
  /** Короткий факт карточки (точный текст) → тип факта. Расписание всегда — «Время работы» */
  factOfDetail: Readonly<Record<string, ServiceFactKey>>;
  /**
   * Услуга, которой принадлежит прежний фиксированный тизер на странице «Услуги»
   * (servicesPage.teaser, C8): его заголовок, текст и фото один раз становятся черновым промо и
   * фото первого экрана этой услуги (lib/db/serviceExpandedHandoff.ts). null — тизер никому не
   * переносится
   */
  legacyTeaserService: string | null;
  /**
   * Услуги, которые перенос создаёт с признаком «на номер»: правило по умолчанию («разово» — на всю заявку) им не
   * подходит по смыслу. Только начальное значение новой строки: при наличии метки перенос не выполняется, и
   * существующие услуги не меняются
   */
  roomScopedServices: readonly string[];
}

export const servicePublicMigration: ServicePublicMigration = {
  amenityServices: [
    { amenity: "Парковка для гостей", serviceId: "svc_amenity_parking" },
    { amenity: "На связи 24/7", serviceId: "svc_amenity_support" },
    // «На всей территории» — уточнение пункта списка, а не имя услуги (решение владельца, C2)
    { amenity: "Быстрый Wi-Fi на всей территории", serviceId: "svc_amenity_wifi", serviceName: "Быстрый Wi-Fi" },
    { amenity: "Хранение багажа", serviceId: "svc_amenity_luggage" },
    { amenity: "Ежедневная уборка", serviceId: "svc_amenity_cleaning" },
    { amenity: "Лифт", serviceId: "svc_amenity_elevator" },
    { amenity: "Номера для некурящих", serviceId: "svc_amenity_non_smoking" },
    { amenity: "Заказ такси", serviceId: "svc_amenity_taxi" },
    { amenity: "Помощь с маршрутом", serviceId: "svc_amenity_route_help" },
    { amenity: "Поздний выезд", serviceId: "svc_amenity_late_checkout" },
    { amenity: "Рабочая зона", serviceId: "svc_amenity_workspace" },
    { amenity: "Печать документов", serviceId: "svc_amenity_printing" },
    { amenity: "Переговорная", serviceId: "svc_amenity_meeting_room" },
    { amenity: "Конференц-зал", serviceId: "svc_amenity_conference_hall" },
    { amenity: "Дополнительное место", serviceId: "svc_amenity_extra_bed" },
    { amenity: "Детская кроватка", serviceId: "svc_amenity_baby_cot" },
    { amenity: "Прачечная", serviceId: "svc_amenity_laundry" },
    { amenity: "Размещение с питомцами", serviceId: "svc_amenity_pets" },
    { amenity: "Ранний заезд", serviceId: "svc_amenity_early_checkin" },
  ],
  categoryOfGroup: {
    hotel: "hotel",
    trip: "trip",
    work: "work",
    // Группа «По запросу»: «По запросу» — это статус услуги, категория называется по умолчанию
    request: "extra",
  },
  categoryOfMultiGroup: {
    // «В отеле» и «Высокоскоростной Wi-Fi» в «Для работы»
    svc_amenity_wifi: "hotel",
    // «В отеле» и «Хранение багажа до заезда» в «Для поездки»
    svc_amenity_luggage: "trip",
    // «Поздний выезд по запросу» в «Для поездки» и «Поздний выезд» в «По запросу»
    svc_amenity_late_checkout: "extra",
  },
  factOfDetail: {
    "По предварительной заявке": "booking",
    "Количество мест ограничено": "restriction",
    "На стойке и в мессенджерах": "availability",
    "Ранний завтрак по запросу": "booking",
  },
  // Тизер «SPA и wellness» — услуга «Спа и массаж» (C8; вывод разработчика по смыслу, владелец
  // может стереть перенесённое в редакторе услуги)
  legacyTeaserService: "sauna",
  roomScopedServices: ["svc_amenity_extra_bed", "svc_amenity_baby_cot", "svc_amenity_early_checkin", "svc_amenity_late_checkout"],
};
