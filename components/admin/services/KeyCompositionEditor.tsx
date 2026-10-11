"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { KEY_COMPOSITION_TEXT, keyCompositionErrorText } from "@/components/admin/services/serviceAdmin";
import { SERVICE_PUBLIC_LIMITS, SERVICE_REPRESENTATION_LABELS, type ServiceRepresentation } from "@/lib/serviceFields";
import { keyCountAllowed } from "@/lib/servicePublicRules";

/** Услуга для блока: что нужно, чтобы показать её ключевой, и как она показана сейчас */
export interface KeyCandidate {
  id: string;
  /** Заголовок на сайте: display_name или название */
  title: string;
  /** Название услуги, если заголовок другой */
  name: string;
  visible: boolean;
  representation: ServiceRepresentation | null;
  hasImage: boolean;
  hasTeaser: boolean;
  /** Текст карточки длиннее, чем можно показать ключевой */
  teaserTooLong: boolean;
}

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

/** Почему услугу нельзя показать ключевой; пусто — можно */
function blockers(candidate: KeyCandidate): string[] {
  const list: string[] = [];
  if (!candidate.hasTeaser) list.push("нет текста карточки");
  else if (candidate.teaserTooLong) list.push(`текст карточки длиннее ${SERVICE_PUBLIC_LIMITS.keyTeaserMax} символов`);
  if (!candidate.hasImage) list.push("нет фото");
  return list;
}

function currentState(candidate: KeyCandidate): string {
  if (candidate.representation === "key") return candidate.visible ? "Ключевая на сайте" : "Ключевая, скрыта с сайта";
  const representation = candidate.representation ? SERVICE_REPRESENTATION_LABELS[candidate.representation].toLowerCase() : null;
  if (!candidate.visible) return representation ? `Скрыта с сайта (${representation})` : "Не показывается на сайте";
  return `Сейчас на сайте: ${representation ?? "без представления"}`;
}

/**
 * «Ключевые услуги» (шаг C4): состав и порядок блока целиком, одним сохранением. В блоке 0 или
 * 2–4 услуги; у каждой должны быть текст карточки и фото. Убранная из блока услуга скрывается с
 * сайта и остаётся ключевой со всеми данными; добавленная становится ключевой, её категория,
 * факты и подробности не стираются. Проверки и защита от устаревшей вкладки — на сервере
 * (lib/db/services.ts, setKeyComposition): форма только подсказывает.
 */
