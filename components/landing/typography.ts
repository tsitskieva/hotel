const NBSP = " ";

/** Слова не длиннее трёх букв считаем служебными: предлоги, союзы, частицы. */
const SHORT_WORD = 3;

/**
 * Связывает короткие служебные слова со следующим словом неразрывным пробелом.
 *
 * Правило общее для любого русского текста и не знает ничего про конкретную фразу: строка
 * просто никогда не заканчивается предлогом или союзом, поэтому перенос всегда падает между
 * смысловыми группами, а не внутри них. Текст клиента при реskin'е проходит через ту же
 * функцию и ведёт себя так же.
 *
 * Жёстких переносов не расставляет: если связка не помещается в строку, браузер перенесёт её
 * целиком на следующую.
 */
export function bindShortWords(text: string): string {
  const words = text.split(" ");

  return words.reduce((line, word, index) => {
    if (index === 0) return word;
    const previous = words[index - 1]!;
    const letters = previous.replace(/[^\p{L}\p{N}]/gu, "");
    const glue = letters.length > 0 && letters.length <= SHORT_WORD ? NBSP : " ";
    return line + glue + word;
  }, "");
}
