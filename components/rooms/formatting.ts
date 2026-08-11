export function capitalize(value: string): string {
  return value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;
}

/**
 * layoutDetail хранит полную фразу ("кровать king-size", "двуспальная кровать"), а рядом с ней
 * на странице номера уже стоит подпись layoutLabel ("Кровать"). Убираем слово "кровать" только
 * для отображения, чтобы не дублировать подпись в значении — сам layoutDetail не меняется, его
 * использует и RoomCollectionCard на главной.
 */
export function bedValueForDisplay(layoutDetail: string): string {
  const stripped = layoutDetail.replace(/^кровать\s+/i, "").replace(/\s+кровать$/i, "");
  return capitalize(stripped || layoutDetail);
}