export function KeyCompositionEditor({ candidates, shown }: { candidates: KeyCandidate[]; shown: string[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState(shown);
  const [synced, setSynced] = useState(shown);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [announce, setAnnounce] = useState("");

  // Сервер прислал новый состав (после сохранения или обновления страницы) — показываем его
  if (synced !== shown) {
    setSynced(shown);
    setSelected(shown);
  }

  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const changed = JSON.stringify(selected) !== JSON.stringify(shown);
  const allowed = keyCountAllowed(selected.length);
  const full = selected.length >= SERVICE_PUBLIC_LIMITS.keyMax;
  const others = candidates.filter((candidate) => !selected.includes(candidate.id));
  // Сначала ключевые, скрытые с сайта, — их проще всего вернуть
  const addable = others
    .filter((candidate) => blockers(candidate).length === 0)
    .sort((a, b) => Number(b.representation === "key") - Number(a.representation === "key"));
  const unavailable = others.filter((candidate) => blockers(candidate).length > 0);

  function change(next: string[], text: string) {
    setSelected(next);
    setMessage(null);
    setAnnounce(text);
  }

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= selected.length) return;
    const next = [...selected];
    [next[index], next[target]] = [next[target]!, next[index]!];
    change(next, `«${byId.get(next[target]!)?.title}» — ${target + 1}-я из ${next.length}`);
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await sendJson("/api/admin/services/key-composition", "PUT", { ids: selected, expected: shown });
      if (!res) return;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: keyCompositionErrorText(res.data, (id) => byId.get(id)?.title ?? id) });
        return;
      }
      setMessage({ kind: "ok", text: selected.length === 0 ? "Сохранено: блока «Ключевые услуги» на сайте нет." : "Состав блока сохранён." });
      router.refresh();
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  const countHint =
    selected.length === 0
      ? "Блока на сайте не будет."
      : selected.length === 1
        ? `Одной услуги мало: добавьте ещё хотя бы одну — или уберите и эту, чтобы скрыть блок.`
        : `Выбрано ${selected.length} из ${SERVICE_PUBLIC_LIMITS.keyMax}.`;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="key-composition-heading">
      <div>
        <h2 id="key-composition-heading" className="text-xl font-semibold">
          Ключевые услуги
        </h2>
        <p className="text-sm opacity-60 max-w-3xl">
          Крупные карточки с фото в начале страницы «Услуги». {KEY_COMPOSITION_TEXT} Выберите состав и порядок и сохраните —
          всё применится одним сохранением. Убранная услуга скрывается с сайта, её данные сохраняются.
        </p>
      </div>

      <div className="bg-card rounded-2xl shadow-sm p-4 md:p-5 flex flex-col gap-4">
        {selected.length === 0 ? (
          <p className="rounded-xl border border-dashed border-black/15 px-4 py-6 text-center text-sm opacity-70">
            В блоке нет услуг — на сайте его не будет.
          </p>
        ) : (
          <ol className="flex flex-col gap-2" aria-label="Состав блока по порядку">
            {selected.map((id, index) => {
              const candidate = byId.get(id);
              const title = candidate?.title ?? id;
              return (
                <li key={id} className="flex items-center gap-3 rounded-xl border border-black/10 px-3 py-2.5">
                  <span className="w-5 shrink-0 text-sm tabular-nums opacity-50">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/admin/services/${id}`} className="font-medium hover:text-accent break-words">
                      {title}
                    </Link>
                    {candidate && candidate.name !== title && <p className="text-xs opacity-60 break-words">{candidate.name}</p>}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button type="button" onClick={() => move(index, -1)} disabled={busy || index === 0} aria-label={`Выше: «${title}»`} className={iconButton}>
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => move(index, 1)}
                      disabled={busy || index === selected.length - 1}
                      aria-label={`Ниже: «${title}»`}
                      className={iconButton}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => change(selected.filter((x) => x !== id), `Убрано из блока: «${title}»`)}
                      disabled={busy}
                      className={`${secondaryButton} text-red-700`}
                    >
                      Убрать<span className="sr-only"> «{title}»</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <p className={allowed ? "text-sm opacity-70" : "text-sm text-red-600"}>{countHint}</p>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium" id="key-add-label">
            Добавить в блок
          </p>
          {full ? (
            <p className="text-xs opacity-60">В блоке {SERVICE_PUBLIC_LIMITS.keyMax} услуги — больше нельзя. Уберите одну, чтобы добавить другую.</p>
          ) : addable.length === 0 ? (
            <p className="text-xs opacity-60">Подходящих услуг нет: ключевой нужны текст карточки и фото.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-black/5" aria-labelledby="key-add-label">
              {addable.map((candidate) => (
                <li key={candidate.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium break-words">{candidate.title}</p>
                    <p className="text-xs opacity-60">{currentState(candidate)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => change([...selected, candidate.id], `Добавлено в блок: «${candidate.title}», ${selected.length + 1}-я`)}
                    disabled={busy}
                    className={secondaryButton}
                  >
                    Добавить<span className="sr-only"> «{candidate.title}»</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {unavailable.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer w-fit opacity-70 hover:opacity-100">Нельзя добавить: {unavailable.length}</summary>
              <p className="mt-2 text-xs opacity-60 max-w-3xl">
                Ключевой услуге нужны текст карточки (до {SERVICE_PUBLIC_LIMITS.keyTeaserMax} символов) и фото. Текст правится на
                странице услуги; загрузка фото появится позже.
              </p>
              <ul className="mt-2 flex flex-col gap-1">
                {unavailable.map((candidate) => (
                  <li key={candidate.id} className="flex flex-wrap gap-x-2">
                    <Link href={`/admin/services/${candidate.id}`} className="hover:text-accent">
                      {candidate.title}
                    </Link>
                    <span className="opacity-60">— {blockers(candidate).join(", ")}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-black/5 pt-4">
          <button type="button" onClick={save} disabled={busy || !changed || !allowed} className={primaryButton}>
            {busy ? "Сохраняем…" : "Сохранить состав"}
          </button>
          {changed && (
            <button type="button" onClick={() => change(shown, "Изменения состава отменены")} disabled={busy} className={secondaryButton}>
              Отменить изменения
            </button>
          )}
          {selected.length > 0 && (
            <button type="button" onClick={() => change([], "Из блока убраны все услуги")} disabled={busy} className={secondaryButton}>
              Убрать все
            </button>
          )}
        </div>
        <div aria-live="polite">
          {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
        </div>
        <p aria-live="polite" className="sr-only">
          {announce}
        </p>
      </div>
    </section>
  );
}
