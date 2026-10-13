"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { serviceErrorText } from "@/components/admin/services/serviceAdmin";
import { EXPANDED_INTRO_DEFAULT, EXPANDED_LIMITS, type ExpandedIntro } from "@/lib/serviceExpanded";
import { SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";

export interface ExpandedPromoItem {
  id: string;
  /** Заголовок промо на сайте */
  title: string;
  name: string;
  slug: string | null;
}

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

/**
 * «Особые возможности» (C8): промо расширенных услуг на странице «Услуги» — общий заголовок блока
 * (один на все услуги) и порядок промо, независимый от порядка заявки, ключевых и обычных. Что
 * показывать расширенной и её содержимое — на странице услуги.
 */
export function ExpandedPromoEditor({ items, intro }: { items: ExpandedPromoItem[]; intro: ExpandedIntro }) {
  const router = useRouter();
  const [order, setOrder] = useState(items.map((item) => item.id));
  const [syncedItems, setSyncedItems] = useState(items);
  const [label, setLabel] = useState(intro.label ?? "");
  const [heading, setHeading] = useState(intro.heading);
  const [syncedIntro, setSyncedIntro] = useState(intro);
  const [busy, setBusy] = useState<null | "order" | "intro">(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string; at: "order" | "intro" } | null>(null);
  const [announce, setAnnounce] = useState("");

  // Сервер прислал новую версию (после сохранения или обновления страницы)
  if (syncedItems !== items) {
    setSyncedItems(items);
    setOrder(items.map((item) => item.id));
  }
  if (syncedIntro !== intro) {
    setSyncedIntro(intro);
    setLabel(intro.label ?? "");
    setHeading(intro.heading);
  }

  const byId = new Map(items.map((item) => [item.id, item]));
  const orderChanged = JSON.stringify(order) !== JSON.stringify(items.map((item) => item.id));
  const introChanged = label.trim() !== (intro.label ?? "") || heading.trim() !== intro.heading;
  const headingMissing = heading.trim() === "";

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setOrder(next);
    setMessage(null);
    setAnnounce(`«${byId.get(next[target]!)?.title}» — ${target + 1}-я из ${next.length}`);
  }

  async function save(kind: "order" | "intro") {
    setBusy(kind);
    setMessage(null);
    try {
      const res =
        kind === "order"
          ? await sendJson("/api/admin/services/expanded-order", "PUT", { ids: order })
          : await sendJson("/api/admin/services/expanded-intro", "PUT", { label: label.trim() === "" ? null : label, heading });
      if (!res) return;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: serviceErrorText(res.data), at: kind });
        return;
      }
      setMessage({ kind: "ok", text: "Сохранено", at: kind });
      router.refresh();
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз.", at: kind });
    } finally {
      setBusy(null);
    }
  }

  const note = (at: "order" | "intro") =>
    message?.at === at && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="services-expanded-admin-heading">
      <div>
        <h2 id="services-expanded-admin-heading" className="text-xl font-semibold">
          Особые возможности
        </h2>
        <p className="text-sm opacity-60 max-w-3xl">
          Промо расширенных услуг на странице «Услуги» — после списка «Ещё для вашего комфорта». На сайте их может быть до{" "}
          {SERVICE_PUBLIC_LIMITS.expandedMax}. Сделать услугу расширенной и заполнить её страницу — на странице услуги.
        </p>
      </div>

      <div className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Порядок промо</h3>
          {items.length === 0 ? (
            <p className="text-sm opacity-60">Расширенных услуг на сайте нет — блока на странице тоже нет.</p>
          ) : (
            <>
              <ol className="flex flex-col gap-2">
                {order.map((id, index) => {
                  const item = byId.get(id);
                  if (!item) return null;
                  return (
                    <li key={id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 px-3 py-2">
                      <div className="min-w-0">
                        <span className="mr-2 text-xs tabular-nums opacity-50">{index + 1}</span>
                        <Link href={`/admin/services/${id}`} className="font-medium hover:text-accent break-words">
                          {item.title}
                        </Link>
                        {item.title !== item.name && <span className="ml-2 text-xs opacity-60">({item.name})</span>}
                        {item.slug && (
                          <a href={`/services/${item.slug}`} target="_blank" rel="noopener noreferrer" className="ml-2 text-xs text-accent-deep hover:underline">
                            /services/{item.slug}
                          </a>
                        )}
                      </div>
                      <div className="flex gap-1.5">
                        <button type="button" onClick={() => move(index, -1)} disabled={index === 0 || busy !== null} aria-label={`Выше: «${item.title}»`} className={iconButton}>
                          ↑
                        </button>
                        <button
                          type="button"
                          onClick={() => move(index, 1)}
                          disabled={index === order.length - 1 || busy !== null}
                          aria-label={`Ниже: «${item.title}»`}
                          className={iconButton}
                        >
                          ↓
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <p className="text-xs opacity-60">
                На широком экране раскладка чередуется сама: 1-е и 3-е промо — текст слева, 2-е — фото слева.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => void save("order")} disabled={!orderChanged || busy !== null} className={primaryButton}>
                  {busy === "order" ? "Сохраняем…" : "Сохранить порядок"}
                </button>
                {orderChanged && (
                  <button type="button" onClick={() => setOrder(items.map((item) => item.id))} disabled={busy !== null} className={secondaryButton}>
                    Отменить
                  </button>
                )}
              </div>
              <div aria-live="polite">{note("order")}</div>
            </>
          )}
        </div>

        <form
          className="flex flex-col gap-3 border-t border-black/5 pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (introChanged && !headingMissing && busy === null) void save("intro");
          }}
          noValidate
        >
          <div>
            <h3 className="text-sm font-medium">Общий заголовок блока</h3>
            <p className="text-xs opacity-60 max-w-3xl">
              Показывается над промо, когда на сайте две или три расширенные услуги. При одной общего заголовка нет — только её
              промо. Один на все услуги.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="expanded-intro-label" className="text-sm font-medium">
                Надзаголовок
              </label>
              <input
                id="expanded-intro-label"
                value={label}
                maxLength={EXPANDED_LIMITS.introLabel}
                onChange={(e) => {
                  setLabel(e.target.value);
                  setMessage(null);
                }}
                aria-describedby="expanded-intro-label-hint"
                className={fieldClass}
              />
              <p id="expanded-intro-label-hint" className="text-xs opacity-60">
                Необязательно. Предложенный: «{EXPANDED_INTRO_DEFAULT.label}».
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="expanded-intro-heading" className="text-sm font-medium">
                Заголовок
              </label>
              <input
                id="expanded-intro-heading"
                value={heading}
                maxLength={EXPANDED_LIMITS.introHeading}
                onChange={(e) => {
                  setHeading(e.target.value);
                  setMessage(null);
                }}
                aria-invalid={headingMissing ? true : undefined}
                aria-describedby="expanded-intro-heading-hint"
                className={fieldClass}
              />
              <p id="expanded-intro-heading-hint" className={headingMissing ? "text-xs text-red-600" : "text-xs opacity-60"}>
                {headingMissing ? "Укажите заголовок" : `Предложенный: «${EXPANDED_INTRO_DEFAULT.heading}».`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!introChanged || headingMissing || busy !== null} className={primaryButton}>
              {busy === "intro" ? "Сохраняем…" : "Сохранить заголовок"}
            </button>
          </div>
          <div aria-live="polite">{note("intro")}</div>
        </form>
      </div>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </section>
  );
}
