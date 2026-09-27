"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const DEBOUNCE_MS = 400;

/**
 * Живой GET-фильтр без кнопки: дискретные поля (select, date, checkbox) применяются сразу,
 * текстовые — после паузы в наборе (задача 9). URL меняется через `replace`, а не `push` —
 * иначе «назад» в браузере перебирал бы каждое отдельное изменение вместо содержательных
 * переходов. Страница списка всегда сбрасывается на первую — `page` в набор полей не входит и
 * поэтому выпадает из URL при любом коммите.
 *
 * Синхронизация с внешней навигацией (ссылка «Сбросить», «назад»/«вперёд» браузера) обновляет
 * поле только пока оно не в фокусе — иначе набор текста обрывался бы серверным round-trip'ом.
 * Первый проход эффекта пропускается: до него значения уже верны (пришли с сервера
 * нормализованными), а сырой `searchParams` при гидратации мог их не совпасть побайтово.
 */
export function useLiveFilters<K extends string>(initialValues: Record<K, string>, debouncedKeys: readonly K[]) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [values, setValues] = useState(initialValues);
  const valuesRef = useRef(values);
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  const fieldRefs = useRef({} as Record<K, HTMLElement | null>);
  const timers = useRef({} as Record<K, ReturnType<typeof setTimeout> | undefined>);
  const isFirstSync = useRef(true);

  useEffect(() => {
    if (isFirstSync.current) {
      isFirstSync.current = false;
      return;
    }
    setValues((current) => {
      let changed = false;
      const next = { ...current };
      for (const key of Object.keys(current) as K[]) {
        const urlValue = searchParams.get(key) ?? "";
        const isFocused = fieldRefs.current[key] != null && fieldRefs.current[key] === document.activeElement;
        if (!isFocused && current[key] !== urlValue) {
          next[key] = urlValue;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [searchParams]);

  const commit = useCallback(
    (next: Record<K, string>) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(next) as [K, string][]) {
        if (value) query.set(key, value);
      }
      const qs = query.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router]
  );

  const setValue = useCallback(
    (key: K, value: string) => {
      const next = { ...valuesRef.current, [key]: value };
      valuesRef.current = next;
      setValues(next);
      if (debouncedKeys.includes(key)) {
        clearTimeout(timers.current[key]);
        timers.current[key] = setTimeout(() => commit(valuesRef.current), DEBOUNCE_MS);
      } else {
        for (const debouncedKey of debouncedKeys) clearTimeout(timers.current[debouncedKey]);
        commit(next);
      }
    },
    [commit, debouncedKeys]
  );

  // Отправка формы (кнопка «Найти», Enter) — не ждать паузы в наборе, применить сразу
  const flush = useCallback(() => {
    for (const debouncedKey of debouncedKeys) clearTimeout(timers.current[debouncedKey]);
    commit(valuesRef.current);
  }, [commit, debouncedKeys]);

  const registerField = useCallback(
    (key: K) => (el: HTMLElement | null) => {
      fieldRefs.current[key] = el;
    },
    []
  );

  return { values, setValue, flush, registerField };
}
