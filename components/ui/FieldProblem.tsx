/**
 * Пояснение к ошибочному полю — только для скринридера: на экране ничего нет, высота формы не меняется.
 * Элемент есть всегда (на него ссылается `aria-describedby` поля), текст появляется, когда поле показано как
 * ошибочное. `aria-live` — чтобы ошибку озвучили сразу при уходе из поля, а не только при возврате в него.
 *
 * `inLabel` — элемент стоит внутри `<label>` поля: скрытый от дерева доступности (`aria-hidden`), он не попадает в
 * имя поля, но по-прежнему читается как описание через `aria-describedby`; живой регион в этом случае не нужен.
 */
export function FieldProblem({ id, text, inLabel = false }: { id: string; text?: string | null; inLabel?: boolean }) {
  return inLabel ? (
    <span id={id} className="sr-only" aria-hidden="true">
      {text ?? ""}
    </span>
  ) : (
    <span id={id} className="sr-only" aria-live="polite">
      {text ?? ""}
    </span>
  );
}
