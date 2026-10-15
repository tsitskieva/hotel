/**
 * Генератор небольших ВАЛИДНЫХ PDF — только тестовые фикстуры проверок (`check:guests`). Внутри всегда строка
 * «DEMO FILE - not an official hotel document»: такой файл нельзя принять за документ отеля. Презентационный стенд эти
 * файлы НЕ использует (его документы — scripts/presentation, без пометок DEMO).
 * Только латиница (стандартный шрифт Helvetica): кириллице нужен встроенный шрифт, а файл должен быть
 * маленьким и без зависимостей. Правильные смещения xref — файл открывается в любом просмотрщике.
 */

const escapePdf = (text: string) => text.replace(/[\\()]/g, (c) => `\\${c}`);

export function makeDemoPdf(label: string, options: { padBytes?: number } = {}): Buffer {
  const lines = [`DEMO FILE - not an official hotel document`, label.replace(/[^\x20-\x7E]/g, "?")];
  const stream = `BT /F1 16 Tf 40 150 Td ${lines
    .map((line, i) => `${i === 0 ? "" : "0 -24 Td "}(${escapePdf(line)}) Tj`)
    .join(" ")} ET`;

  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (text: string) => {
    const buf = Buffer.from(text, "latin1");
    chunks.push(buf);
    length += buf.length;
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  if (options.padBytes && options.padBytes > 0) {
    // Комментарии между объектами допустимы: так файл получает нужный размер, не теряя читаемости
    const filler = `% ${"demo padding ".repeat(5)}\n`;
    let left = options.padBytes;
    while (left > 0) {
      push(filler);
      left -= filler.length;
    }
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 220] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
  ];
  objects.forEach((body, index) => {
    offsets.push(length);
    push(`${index + 1} 0 obj\n${body}\nendobj\n`);
  });
  const xref = length;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) push(`${String(offset).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}
