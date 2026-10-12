/**
 * Фото услуги в правке (задача C7, M4). Чистый модуль без обращений к базе и браузеру: им пользуются
 * и ручка (lib/db/services.ts, lib/validation.ts), и редактор (components/admin/services).
 *
 * Состояние фото услуги — упорядоченный список связей {mediaId, alt}. Порядок значим: первое фото —
 * главное (карточка «Ключевых услуг», окно подробностей). Подпись (alt) принадлежит связи, то есть
 * месту показа, а не файлу: тот же файл в другой услуге, в галерее номера или в блоке «Главное в
 * номере» подписывается отдельно.
 *
 * Защита от устаревшей вкладки: правка фото несёт `expected` — список, каким редактор его получил,
 * включая порядок и подписи; сервер сверяет его с текущим под той же блокировкой записи, что и
 * весь PATCH. Фото отправляются, только если владелец их менял: правка текста из другой вкладки
 * фото не затирает, а правка фото не затирает чужой текст (в PATCH только свои поля).
 */

/** Сколько фото может быть у одной услуги */
export const SERVICE_MEDIA_MAX = 10;
/** Длина подписи фото */
export const SERVICE_MEDIA_ALT_MAX = 200;

/** Связь фото с услугой в состоянии, которое сравнивают и пишут */
export interface MediaStateEntry {
  mediaId: number;
  alt: string | null;
}

/** Фото услуги для показа в редакторе: адрес файла и связь */
export interface ServiceMediaImage extends MediaStateEntry {
  path: string;
}

/** Правка фото: новое состояние и то, на что опирался редактор */
export interface ServiceMediaPatch {
  items: MediaStateEntry[];
  expected: MediaStateEntry[];
}

/** Подпись, как её хранит база: обрезана по краям, пустая — null */
export function normalizeAlt(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  return value === "" ? null : value;
}

/** Полное совпадение состояний: порядок, id и подписи как есть (для сверки expected с базой) */
export function sameMediaState(a: MediaStateEntry[], b: MediaStateEntry[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry.mediaId === b[index]!.mediaId && entry.alt === b[index]!.alt);
}

/** Фото в форме редактора */
export interface PhotoForm {
  mediaId: number;
  path: string;
  /** Подпись как в поле ввода; пустая — на сайте подставляется заголовок карточки */
  alt: string;
}

export const toPhotoForms = (images: ServiceMediaImage[]): PhotoForm[] =>
  images.map((image) => ({ mediaId: image.mediaId, path: image.path, alt: image.alt ?? "" }));

/**
 * Правка фото для PATCH или undefined, если владелец фото не менял. «Менял» — состав, порядок или
 * подпись с учётом обрезки пробелов и пустой подписи как null, поэтому нетронутые фото не дают
 * ложных различий. `base` — фото так, как их отдал сервер (база для сравнения и для expected).
 */
export function buildMediaPatch(base: ServiceMediaImage[], photos: PhotoForm[]): ServiceMediaPatch | undefined {
  const next: MediaStateEntry[] = photos.map((photo) => ({ mediaId: photo.mediaId, alt: normalizeAlt(photo.alt) }));
  const before: MediaStateEntry[] = base.map((image) => ({ mediaId: image.mediaId, alt: normalizeAlt(image.alt) }));
  if (sameMediaState(before, next)) return undefined;
  return { items: next, expected: base.map(({ mediaId, alt }) => ({ mediaId, alt })) };
}
