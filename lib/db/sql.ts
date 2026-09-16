/** Помощники для сырого SQL без ORM — общие для запросов броней и гостей. */

/** "?, ?, ?" под массив значений для IN (...) — better-sqlite3 массивы сам не раскрывает */
export function placeholders(values: readonly unknown[]): string {
  return values.map(() => "?").join(", ");
}

/** Экранирует % и _ для LIKE ... ESCAPE '\' — поиск «50%» не должен находить всё подряд */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
