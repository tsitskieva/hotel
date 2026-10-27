/**
 * Копирование текста в буфер обмена из браузера. Возвращает true только когда копирование завершилось: уведомление
 * «скопировано» показывают по этому результату, а не по нажатию. Современный clipboard API работает на https и localhost;
 * на другом адресе или при запрете браузера пробуем запасной путь (скрытое поле + execCommand), он возвращает фокус на
 * прежний элемент. false — не вышло ни тем, ни другим.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // запрет или нет фокуса у документа — пробуем запасной путь
  }
  return legacyCopy(text);
}

function legacyCopy(text: string): boolean {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(field);
    previous?.focus({ preventScroll: true });
  }
}
