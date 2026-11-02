"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FocusEvent } from "react";
import { BackToList } from "@/components/admin/services/BackToList";
import { BasicTab } from "@/components/admin/services/editor/BasicTab";
import { BookingTab } from "@/components/admin/services/editor/BookingTab";
import { EditorProvider, type CategoryOption, type EditorApi } from "@/components/admin/services/editor/context";
import { SiteTab } from "@/components/admin/services/editor/SiteTab";
import { TabList, TabPanel } from "@/components/admin/services/editor/Tabs";
import { primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { serviceErrorText } from "@/components/admin/services/serviceAdmin";
import { Chip, useUnsavedGuard } from "@/components/admin/services/ui";
import { useFieldValidation } from "@/lib/useFieldValidation";
import {
  basesOf,
  evaluateDraft,
  saveBlockedLine,
  takeCurrentExpanded,
  toDraft,
  whereServerError,
  type EditableService,
  type EditorTab,
  type ExpandedSection,
  type ExpandedSubtab,
  type Reveal,
} from "@/lib/serviceEditorDraft";
import { toPhotoForms, type ServiceMediaImage } from "@/lib/serviceMedia";
import { listBadge } from "@/lib/servicesListView";
import type { ServiceOverview } from "@/lib/servicesAdminView";
import type { ExpandedConflictState } from "@/lib/db/services";

export type { CategoryOption, EditableService };

interface Message {
  kind: "ok" | "error";
  text: string;
  /** Куда вести владельца, если отказ связан с конкретным полем */
  target?: { tab: EditorTab; anchor?: string; reveal?: Reveal };
}

const TABS: { id: EditorTab; label: string }[] = [
  { id: "basic", label: "Основное" },
  { id: "booking", label: "В заявке" },
  { id: "site", label: "На сайте" },
];

/** Поля, у которых id не совпадает с ключом ошибки (lib/serviceEditorDraft.ts → ProblemKey) */
const PROBLEM_OF_FIELD: Record<string, string> = { "cost-mode": "cost", photos: "image", visible: "composition", "expanded-slug": "slug" };

/** Фокус на поле после переключения вкладки/секции: элемент появляется в следующем кадре */
function focusAnchor(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

/**
 * Редактор услуги: три вкладки «Основное | В заявке | На сайте» над одним общим черновиком. На экране
 * только активная вкладка (остальные в разметке с `hidden`: не в порядке Tab, загрузки фото не
 * обрываются). Один черновик, одно атомарное сохранение (один PATCH, одна транзакция на сервере);
 * переключатели, порядок и правки возможностей ничего не сохраняют сами. Проверки на сервере
 * (lib/db/services.ts) — основные: форма только подсказывает, список «Нужно исправить» — это то, что
 * запись заведомо отклонит (lib/serviceEditorDraft.ts).
 *
 * Конфликт (409): ничего не записано, правки и тексты остаются; «Показать актуальные» подменяет только
 * ту область фото/пунктов, которую изменили в другой вкладке, и её `expected`. «Отменить изменения» после
 * этого заново берёт состояние с сервера, а не объявляет набранное сохранённым.
 */
export function ServiceEditor({
  service,
  counts,
  categories,
  overview,
  initialTab = "basic",
}: {
  service: EditableService;
  counts: { key: number; expanded: number };
  categories: CategoryOption[];
  overview: ServiceOverview;
  /** Вкладка при открытии: ссылка с экрана «Форма заявки» ведёт сразу к категории */
  initialTab?: EditorTab;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(service);
  const [values, setValues] = useState(() => toDraft(service));
  // Фото и пункты так, как их отдал сервер: от них считается, менял ли владелец фото, и они же уходят в
  // PATCH как expected. Обновляются приходом новой версии или «Показать актуальные»
  const [bases, setBases] = useState(() => basesOf(service));
  // 409: фото услуги / фото мест и пункты страницы изменили в другой вкладке; здесь — их актуальное состояние
  const [staleMedia, setStaleMedia] = useState<ServiceMediaImage[] | null>(null);
  const [staleExpanded, setStaleExpanded] = useState<ExpandedConflictState | null>(null);
  // Базы подменены актуальным с сервера, а тексты формы остались прежними: «Отменить» берёт сервер заново
  const [rebased, setRebased] = useState(false);
  // Идущие загрузки фото: ключ — место
  const [uploads, setUploads] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<null | "save" | "delete">(null);
  // Пока идёт запрос и пока страница получает новую версию, форма заперта: иначе правки,
  // набранные в это время, затёр бы приход новой версии (сброс формы ниже)
  const [refreshing, startRefresh] = useTransition();
  const [lastAction, setLastAction] = useState<typeof busy>(null);
  const locked = busy !== null || refreshing;
  const pending = busy ?? (refreshing ? lastAction : null);
  const [message, setMessage] = useState<Message | null>(null);

  // Состояние экрана, не входящее в черновик и в PATCH
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [subtab, setSubtab] = useState<ExpandedSubtab>("promo");
  const [openSections, setOpenSections] = useState<ReadonlySet<ExpandedSection>>(() => new Set());
  const [detailsRevealed, setDetailsRevealed] = useState(false);

  // Панель «Сохранить» прилипает к низу экрана; поле под ней докручиваем при переходе по Tab
  const saveBar = useRef<HTMLDivElement>(null);
  function keepAboveSaveBar(event: FocusEvent<HTMLDivElement>) {
    const bar = saveBar.current;
    // Фокус из окна возможности (оно в body, но события React всплывают сюда) к странице не относится
    if (!bar || bar.contains(event.target) || !event.currentTarget.contains(event.target)) return;
    const overlap = event.target.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
    if (overlap > -8) window.scrollBy({ top: overlap + 16 });
  }

  // Сервер прислал новую версию (router.refresh после сохранения) — форма берёт её; вкладка и секции остаются
  if (saved !== service) {
    setSaved(service);
    setValues(toDraft(service));
    setBases(basesOf(service));
    setStaleMedia(null);
    setStaleExpanded(null);
    setRebased(false);
  }

  const result = evaluateDraft({ service, bases, counts }, values);
  // Поле красное, только когда из него ушли (или перешли к нему из списка «Нужно исправить»): поля показывают уже отфильтрованные
  // ошибки, а список блокеров и кнопка «Сохранить» работают по полному результату
  const validation = useFieldValidation();
  const shownResult: typeof result = {
    ...result,
    problems: Object.fromEntries(Object.entries(result.problems).filter(([key]) => validation.checked(key))),
    factProblems: Object.fromEntries(Object.entries(result.factProblems).filter(([key]) => validation.checked(`service-fact-${key}`))),
    infoProblems: Object.fromEntries(Object.entries(result.infoProblems).filter(([key]) => validation.checked(`service-info-fact-${key}`))),
    slugProblem: validation.checked("slug") ? result.slugProblem : undefined,
  };
  const uploading = uploads.size > 0;
  useUnsavedGuard(result.changed);

  const set: EditorApi["set"] = (key, value) => {
    setValues((current) => ({ ...current, [key]: value }));
    setMessage(null);
  };
  const update: EditorApi["update"] = (apply) => {
    setValues(apply);
    setMessage(null);
  };

  function markUpload(key: string, isBusy: boolean) {
    setUploads((current) => {
      if (current.has(key) === isBusy) return current;
      const next = new Set(current);
      if (isBusy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function goTo(target: { tab: EditorTab; anchor?: string; reveal?: Reveal }) {
    setTab(target.tab);
    const reveal = target.reveal;
    if (reveal?.subtab) setSubtab(reveal.subtab);
    if (reveal?.section) {
      const section = reveal.section;
      setOpenSections((current) => new Set(current).add(section));
    }
    if (reveal?.details) setDetailsRevealed(true);
    if (target.anchor) {
      const anchor = target.anchor;
      touchField(anchor);
      window.setTimeout(() => focusAnchor(anchor), 60);
    }
  }

  /** Ушли из поля или перешли к нему из списка: id поля `field-имя` → ключ ошибки `имя` (у нескольких полей ключ другой) */
  function touchField(id: string) {
    if (!id) return;
    validation.touch(id);
    if (id.startsWith("field-")) {
      const name = id.slice("field-".length);
      validation.touch(PROBLEM_OF_FIELD[name] ?? name);
    }
  }

  // ── Действия ──────────────────────────────────────────────────────────────────────────
  async function run(kind: "save" | "delete", action: () => Promise<boolean>) {
    setBusy(kind);
    setLastAction(kind);
    setMessage(null);
    try {
      if (await action()) startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Ничего не сохранено — попробуйте ещё раз." });
    } finally {
      setBusy(null);
    }
  }

  // Кнопка нажимается, пока есть что сохранять. При ошибках она приглушена, рядом причина; нажатие не пишет ничего, а показывает
  // все ошибочные поля и переводит фокус на первое из них (общие условия — на первое из них, если полей с ошибкой нет)
  const canAttempt = result.changed && !locked && !uploading;
  const blocked = canAttempt && result.blockers.length > 0;
  const blockedLine = blocked ? saveBlockedLine(result.blockers) : null;

  function save() {
    if (!canAttempt) return;
    if (result.blockers.length > 0) {
      validation.attempt();
      goTo(result.blockers.find((blocker) => !blocker.general) ?? result.blockers[0]!);
      return;
    }
    const patch = result.patch;
    return run("save", async () => {
      const res = await sendJson(`/api/admin/services/${service.id}`, "PATCH", patch);
      if (!res) return false;
      if (res.status === 409 && res.data.error === "expanded_conflict") {
        // Ничего не записано, форма остаётся как есть; «Показать актуальные» возьмёт конфликтующие места и пункты
        setStaleExpanded(res.data.current as ExpandedConflictState);
        return false;
      }
      if (res.status === 409 && res.data.error === "media_conflict") {
        setStaleMedia(Array.isArray(res.data.current) ? (res.data.current as ServiceMediaImage[]) : []);
        return false;
      }
      if (res.status !== 200) {
        setMessage({ kind: "error", text: serviceErrorText(res.data), target: whereServerError(res.data) ?? undefined });
        return false;
      }
      setStaleMedia(null);
      setStaleExpanded(null);
      setMessage({ kind: "ok", text: "Сохранено" });
      return true;
    });
  }

  function remove() {
    return run("delete", async () => {
      const res = await sendJson(`/api/admin/services/${service.id}`, "DELETE");
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: serviceErrorText(res.data) });
        return false;
      }
      router.push("/admin/services");
      return false;
    });
  }

  /** Взять фото услуги, какими они сейчас на сервере; тексты и остальные поля не трогаются */
  function takeCurrentPhotos() {
    if (!staleMedia) return;
    setBases((current) => ({ ...current, media: staleMedia }));
    setValues((current) => ({ ...current, photos: toPhotoForms(staleMedia) }));
    setStaleMedia(null);
    setRebased(true);
    setMessage(null);
  }

  /** Взять только те места фото и пункты, что изменили в другой вкладке; тексты и остальное остаются */
  function takeCurrentPage() {
    if (!staleExpanded) return;
    const taken = takeCurrentExpanded(values.expanded, bases.expanded, staleExpanded);
    setBases((current) => ({ ...current, expanded: taken.base }));
    setValues((current) => ({ ...current, expanded: taken.form }));
    setStaleExpanded(null);
    setRebased(true);
    setMessage(null);
  }

  /**
   * Отменить все несохранённые изменения. Если после конфликта базы подменялись, набранные тексты были
   * бы «сохранёнными» только в глазах формы, поэтому состояние берётся с сервера заново.
   */
  function cancelChanges() {
    if (locked || uploading) return;
    const needServer = rebased || staleMedia !== null || staleExpanded !== null;
    setValues(toDraft(service));
    setBases(basesOf(service));
    setStaleMedia(null);
    setStaleExpanded(null);
    setRebased(false);
    setMessage(null);
    if (needServer) startRefresh(() => router.refresh());
  }

  // ── Разметка ──────────────────────────────────────────────────────────────────────────
  const api: EditorApi = {
    service,
    values,
    set,
    update,
    result: shownResult,
    validation,
    locked,
    uploading,
    busyFor: (key) => (isBusy) => markUpload(key, isBusy),
    categories,
    counts,
    subtab,
    setSubtab,
    openSections,
    toggleSection: (section) =>
      setOpenSections((current) => {
        const next = new Set(current);
        if (next.has(section)) next.delete(section);
        else next.add(section);
        return next;
      }),
    detailsRevealed,
    goToField: goTo,
  };

  const badge = listBadge(overview);
  const publicLink = overview.representation === "expanded" && overview.onSite && overview.slug ? `/services/${overview.slug}` : null;
  // Метка у вкладки: общие условия — всегда, ошибки полей — когда поле уже проверено (как и сама красная рамка)
  const problemsOf = (id: EditorTab) =>
    result.blockers.filter((blocker) => blocker.tab === id && (blocker.general || validation.checked(blocker.anchor ?? blocker.id))).length;
  // Видимым сообщением остаются только общие условия; ошибка конкретного поля видна у самого поля
  const generalBlockers = result.blockers.filter((blocker) => blocker.general);
  const shownBlockers = generalBlockers.slice(0, 4);

  return (
    <div className="flex flex-col gap-4 pb-24" onFocus={keepAboveSaveBar}>
      <header>
        <BackToList className="text-sm text-accent hover:underline" />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="break-words text-2xl font-semibold md:text-3xl">{service.name}</h1>
          <Chip tone={badge.tone}>{badge.text}</Chip>
          <Chip tone={service.isActive ? "ok" : "muted"}>{service.isActive ? "В заявке" : "Не в заявке"}</Chip>
          {publicLink && (
            <a href={publicLink} target="_blank" rel="noopener noreferrer" className="text-sm text-accent-deep hover:underline">
              Посмотреть на сайте<span className="sr-only"> (откроется в новой вкладке)</span>
            </a>
          )}
        </div>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="flex flex-col gap-4"
        noValidate
      >
        <EditorProvider value={api}>
          <fieldset
            disabled={locked}
            aria-busy={locked}
            // Уход из любого поля формы: blur всплывает сюда; у переключателей id нет — берём имя группы
            onBlur={(event) => {
              const field = event.target as unknown as HTMLInputElement;
              // Поле само или место, внутри которого оно лежит (список фото): id вида `field-…`
              const owner = field.id?.startsWith("field-") ? field : field.closest?.<HTMLElement>('[id^="field-"]');
              touchField(owner?.id || field.name || "");
            }}
            className="flex min-w-0 flex-col gap-4"
          >
            <TabList
              label="Разделы редактора услуги"
              idPrefix="service-editor"
              active={tab}
              onChange={setTab}
              tabs={TABS.map((item) => ({ ...item, problems: problemsOf(item.id) }))}
            />
            <TabPanel idPrefix="service-editor" id="basic" active={tab === "basic"}>
              <BasicTab onDelete={() => void remove()} deleting={pending === "delete"} />
            </TabPanel>
            <TabPanel idPrefix="service-editor" id="booking" active={tab === "booking"}>
              <BookingTab />
            </TabPanel>
            <TabPanel idPrefix="service-editor" id="site" active={tab === "site"}>
              <SiteTab />
            </TabPanel>
          </fieldset>
        </EditorProvider>

        {/* Сохранение — внизу экрана, чтобы не листать форму */}
        <div ref={saveBar} className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 rounded-2xl bg-card/95 p-3 shadow-md backdrop-blur md:p-4">
          {staleMedia && (
            <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
              <p>Фото этой услуги изменили в другой вкладке. Ничего не сохранено; ваши тексты и правки остались в форме.</p>
              <button type="button" onClick={takeCurrentPhotos} disabled={locked} className={secondaryButton}>
                Показать актуальные фото
              </button>
            </div>
          )}
          {staleExpanded && (
            <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
              <p>Фото или возможности страницы изменили в другой вкладке. Ничего не сохранено; ваши тексты и правки остались в форме.</p>
              <button type="button" onClick={takeCurrentPage} disabled={locked} className={secondaryButton}>
                Показать актуальные
              </button>
            </div>
          )}
          {result.changed && generalBlockers.length > 0 && (
            <div role="group" aria-label="Нужно исправить перед сохранением" className="text-sm">
              <p className="font-medium text-red-700">Нужно исправить перед сохранением:</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {shownBlockers.map((blocker) => (
                  <li key={blocker.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-red-700">{blocker.text}</span>
                    <button type="button" onClick={() => goTo(blocker)} className="text-xs underline underline-offset-2">
                      Перейти<span className="sr-only">: {blocker.text}</span>
                    </button>
                  </li>
                ))}
                {generalBlockers.length > shownBlockers.length && <li className="text-xs opacity-70">и ещё {generalBlockers.length - shownBlockers.length}</li>}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <span className={`text-sm ${result.changed ? "font-medium" : "opacity-60"}`}>{result.changed ? "Есть несохранённые изменения" : "Изменений нет"}</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {result.changed && (
                <button type="button" onClick={cancelChanges} disabled={locked || uploading} className={secondaryButton}>
                  Отменить
                </button>
              )}
              <button type="submit" disabled={!canAttempt} aria-disabled={blocked || undefined} aria-describedby={blockedLine ? "service-save-reason" : undefined} className={`${primaryButton} aria-disabled:opacity-50`}>
                {pending === "save" ? "Сохраняем…" : uploading ? "Идёт загрузка фото…" : "Сохранить"}
              </button>
            </div>
          </div>
          {blockedLine && (
            <p id="service-save-reason" className="text-sm font-medium text-red-700 sm:text-right">
              {blockedLine}
            </p>
          )}
          <div aria-live="polite">
            {message && (
              <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>
                {message.text}
                {message.target && (
                  <>
                    {" "}
                    <button type="button" onClick={() => goTo(message.target!)} className="underline underline-offset-2">
                      Перейти к полю
                    </button>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
