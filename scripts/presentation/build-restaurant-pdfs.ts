import "./scratchEnv"; // ПЕРВЫМ: чистые модули могут тянуть `@/lib/db` — путь базы во временную папку до любого импорта
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PRESENTATION_MENUS, buildMenuHtml } from "./restaurantData";

/**
 * Сборка презентационных PDF-меню ресторана (инструмент разработчика, не часть сайта и не проверки):
 *
 *   npm run presentation:build-restaurant-pdfs
 *
 * HTML из scripts/presentation/restaurantData.ts печатается в PDF настоящим Chrome в режиме headless (отдельный временный
 * профиль — ваш браузер и его сессии не затрагиваются): шрифты со встроенной кириллицей, без зависимостей в проекте. Готовые
 * файлы лежат рядом (scripts/presentation/pdf/restaurant/*.pdf) и вместе с manifest.json входят в репозиторий — стенду и
 * проверкам Chrome не нужен. Манифест хранит хэш исходного HTML, поэтому `check:restaurant` увидит расхождение, если данные
 * меню изменили, а PDF не пересобрали. Текст из PDF для манифеста извлекает pdftotext (poppler), если он есть. Набор для
 * «Гостям» (scripts/presentation/build-pdfs.ts) это не затрагивает.
 */
const CHROME = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = path.join(process.cwd(), "scripts", "presentation", "pdf", "restaurant");
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

if (!fs.existsSync(CHROME)) {
  console.error(`Chrome не найден: ${CHROME}. Задайте путь переменной CHROME_BIN.`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-restaurant-pdf-"));
const manifest: { generator: string; documents: Record<string, unknown>[] } = {
  generator: "Google Chrome headless: HTML → PDF (scripts/presentation/build-restaurant-pdfs.ts)",
  documents: [],
};

try {
  for (const doc of PRESENTATION_MENUS) {
    const html = buildMenuHtml(doc);
    const htmlFile = path.join(work, `${doc.file}.html`);
    fs.writeFileSync(htmlFile, html);
    const pdfFile = path.join(OUT, doc.file);
    fs.rmSync(pdfFile, { force: true });
    const run = spawnSync(
      CHROME,
      ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--user-data-dir=${path.join(work, "profile")}`, `--print-to-pdf=${pdfFile}`, `file://${htmlFile}`],
      { encoding: "utf-8", timeout: 60_000 }
    );
    if (!fs.existsSync(pdfFile)) throw new Error(`Chrome не создал ${doc.file}:\n${run.stdout}${run.stderr}`);
    const data = fs.readFileSync(pdfFile);
    const text = spawnSync("pdftotext", ["-enc", "UTF-8", pdfFile, "-"], { encoding: "utf-8" });
    const extracted = text.status === 0 ? text.stdout : "";
    manifest.documents.push({
      file: doc.file,
      slot: doc.slot,
      title: doc.title,
      htmlSha256: sha(html),
      pdfSha256: sha(data),
      bytes: data.length,
      pages: extracted ? (extracted.match(/\f/g) ?? []).length : null,
      text: extracted.replace(/\f/g, "\n").replace(/[ \t]+\n/g, "\n").trim(),
    });
    console.log(`${doc.file}: ${(data.length / 1024).toFixed(1)} КБ${extracted ? "" : " (pdftotext не найден — текст в манифест не записан)"}`);
  }
  fs.writeFileSync(path.join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Манифест: ${path.join(OUT, "manifest.json")}`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
