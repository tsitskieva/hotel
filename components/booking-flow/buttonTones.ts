/**
 * Тона кнопок страницы заявки поверх общего `Button`: белый на `--accent` даёт 4,16:1, а здесь требуется 4,5:1,
 * поэтому главная кнопка — на `accent-deep`, контурная — тем же цветом текста. Неактивная не гасится прозрачностью:
 * её подпись и есть причина, и она должна читаться.
 */
export const primaryTone = "bg-accent-deep focus-visible:outline-accent-deep";
export const outlineTone = "border-accent-deep/45 text-accent-deep focus-visible:outline-accent-deep";
export const inactiveTone = "border border-black/10 bg-black/[0.03] text-foreground/75 disabled:opacity-100 cursor-not-allowed";
