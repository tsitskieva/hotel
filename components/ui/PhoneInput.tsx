"use client";

import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type SyntheticEvent,
} from "react";
import { PHONE_PLACEHOLDER, PHONE_PREFIX, applyPhoneInput, applyPhonePaste } from "@/lib/phoneMask";

type NativeProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "onChange" | "type" | "inputMode" | "placeholder" | "maxLength" | "pattern"
>;

interface Props extends NativeProps {
  /** Маска «+7 (900) 123-45-67» или пустая строка: префикс без цифр значением не считается */
  value: string;
  onValueChange: (value: string) => void;
}

/**
 * Поле телефона с маской +7 (999) 999-99-99 — единое для всех форм сайта и админки.
 *
 * Пользователь набирает только десять цифр номера, +7, скобки, пробел и дефисы ставит маска. На пустом поле при
 * фокусе появляется «+7 (», курсор стоит после него; при уходе из поля с одним префиксом поле снова пустое.
 * Вставка и автозаполнение (+7…, 7…, 8…, с пробелами, скобками и дефисами) приводятся к маске, слишком длинное
 * отклоняется, а не обрезается. Вся логика правок — lib/phoneMask.ts. Состояние ошибки (красная рамка,
 * `aria-invalid`) задаёт форма, поле его не вычисляет: когда проверять, решает форма.
 */
export const PhoneInput = forwardRef<HTMLInputElement, Props>(function PhoneInput(
  { value, onValueChange, onFocus, onBlur, onSelect, onPaste, ...rest },
  forwardedRef
) {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const display = value || (focused ? PHONE_PREFIX : "");

  const setRefs = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef]
  );

  const applyCaret = useCallback(() => {
    const node = inputRef.current;
    const position = pendingCaret.current;
    if (!node || position === null || document.activeElement !== node) return;
    pendingCaret.current = null;
    node.setSelectionRange(position, position);
  }, []);

  // Курсор ставится после того, как React вернул полю значение; повторный вызов в кадре — если поле не перерисовалось
  useLayoutEffect(applyCaret);
  const placeCaret = (position: number) => {
    pendingCaret.current = position;
    requestAnimationFrame(applyCaret);
  };

  function handleFocus(event: FocusEvent<HTMLInputElement>) {
    setFocused(true);
    if (!value) placeCaret(PHONE_PREFIX.length);
    onFocus?.(event);
  }

  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    setFocused(false);
    onBlur?.(event);
  }

  function handleChange(event: SyntheticEvent<HTMLInputElement>) {
    const node = event.currentTarget;
    const nativeEvent = event.nativeEvent as InputEvent;
    const caret = node.selectionStart ?? node.value.length;
    const edit = applyPhoneInput(display, node.value, caret, nativeEvent.inputType ?? "");
    if (!edit) {
      // Лишняя цифра не принимается: поле остаётся прежним, курсор — там, где был до правки
      placeCaret(Math.max(PHONE_PREFIX.length, caret - Math.max(0, node.value.length - display.length)));
      return;
    }
    placeCaret(edit.caret);
    if (edit.value !== value) onValueChange(edit.value);
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    onPaste?.(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    const node = event.currentTarget;
    const edit = applyPhonePaste(
      display,
      event.clipboardData.getData("text"),
      node.selectionStart ?? display.length,
      node.selectionEnd ?? display.length
    );
    if (!edit) return;
    placeCaret(edit.caret);
    if (edit.value !== value) onValueChange(edit.value);
  }

  // Курсор не заходит в «+7 (»: это часть маски
  function handleSelect(event: SyntheticEvent<HTMLInputElement>) {
    const node = event.currentTarget;
    if (display && document.activeElement === node) {
      const start = node.selectionStart ?? 0;
      const end = node.selectionEnd ?? start;
      if (start < PHONE_PREFIX.length && display.startsWith(PHONE_PREFIX)) {
        node.setSelectionRange(PHONE_PREFIX.length, Math.max(end, PHONE_PREFIX.length));
      }
    }
    onSelect?.(event as never);
  }

  return (
    <input
      {...rest}
      ref={setRefs}
      type="tel"
      inputMode="tel"
      autoComplete={rest.autoComplete ?? "tel"}
      placeholder={PHONE_PLACEHOLDER}
      value={display}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onSelect={handleSelect}
      onPaste={handlePaste}
    />
  );
});
