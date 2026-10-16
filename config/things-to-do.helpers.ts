import type { LeisureCredit, LeisureStudioPhoto } from "@/types/leisure";

/**
 * Помощники студийного содержимого «Чем заняться» (config/things-to-do.config.ts, config/things-to-do.seed.ts). Авторство и
 * лицензия стороннего фото записываются здесь одной функцией, чтобы у каждого файла из public/images/leisure/ были все поля
 * и единое примечание об изменениях; происхождение файлов — public/images/leisure/CREDITS.md.
 */

export const LICENSES = {
  bySa4: { license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" },
  by2: { license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0/" },
  pexels: { license: "Pexels License", licenseUrl: "https://www.pexels.com/license/" },
  cc0: { license: "CC0 1.0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" },
} as const;

/** Уменьшение до 1600 px и пережатие — единственное изменение файлов; кадрирование делают стили при показе */
export const RESIZED = "Уменьшено до ширины 1600 px и пережато; кадрирование — стилями при показе.";

/**
 * Запись об изображении, сгенерированном по заказу студии: это иллюстрация, а не документальная фотография. Внутренняя пометка
 * (таблица media_credits, админка, CREDITS.md); гостям не показывается. Авторство и лицензии других файлов ей не приписываются.
 */
export const GENERATED_ILLUSTRATION: LeisureCredit = {
  author: "Сгенерированная иллюстрация",
  license: "Сгенерировано (не фотография, сторонней лицензии нет)",
  licenseUrl: "",
  sourceUrl: "",
  changes: "Исходник заказчика (PNG, public/images/leisure/incoming) уменьшен до 1536 px и пережат в JPEG.",
};

/** Страница фото на Pexels */
export const pexels = (slug: string) => `https://www.pexels.com/photo/${slug}/`;

/** Страница файла на Wikimedia Commons */
export const commons = (file: string) => `https://commons.wikimedia.org/wiki/File:${encodeURI(file.replaceAll(" ", "_")).replaceAll("?", "%3F")}`;

export const credit = (author: string, licence: { license: string; licenseUrl: string }, sourceUrl: string, changes: string = RESIZED): LeisureCredit => ({
  author,
  license: licence.license,
  licenseUrl: licence.licenseUrl,
  sourceUrl,
  changes,
});

/** Сторонний кадр из public/images/leisure/ с авторством */
export const photo = (file: string, alt: string, photoCredit?: LeisureCredit, focal?: string): LeisureStudioPhoto => ({
  src: `/images/leisure/${file}`,
  alt,
  ...(focal ? { focal } : {}),
  ...(photoCredit ? { credit: photoCredit } : {}),
});

/** Собственная иллюстрация проекта (public/images/…): не сторонняя, авторства не требует */
export const own = (path: string, alt: string, focal?: string): LeisureStudioPhoto => ({ src: `/images/${path}`, alt, ...(focal ? { focal } : {}) });
