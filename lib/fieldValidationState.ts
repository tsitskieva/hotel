/**
 * Состояние проверки полей формы без React: когда уже найденную ошибку показывать (lib/useFieldValidation.ts).
 * Вынесено, чтобы правило «нетронутое поле не красное, после blur красное, исправил — снова нормальное,
 * попытка отправки проверяет всё» проверялось без браузера (`npm run check:field-input`).
 */
export interface FieldValidationState {
  touched: ReadonlySet<string>;
  attempted: boolean;
}

export const INITIAL_FIELD_VALIDATION: FieldValidationState = { touched: new Set(), attempted: false };

/** Поле проверено: из него ушли либо была попытка отправки */
export function isFieldChecked(state: FieldValidationState, key: string): boolean {
  return state.attempted || state.touched.has(key);
}

/** Поле показывается ошибочным: у него есть ошибка и оно проверено. Ошибка живая — исчезает вместе с исправлением значения */
export function isFieldInvalid(state: FieldValidationState, key: string, problem: unknown): boolean {
  return Boolean(problem) && isFieldChecked(state, key);
}

export function touchField(state: FieldValidationState, ...keys: string[]): FieldValidationState {
  return keys.every((key) => state.touched.has(key)) ? state : { ...state, touched: new Set([...state.touched, ...keys]) };
}

export function attemptSubmit(state: FieldValidationState): FieldValidationState {
  return state.attempted ? state : { ...state, attempted: true };
}

/** Первое ошибочное поле в порядке обхода формы */
export function firstProblemKey(problems: Record<string, unknown>, order: readonly string[]): string | undefined {
  return order.find((key) => problems[key]);
}
