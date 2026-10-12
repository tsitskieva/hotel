/**
 * Пределы загрузки и параметры мастера изображений (задача C7, M2). Только числа и строки, без
 * импортов: файл читают и сервер, и next.config.ts, и проверки.
 *
 * Значения — предварительные лимиты принятого плана C7. Что подтверждается замерами на окружении,
 * похожем на рабочий сервер (пиковая память на 50 Мп, время холодного варианта у оптимизатора),
 * помечено «замер».
 */

/** Размер загружаемого файла, байт (сам файл, не multipart: тело запроса — файл целиком) */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
/** Пикселей во входном файле (замер: пиковая память на 50 Мп PNG при потолке службы 600 МБ) */
export const MAX_INPUT_PIXELS = 50_000_000;
/** Длинная и короткая сторона входного файла, px */
export const MAX_INPUT_SIDE = 12_000;

/** Длинная сторона мастера, px: пропорции сохраняются, меньший файл не увеличивается */
export const MASTER_MAX_SIDE = 3200;
/** Качество JPEG-мастера (mozjpeg) и WebP-мастера с прозрачностью */
export const MASTER_JPEG_QUALITY = 90;
export const MASTER_WEBP_QUALITY = 90;
export const MASTER_WEBP_ALPHA_QUALITY = 100;

/** Загрузок одновременно (чтение тела + ожидание + обработка); сверх — сразу 503 */
export const UPLOAD_ADMISSION_SLOTS = 2;
/** Обработок sharp одновременно: общая машина 1,9 ГБ, потолок службы 600 МБ */
export const UPLOAD_PROCESSING_SLOTS = 1;
/** Общий срок чтения тела, мс */
export const UPLOAD_READ_TOTAL_MS = 180_000;
/** Простой клиента без новых байтов, мс */
export const UPLOAD_READ_IDLE_MS = 20_000;
/** Ожидание слота обработки после чтения тела, мс */
export const UPLOAD_QUEUE_WAIT_MS = 60_000;
/** Таймаут sharp: останавливает пиксельную часть обработки, не чтение и не очередь, мс */
export const SHARP_TIMEOUT_SECONDS = 20;

/**
 * Потоков libvips на весь процесс. Одна константа для нашей обработки (lib/media/sharp.ts) и для
 * оптимизатора Next (experimental.imgOptConcurrency в next.config.ts): оба работают в одном
 * процессе с одним sharp, кто загрузит его первым — неважно (замер: число ядер сервера).
 */
export const SHARP_THREADS = 2;

/**
 * Предел одного исходника, который оптимизатор Next читает в память на одну отдачу
 * (images.maximumResponseBody). К лимиту загрузки отношения не имеет: мастер до 3200 px,
 * JPEG q90 — порядка 1–4 МБ; демо-PNG — до 3 МБ.
 */
export const IMAGE_OPTIMIZER_MAX_SOURCE_BYTES = 8_000_000;

/** Ширины оптимизатора: последняя = потолок мастера, выше при withoutEnlargement только дубли кэша */
export const IMAGE_DEVICE_SIZES = [640, 750, 828, 1080, 1200, 1920, 2048, 2560, MASTER_MAX_SIDE];

/** Публичный префикс и вид имени: 64 hex полного sha256 мастера + расширение по формату */
export const MEDIA_URL_PREFIX = "/media/";
export const MEDIA_FILE_NAME = /^[0-9a-f]{64}\.(jpg|webp)$/;
