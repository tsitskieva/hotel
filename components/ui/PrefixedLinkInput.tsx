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
import { applyLinkInput, applyLinkPaste, type LinkPrefix } from "@/lib/linkPrefix";

type NativeProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "onChange" | "type" | "inputMode"
>;

interface Props extends NativeProps {
  /** Сервис: префикс, узлы и допустимые знаки идентификатора (lib/linkPrefix.ts) */
  service: LinkPrefix;
  /** Полный адрес или пустая строка: префикс без введённого значения значением не считается */
  value: string;
  onValueChange: (value: string) => void;
}

/**
 * Поле ссылки на страницу сервиса («https://t.me/», «https://vk.com/»). На пустом поле при фокусе показан
 * префикс; вставить можно полный адрес или идентификатор без префикса — префикс не дублируется. Введённое
 * не переписывается (хвост, запрос, ссылки-приглашения остаются как есть): допустимость адреса проверяет
 * правило сервиса на сервере и форма — при уходе из поля. Логика — lib/linkPrefix.ts.
 */
export const PrefixedLinkInput = forwardRef<HTMLInputElement, Props>(function PrefixedLinkInput(
  { service, value, onValueChange, maxLength, onFocus, onBlur, onSelect, onPaste, ...rest },
  forwardedRef
) {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const display = value || (focused ? service.prefix : "");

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

  useLayoutEffect(applyCaret);
  const placeCaret = (position: number) => {
    pendingCaret.current = position;
    requestAnimationFrame(applyCaret);
  };

  function handleFocus(event: FocusEvent<HTMLInputElement>) {
    setFocused(true);
    if (!value) placeCaret(service.prefix.length);
    onFocus?.(event);
  }

  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    setFocused(false);
    onBlur?.(event);
  }

  function handleChange(event: SyntheticEvent<HTMLInputElement>) {
    const node = event.currentTarget;
    const inputType = (event.nativeEvent as InputEvent).inputType ?? "";
    const edit = applyLinkInput(node.value, node.selectionStart ?? node.value.length, service, {
      deleting: inputType.startsWith("delete"),
      maxLength,
    });
    if (!edit) {
      placeCaret(Math.min(display.length, node.selectionStart ?? display.length));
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
    const edit = applyLinkPaste(
      display,
      event.clipboardData.getData("text"),
      node.selectionStart ?? display.length,
      node.selectionEnd ?? display.length,
      service,
      { maxLength }
    );
    if (!edit) return;
    placeCaret(edit.caret);
    if (edit.value !== value) onValueChange(edit.value);
  }

  // Курсор не заходит в префикс: это часть поля
  function handleSelect(event: SyntheticEvent<HTMLInputElement>) {
    const node = event.currentTarget;
    if (display.startsWith(service.prefix) && document.activeElement === node) {
      const start = node.selectionStart ?? 0;
      const end = node.selectionEnd ?? start;
      if (start < service.prefix.length) node.setSelectionRange(service.prefix.length, Math.max(end, service.prefix.length));
    }
    onSelect?.(event as never);
  }

  return (
    <input
      {...rest}
      ref={setRefs}
      type="text"
      inputMode="url"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      value={display}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onSelect={handleSelect}
      onPaste={handlePaste}
    />
  );
});
