"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { LEISURE_CATEGORIES, LEISURE_KIND_LABELS, LEISURE_LIMITS } from "@/lib/leisureFields";
import type { LeisureCategoryKey, LeisureKind } from "@/types/leisure";

/**
 * Новый объект: название, тип и основная категория — создаётся скрытым черновиком в конце каталога, дальше редактор. Нативный
 * `<dialog>` в модальном режиме (фон inert, фокус внутри, прокрутка страницы заблокирована, Escape и «Отмена» закрывают).
 * Тип «Активность в отеле» всегда в категории «В отеле», внешнее место — в любой другой.
 */
export function LeisureCreateDialog({ catalogVersion, onClose }: { catalogVersion: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const titleId = useId();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<LeisureKind>("external");
  const [category, setCategory] = useState<LeisureCategoryKey>("excursions");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validation = useFieldValidation();
  // Название обязательно (как и на сервере): поле красное после ухода из него или попытки создать
  const problems = { title: title.trim() ? undefined : "Укажите название объекта" };

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  const effectiveCategory: LeisureCategoryKey = kind === "hotel" ? "hotel" : category === "hotel" ? "excursions" : category;

  async function submit() {
    if (busy) return;
    if (!validation.submit(problems, ["title"], () => "leisure-create-title")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson("/api/admin/leisure/places", "POST", { expectedCatalogVersion: catalogVersion, title, kind, primaryCategory: effectiveCategory });
      if (!res) return;
      if (res.status === 201 && typeof res.data.id === "string") {
        router.push(`/admin/leisure/places/${res.data.id}`);
        return;
      }
      setError(
        res.data.error === "stale"
          ? "Каталог изменили в другой вкладке. Объект не создан — обновите страницу."
          : res.data.error === "too_many_places"
            ? "В каталоге уже максимум объектов."
            : Array.isArray(res.data.problems)
              ? (res.data.problems as string[]).join("; ")
              : "Не удалось создать объект. Ничего не записано."
      );
    } catch {
      setError("Нет связи с сервером. Ничего не изменилось — попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => event.target === ref.current && ref.current?.close()}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <form
        noValidate
        className="flex flex-col gap-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id={titleId} className="text-lg font-semibold">
          Новый объект
        </h2>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Название
          <input
            id="leisure-create-title"
            aria-describedby="leisure-create-title-problem"
            autoFocus
            value={title}
            maxLength={LEISURE_LIMITS.title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => validation.touch("title")}
            aria-invalid={validation.invalid("title", problems.title)}
            className={fieldClass}
          />
        </label>
        <FieldProblem id="leisure-create-title-problem" text={validation.checked("title") ? problems.title : undefined} />
        <fieldset className="flex flex-col gap-1.5 text-sm">
          <legend className="mb-1 font-medium">Что это</legend>
          {(Object.keys(LEISURE_KIND_LABELS) as LeisureKind[]).map((value) => (
            <label key={value} className="flex items-center gap-2">
              <input type="radio" name="kind" checked={kind === value} onChange={() => setKind(value)} className="accent-[var(--accent)]" />
              {LEISURE_KIND_LABELS[value]}
              <span className="opacity-60">{value === "hotel" ? "— на карте не показывается" : "— может стоять на карте"}</span>
            </label>
          ))}
        </fieldset>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Основная категория
          <select value={effectiveCategory} disabled={kind === "hotel"} onChange={(event) => setCategory(event.target.value as LeisureCategoryKey)} className={fieldClass}>
            {LEISURE_CATEGORIES.filter((c) => (kind === "hotel" ? c.key === "hotel" : c.key !== "hotel")).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs opacity-60">Объект создаётся скрытым: тексты, фото и показ вы дополните в редакторе.</p>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} className={secondaryButton}>
            Отмена
          </button>
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? "Создаём…" : "Создать"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
