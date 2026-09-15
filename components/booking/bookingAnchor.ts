"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * Есть ли на текущей странице реальный виджет бронирования с id="booking".
 *
 * Кнопка «Проверить даты» в шапке обещает проверку дат. Вести её на якорь можно только там,
 * где якорь действительно ведёт к полосе дат, — иначе клик ничего не делает (или уводит к
 * тизеру без выбора дат). Поэтому правило общее для всего шаблона: компонент, который держит
 * id="booking", регистрирует себя хуком useBookingAnchor(), а шапка читает useHasBookingAnchor().
 * Новой странице без виджета ничего делать не нужно — кнопка сама поведёт в каталог /rooms.
 *
 * Счётчик, а не флаг: при клиентском переходе новая страница может смонтировать свой якорь
 * раньше, чем старая размонтирует свой.
 */
let anchorCount = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => anchorCount > 0;
/* На сервере и до гидрации якоря «нет»: без JS кнопка ведёт в рабочий каталог, а не в пустоту. */
const getServerSnapshot = () => false;

export function useBookingAnchor() {
  useEffect(() => {
    anchorCount += 1;
    emit();
    return () => {
      anchorCount -= 1;
      emit();
    };
  }, []);
}

export function useHasBookingAnchor(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
