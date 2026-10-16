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
 * «Сервис и забота» на главной сайт читает из базы (lib/homeCare.ts, getHomeCare). `siteConfig.care` —
 * исходные значения для одноразового перехода (lib/db/homeCareHandoff.ts) и системная ссылка «Все услуги
 * отеля» (components/landing/Care.tsx): прочитай его другой компонент — на сайте появился бы второй
 * источник, который не видит правок владельца.
 */
const homeCareConfigRead = {
  selector: "MemberExpression[object.name='siteConfig'][property.name='care']",
  message:
    "«Сервис и забота» читается из базы: getHomeCare() (lib/homeCare.ts). siteConfig.care — только для перехода (lib/db/homeCareHandoff.ts) и ссылки в Care.tsx.",
};

/**
 * Состав блока «Идеи для вашего отдыха» на главной сайт читает из базы (lib/homeLeisure.ts). `homeDefault` и
 * `legacyHomeSelection` студийного набора — исходные значения для одноразового перехода (lib/db/leisureCatalogHandoff.ts):
 * прочитай их другой компонент — на сайте появился бы второй источник, который не видит выбора владельца.
 */
const homeLeisureSeedRead = {
  selector: "MemberExpression[property.name=/^(homeDefault|legacyHomeSelection)$/]",
  message:
    "Состав блока «Идеи для вашего отдыха» читается из базы: getHomeLeisure() (lib/homeLeisure.ts). homeDefault и legacyHomeSelection — только для перехода (lib/db/leisureCatalogHandoff.ts).",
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
      "no-restricted-syntax": ["error", homeCareConfigRead, homeLeisureSeedRead],
      "no-restricted-properties": ["error", legalConfigRead],
    },
  },
  {
    files: ["lib/db/homeCareHandoff.ts", "lib/contentBootstrap/sources.ts", "components/landing/Care.tsx", "scripts/home-care-check.ts"],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    files: ["lib/db/leisureCatalogHandoff.ts", "lib/leisureFields.ts", "scripts/leisure-check.ts"],
    rules: { "no-restricted-syntax": ["error", homeCareConfigRead] },
  },
  {
    files: ["lib/db/hotelContactsHandoff.ts", "scripts/contacts-check.ts", "scripts/contacts-page-check.ts", "scripts/presentation/data.ts", "scripts/guests-check.ts"],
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
