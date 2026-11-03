/** Из fontkit сайт использует только проверку символов шрифта (lib/documentFont.ts) */
declare module "fontkit" {
  export function create(buffer: Buffer): unknown;
}
