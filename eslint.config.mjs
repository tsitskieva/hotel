import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Контакты и расположение отеля сайт читает из базы (getHotelContacts / useHotelContacts).
 * hotelContactsSeed в конфиге — только исходные значения для одноразового переноса в базу:
 * прочитай их компонент — на сайте появился бы второй источник контактов, который не видит
 * правок владельца. Исключения — сам перенос и его проверка.
 */
const hotelContactsSeedImport = {
  name: "@/config/site.config",
  importNames: ["hotelContactsSeed"],
  message:
    "Контакты отеля читаются из базы: getHotelContacts() (lib/hotelContacts.ts) или useHotelContacts(). hotelContactsSeed — только для переноса (lib/db/hotelContactsHandoff.ts).",
};

/**
 * Реквизиты организации сайт читает из базы (getLegalDetails). `siteConfig.legal` — исходные значения для
 * одноразового переноса (lib/db/legalDetailsHandoff.ts): прочитай их компонент — на сайте появился бы второй
 * источник реквизитов, который не видит правок владельца. Исключения — сам перенос и проверки, которые
 * сверяют базу с конфигом.
 */
const legalConfigRead = {
  object: "siteConfig",
  property: "legal",
  message:
    "Реквизиты читаются из базы: getLegalDetails() (lib/legalDetails.ts). siteConfig.legal — только для переноса (lib/db/legalDetailsHandoff.ts).",
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "no-restricted-imports": ["error", { paths: [hotelContactsSeedImport] }],
      "no-restricted-properties": ["error", legalConfigRead],
    },
  },
  {
    files: ["lib/db/hotelContactsHandoff.ts", "scripts/contacts-check.ts", "scripts/presentation/data.ts", "scripts/guests-check.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  {
    files: ["lib/db/legalDetailsHandoff.ts", "scripts/presentation/apply.ts", "scripts/guests-check.ts", "scripts/contacts-check.ts", "scripts/contacts-admin-check.ts"],
    rules: { "no-restricted-properties": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Сборки серверов проверок (PANORAMA_CHECK_DIST_DIR, next.config.ts: check:race, check:first-run,
    // check:contacts-admin, check:services-ux и др.) и рабочие заметки — всё в игнорируемой git папке
    // tmp/, исходников там нет
    "tmp/**",
  ]),
]);

export default eslintConfig;
