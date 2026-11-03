import fs from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";

/**
 * Шрифт PDF документов: статические Manrope Regular и Bold (OFL, assets/fonts/pdf). Файлы читаются один раз на процесс. Выбран шрифт
 * сайта; символа, которого в нём нет, в PDF не было бы вовсе, поэтому такой текст не публикуется (lib/documentPublish.ts).
 */

const dir = () => path.join(process.cwd(), "assets", "fonts", "pdf");
export const pdfFontPath = (weight: "regular" | "bold"): string => path.join(dir(), weight === "regular" ? "Manrope-Regular.ttf" : "Manrope-Bold.ttf");

type GlyphChecker = { hasGlyphForCodePoint(codePoint: number): boolean };
let fonts: GlyphChecker[] | null = null;

function loadFonts(): GlyphChecker[] {
  fonts ??= (["regular", "bold"] as const).map((weight) => fontkit.create(fs.readFileSync(pdfFontPath(weight))) as unknown as GlyphChecker);
  return fonts;
}

/** Символы текста, которых нет хотя бы в одном начертании, без повторов. Не считаются только обычный пробел и перевод строки */
export function unsupportedPdfChars(text: string): string[] {
  const loaded = loadFonts();
  const missing = new Set<string>();
  for (const char of text) {
    if (char === " " || char === "\n") continue;
    if (loaded.some((font) => !font.hasGlyphForCodePoint(char.codePointAt(0) as number))) missing.add(char);
  }
  return [...missing];
}
