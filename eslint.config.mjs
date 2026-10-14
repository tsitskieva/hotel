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

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: { "no-restricted-imports": ["error", { paths: [hotelContactsSeedImport] }] },
  },
  {
    files: ["lib/db/hotelContactsHandoff.ts", "scripts/contacts-check.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Сборка сервера npm run check:race (PANORAMA_CHECK_DIST_DIR, next.config.ts)
    "tmp/race-check/**",
    // Сборка сервера npm run check:first-run
    "tmp/first-run-check/**",
    // Сборка сервера npm run check:contacts-admin
    "tmp/contacts-admin-check/**",
  ]),
]);

export default eslintConfig;
