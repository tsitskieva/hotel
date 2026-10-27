import qrcode from "qrcode-generator";

/**
 * QR-код строится на месте, в браузере, библиотекой qrcode-generator (без сети и без внешних сервисов): ссылка кодируется
 * побайтово, версия подбирается по длине, коррекция ошибок — средняя (M). Модуль без React: правила проверяет
 * `npm run check:contacts-page`, а читаемость готового кода — независимый декодер вне проекта.
 */

export interface QrModules {
  /** Модулей по стороне, без полей */
  size: number;
  /** `rows[y][x]` — тёмный ли модуль */
  rows: boolean[][];
}

export function qrModules(text: string): QrModules {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  const rows = Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => code.isDark(y, x)));
  return { size, rows };
}

/** Тихая зона вокруг кода по стандарту — 4 модуля; сканер без неё теряет границы кода */
export const QR_QUIET_ZONE = 4;

/** Данные для `<path d>`: тёмные модули горизонтальными отрезками в координатах модулей, со смещением на тихую зону */
export function qrPath({ rows }: QrModules, quiet = QR_QUIET_ZONE): string {
  const parts: string[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x += 1;
      parts.push(`M${start + quiet} ${y + quiet}h${x - start}v1h-${x - start}z`);
    }
  });
  return parts.join("");
}
