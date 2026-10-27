"use client";

import { useCallback, useMemo, useState } from "react";
import {
  INITIAL_FIELD_VALIDATION,
  attemptSubmit,
  firstProblemKey,
  isFieldChecked,
  isFieldInvalid,
  touchField,
  type FieldValidationState,
} from "@/lib/fieldValidationState";

/**
 * Когда показывать поле как ошибочное — одно правило для всех форм сайта и админки (чистая часть —
 * lib/fieldValidationState.ts).
 *
 * Поле нетронутым красным не бывает. Ошибка появляется, когда пользователь ушёл из поля (blur) или попытался
 * отправить форму; после этого поле перепроверяется при каждом изменении и перестаёт быть красным, как только
 * значение стало корректным. Сами правила (обязательность, формат, длина) остаются у формы и сервера:
 * хук лишь решает, когда уже найденную ошибку показывать. Текста ошибки на экране нет — красная рамка
 * (`aria-invalid`, app/field-validation.css) и скрытое от глаз пояснение для скринридера (components/ui/FieldProblem.tsx).
 *
 * Ошибки, пришедшие с сервера и привязанные к полю, показываются сразу: `reveal(...ключи)`.
 */
export interface FieldValidation {
  /** Поле проверено: ушли из него или была попытка отправки */
  checked: (key: string) => boolean;
  /** Ушли из поля (onBlur) */
  touch: (key: string) => void;
  /** Показать ошибки полей сразу (серверная ошибка) */
  reveal: (...keys: string[]) => void;
  /** Попытка отправки без перехода фокуса: все поля считаются проверенными (фокус переводит сама форма) */
  attempt: () => void;
  /** Новая форма или окно: ничего не проверено */
  reset: () => void;
  /** `aria-invalid` поля: true, когда есть ошибка и поле проверено */
  invalid: (key: string, problem: unknown) => true | undefined;
  /**
   * Отправка: все поля считаются проверенными; при ошибке фокус уходит на первое ошибочное поле (порядок обхода
   * и id поля задаёт форма). true — ошибок нет, можно отправлять.
   */
  submit: (problems: Record<string, unknown>, order: readonly string[], idOf?: (key: string) => string) => boolean;
}

export function useFieldValidation(): FieldValidation {
  const [state, setState] = useState<FieldValidationState>(INITIAL_FIELD_VALIDATION);

  const touch = useCallback((key: string) => setState((current) => touchField(current, key)), []);
  const reveal = useCallback((...keys: string[]) => setState((current) => touchField(current, ...keys)), []);
  const reset = useCallback(() => setState(INITIAL_FIELD_VALIDATION), []);
  const attempt = useCallback(() => setState((current) => attemptSubmit(current)), []);

  return useMemo<FieldValidation>(
    () => ({
      checked: (key) => isFieldChecked(state, key),
      touch,
      reveal,
      attempt,
      reset,
      invalid: (key, problem) => (isFieldInvalid(state, key, problem) ? true : undefined),
      submit: (problems, order, idOf = (key) => `field-${key}`) => {
        setState((current) => attemptSubmit(current));
        const first = firstProblemKey(problems, order);
        if (!first) return true;
        document.getElementById(idOf(first))?.focus();
        return false;
      },
    }),
    [state, touch, reveal, attempt, reset]
  );
}
