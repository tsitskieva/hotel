"use client";

import { useFieldValidation } from "@/lib/useFieldValidation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FocusEvent } from "react";
import { BasicTab } from "@/components/admin/rooms/editor/BasicTab";
import { CardTab } from "@/components/admin/rooms/editor/CardTab";
import { PageTab } from "@/components/admin/rooms/editor/PageTab";
import { RoomEditorProvider, type RoomEditorApi } from "@/components/admin/rooms/editor/context";
import { CategoryAmenitiesPicker, type PickerAmenity } from "@/components/admin/rooms/CategoryAmenitiesPicker";
import { FieldGroup } from "@/components/admin/rooms/editor/FormBits";
import {
  CategoryStateBadge,
  ConflictList,
  categoryState,
  primaryButton,
  roomErrorText,
  secondaryButton,
  sendJson,
  type ConflictRecord,
} from "@/components/admin/rooms/roomAdmin";
import { TabList, TabPanel } from "@/components/admin/services/editor/Tabs";
import { useUnsavedGuard } from "@/components/admin/services/ui";
import { ROOM_FIELD_LABELS, type RoomCategoryFieldKey } from "@/lib/roomCategoryFields";
import {
  ROOM_EDITOR_TABS,
  blockersByTab,
  cancelNeedsRefresh,
  evaluateDraft,
  toDraft,
  type EditableCategory,
  type RoomDraft,
  type RoomEditorTab,
  type TextKey,
} from "@/lib/roomEditorDraft";
import { toPhotoForms, type ServiceMediaImage } from "@/lib/serviceMedia";

export type { EditableCategory };

interface Message {
  kind: "ok" | "error";
  text: string;
  records?: ConflictRecord[];
  /** Куда ведёт «Перейти к полю» */
  target?: { tab: RoomEditorTab; id: string };
}

/** Куда вести владельца после отказа сервера */
function errorTarget(data: Record<string, unknown>): Message["target"] {
  switch (data.error) {
    case "units_conflict":
      return { tab: "basic", id: "field-unitsCount" };
    case "capacity_conflict":
      return { tab: "basic", id: "field-capacity" };
    case "slug_taken":
    case "slug_locked":
      return { tab: "basic", id: "field-slug" };
    case "feature_incomplete":
      return { tab: "page", id: "field-feature-heading" };
    case "card_specs_invalid":
      return { tab: "card", id: "field-card-specs" };
    case "amenity_missing":
      return { tab: "amenities", id: "field-amenities" };
    case "required_missing": {
      const first = Array.isArray(data.fields) ? (data.fields[0] as RoomCategoryFieldKey | undefined) : undefined;
      return first && first !== "keyFeatures" ? { tab: tabOfField(first), id: `field-${first}` } : undefined;
    }
    default:
      return undefined;
  }
}

function tabOfField(key: RoomCategoryFieldKey): RoomEditorTab {
  return key === "contextLabel" || key === "description" || key === "highlight" ? "card" : key === "tagline" || key === "storyHeading" || key === "longDescription" || key === "additionalNote" ? "page" : "basic";
}

/**
 * Редактор категории номера: четыре вкладки над одним общим черновиком и одним атомарным сохранением (один
 * PATCH). Вкладки остаются в разметке с `hidden`, поэтому ввод и загрузки фото переживают переключение. Панель
 * «Сохранить» видна только при изменениях. Продажа опубликованной категории — поле черновика; первая публикация
 * и удаление — отдельные подтверждаемые действия. Проверки на сервере (lib/db/rooms.ts) — основные: форма только
 * подсказывает.
 */
export function RoomCategoryEditor({
  category,
  groups,
  amenityCatalog,
}: {
  category: EditableCategory;
  groups: string[];
  amenityCatalog: PickerAmenity[];
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(category);
  const [draft, setDraft] = useState<RoomDraft>(() => toDraft(category));
  // Фото так, как их отдал сервер: от них считается, менял ли владелец фото, и они же уходят в PATCH как expected
  const [mediaBase, setMediaBase] = useState<ServiceMediaImage[]>(category.images);
  const [uploadBusy, setUploadBusy] = useState(false);
  // Сервер ответил 409: фото изменили в другой вкладке; здесь — их актуальный список
  const [staleMedia, setStaleMedia] = useState<ServiceMediaImage[] | null>(null);
  const [featureOpen, setFeatureOpen] = useState(false);
  // Порядок удобств раскрыт, пока владелец сам его не свернул; сброса при смене вкладки и обновлении страницы нет
  const [amenityOrderOpen, setAmenityOrderOpen] = useState(true);
  const [tab, setTab] = useState<RoomEditorTab>("basic");
  const [busy, setBusy] = useState<null | "save" | "publish" | "delete">(null);
  // Пока идёт запрос и пока страница получает с сервера новую версию, форма заперта: иначе правки, набранные
  // в это время, затёр бы приход новой версии (сброс формы ниже)
  const [refreshing, startRefresh] = useTransition();
  const [lastAction, setLastAction] = useState<typeof busy>(null);
  const locked = busy !== null || refreshing;
  const pending = busy ?? (refreshing ? lastAction : null);
  const [message, setMessage] = useState<Message | null>(null);
  const [confirm, setConfirm] = useState<null | "units" | "delete">(null);

  // Вкладки прилипают к верху экрана, панель — к низу. Браузер при переходе по Tab не прокручивает к элементу, который
  // виден хотя бы краем, — и тот оказывается под одной из них. Докручиваем сами.
  const saveBar = useRef<HTMLDivElement>(null);
  const tabsBar = useRef<HTMLDivElement>(null);
  function keepInView(event: FocusEvent) {
    const target = event.target.getBoundingClientRect();
    const bar = saveBar.current;
    if (bar && !bar.contains(event.target)) {
      const overlap = target.bottom - bar.getBoundingClientRect().top;
      if (overlap > -8) return window.scrollBy({ top: overlap + 16 });
    }
    const tabs = tabsBar.current;
    if (tabs && !tabs.contains(event.target)) {
      const overlap = tabs.getBoundingClientRect().bottom - target.top;
      if (overlap > -8) window.scrollBy({ top: -(overlap + 16) });
    }
  }

  // Сервер прислал новую версию (router.refresh после сохранения или отмены) — форма берёт её; вкладка остаётся
  if (saved !== category) {
    setSaved(category);
    setDraft(toDraft(category));
    setMediaBase(category.images);
    setStaleMedia(null);
    setFeatureOpen(false);
    setConfirm(null);
  }

  const evaluation = evaluateDraft(category, draft, mediaBase);
  const { patch, changed, blockers } = evaluation;
  // Поле красное, только когда из него ушли (или перешли к нему из списка «Нужно исправить»): поля показывают отфильтрованные
  // ошибки, а список блокеров и кнопка «Сохранить» работают по полному результату
  const validation = useFieldValidation();
  const shownEvaluation: typeof evaluation = {
    ...evaluation,
    problems: Object.fromEntries(Object.entries(evaluation.problems).filter(([key]) => validation.checked(`field-${key}`))),
    specProblems: Object.fromEntries(Object.entries(evaluation.specProblems).filter(([key]) => validation.checked(`card-spec-${key}`))),
    featureProblems: Object.fromEntries(Object.entries(evaluation.featureProblems).filter(([key]) => validation.checked(`field-feature-${key}`))),
  };
  const state = categoryState(category);
  const showBar = changed || staleMedia !== null || confirm === "units";
  // Кнопка доступна, пока есть что сохранять: при ошибках нажатие не пишет ничего, а показывает все ошибочные поля и
  // переводит фокус на первое из них. Все блокеры категории — ошибки конкретных полей, видимого списка у них нет
  const canAttempt = !locked && !uploadBusy && changed;
  const canSave = canAttempt && blockers.length === 0;
  const title = category.fields.name ?? "Без названия";
  // Метка у вкладки — когда поле уже проверено (как и красная рамка)
  const problemsByTab = blockersByTab(blockers.filter((blocker) => validation.checked(blocker.target)));

  // Нейтральное предупреждение при уходе по ссылкам и закрытии вкладки; «Назад» браузера не ловится
  useUnsavedGuard(changed);

  function update(change: (current: RoomDraft) => RoomDraft) {
    setDraft(change);
    setMessage(null);
  }

  function setValue(key: TextKey, value: string) {
    update((current) => ({
      ...current,
      values: { ...current.values, [key]: value },
      slugEdited: key === "slug" ? true : current.slugEdited,
    }));
  }

  function goTo(nextTab: RoomEditorTab, id: string) {
    setTab(nextTab);
    validation.touch(id);
    if (id.startsWith("field-feature-")) setFeatureOpen(true);
    // Вкладка показывается после отрисовки — фокус и прокрутка сразу следом
    setTimeout(() => {
      const element = document.getElementById(id);
      if (!element) return;
      // По центру окна: ни под вкладками сверху, ни под панелью снизу
      element.scrollIntoView({ block: "center" });
      element.focus({ preventScroll: true });
    }, 0);
  }

  // ── Действия ──────────────────────────────────────────────────────────────────────────
  async function run(kind: "save" | "publish" | "delete", action: () => Promise<boolean>) {
    setBusy(kind);
    setLastAction(kind);
    setMessage(null);
    try {
      if (await action()) startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(null);
    }
  }

  function save() {
    setConfirm(null);
    return run("save", async () => {
      const res = await sendJson(`/api/admin/rooms/${category.id}`, "PATCH", patch);
      if (!res) return false;
      if (res.status === 409 && res.data.error === "media_conflict") {
        // Черновик не трогаем: набранный текст и свои правки фото остаются на месте, ничего не записано
        setStaleMedia(Array.isArray(res.data.current) ? (res.data.current as ServiceMediaImage[]) : []);
        setMessage({ kind: "error", text: roomErrorText(res.data) });
        return false;
      }
      if (res.status !== 200) {
        setMessage({
          kind: "error",
          text: roomErrorText(res.data, { unitsCount: patch.unitsCount as number, capacity: patch.capacity as number }),
          records: Array.isArray(res.data.records) ? (res.data.records as ConflictRecord[]) : undefined,
          target: errorTarget(res.data),
        });
        return false;
      }
      setStaleMedia(null);
      setMessage({ kind: "ok", text: "Сохранено" });
      return true;
    });
  }

  /** Взять фото, какими они сейчас на сервере; только фото и их expected — остальное в черновике не меняется */
  function takeCurrentPhotos() {
    if (!staleMedia) return;
    setMediaBase(staleMedia);
    setDraft((current) => ({ ...current, photos: toPhotoForms(staleMedia) }));
    setStaleMedia(null);
    setMessage(null);
  }

  /**
   * «Отменить»: вернуть сохранённое состояние. Если фото уже обновлены с сервера («Показать актуальные фото»),
   * страница устарела, поэтому остальное берётся с сервера (`router.refresh()`), а не из её копии.
   */
  function cancel() {
    if (locked || uploadBusy) return;
    const refresh = cancelNeedsRefresh(category, mediaBase);
    setDraft({ ...toDraft(category), photos: toPhotoForms(refresh ? mediaBase : category.images) });
    setStaleMedia(null);
    setFeatureOpen(false);
    setConfirm(null);
    setMessage(null);
    if (refresh) {
      setLastAction("save");
      startRefresh(() => router.refresh());
    }
  }

  function publish() {
    void run("publish", async () => {
      const res = await sendJson(`/api/admin/rooms/${category.id}/publish`, "POST");
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: publishErrorText(res.data) });
        return false;
      }
      setMessage({ kind: "ok", text: "Опубликовано — категория на сайте и в бронировании" });
      return true;
    });
  }

  function remove() {
    setConfirm(null);
    void run("delete", async () => {
      const res = await sendJson(`/api/admin/rooms/${category.id}`, "DELETE");
      if (!res) return false;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: roomErrorText(res.data) });
        return false;
      }
      router.push("/admin/rooms");
      return false;
    });
  }

  const api: RoomEditorApi = {
    category,
    state,
    draft,
    evaluation: shownEvaluation,
    locked,
    pending: pending === "save" || pending === "publish" || pending === "delete" ? pending : null,
    uploadBusy,
    setUploadBusy,
    groups,
    amenityCatalog,
    setValue,
    update,
    staleMedia,
    featureOpen,
    setFeatureOpen,
    confirm,
    setConfirm,
    publish,
    remove,
    goTo,
  };

  const messageNode = message && (
    <div className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>
      <p>
        {message.text}
        {message.target && (
          <>
            {" "}
            <button type="button" onClick={() => goTo(message.target!.tab, message.target!.id)} className="underline underline-offset-2">
              Перейти к полю
            </button>
          </>
        )}
      </p>
      {message.records && <ConflictList records={message.records} />}
    </div>
  );

  return (
    <div className="flex flex-col gap-4 pb-24" onFocus={keepInView}>
      <header>
        <Link href="/admin/rooms" className="text-sm text-accent hover:underline">
          ← Категории номеров
        </Link>
        {/* Шапка, состояние продаж и ссылка на сайт — по сохранённым данным, а не по черновику */}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="break-words text-2xl font-semibold md:text-3xl">{title}</h1>
          <CategoryStateBadge state={state} />
          {state === "on_sale" && category.fields.slug && (
            <a href={`/rooms/${category.fields.slug}`} target="_blank" rel="noopener noreferrer" className="text-sm text-accent-deep hover:underline">
              Посмотреть на сайте<span className="sr-only"> (откроется в новой вкладке)</span>
            </a>
          )}
        </div>
        <div aria-live="polite" className="mt-1.5 empty:hidden">
          {!showBar && messageNode}
        </div>
      </header>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!canAttempt) return;
          if (blockers.length > 0) {
            validation.attempt();
            goTo(blockers[0]!.tab, blockers[0]!.target);
            return;
          }
          if (evaluation.unitsDecrease) setConfirm("units");
          else void save();
        }}
        className="flex flex-col gap-4"
        noValidate
      >
        <RoomEditorProvider value={api}>
          <fieldset
            disabled={locked}
            aria-busy={locked}
            // Уход из любого поля формы: blur всплывает сюда
            onBlur={(event) => {
              const id = (event.target as unknown as HTMLElement).id;
              if (id) validation.touch(id);
            }}
            className="flex min-w-0 flex-col gap-4"
          >
            {/* Вкладки прилипают к верху экрана (над полями, ниже меню и окон): переключаться можно с любого места формы */}
            <div ref={tabsBar} className="sticky top-0 z-20 -mx-1 bg-background px-1 pt-1">
              <TabList
                label="Разделы редактора категории"
                idPrefix="room-editor"
                active={tab}
                onChange={setTab}
                tabs={ROOM_EDITOR_TABS.map((item) => ({ ...item, problems: problemsByTab[item.id] }))}
              />
            </div>
            <TabPanel idPrefix="room-editor" id="basic" active={tab === "basic"}>
              <BasicTab />
            </TabPanel>
            <TabPanel idPrefix="room-editor" id="card" active={tab === "card"}>
              <CardTab />
            </TabPanel>
            <TabPanel idPrefix="room-editor" id="page" active={tab === "page"}>
              <PageTab />
            </TabPanel>
            <TabPanel idPrefix="room-editor" id="amenities" active={tab === "amenities"}>
              <FieldGroup title="Удобства">
                <CategoryAmenitiesPicker catalog={amenityCatalog} selected={draft.amenityIds}
                  onChange={(ids) => update((current) => ({ ...current, amenityIds: ids }))}
                  orderOpen={amenityOrderOpen}
                  onOrderOpenChange={setAmenityOrderOpen}
                />
              </FieldGroup>
            </TabPanel>
          </fieldset>
        </RoomEditorProvider>

        {/* Панель — только при изменениях: «Есть несохранённые изменения / Отменить / Сохранить» */}
        {showBar && (
          <div ref={saveBar} className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 rounded-2xl bg-card/95 p-3 shadow-md backdrop-blur md:p-4">
            {staleMedia && (
              <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
                <p>Фото этой категории изменили в другой вкладке. Ничего не сохранено; набранный текст и ваши правки остались в форме.</p>
                <button type="button" onClick={takeCurrentPhotos} disabled={locked} className={secondaryButton}>
                  Показать актуальные фото
                </button>
              </div>
            )}
            {confirm === "units" ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm font-medium">
                  Номеров станет {String(patch.unitsCount)} вместо {category.fields.unitsCount}. Сохранить?
                </p>
                <div className="flex gap-2">
                  <button type="button" ref={(el) => el?.focus()} onClick={() => setConfirm(null)} disabled={locked} className={secondaryButton}>
                    Нет
                  </button>
                  <button type="button" onClick={() => void save()} disabled={!canSave} className={primaryButton}>
                    Да, сохранить
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium">Есть несохранённые изменения</span>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button type="button" onClick={cancel} disabled={locked || uploadBusy} className={secondaryButton}>
                    Отменить
                  </button>
                  <button type="submit" disabled={!canAttempt} className={primaryButton}>
                    {pending === "save" ? "Сохраняем…" : uploadBusy ? "Идёт загрузка фото…" : "Сохранить"}
                  </button>
                </div>
              </div>
            )}
            <div aria-live="polite">{messageNode}</div>
          </div>
        )}
      </form>
    </div>
  );
}

function publishErrorText(data: Record<string, unknown>): string {
  if (data.error === "required_missing" && Array.isArray(data.fields)) {
    return `Чтобы опубликовать, заполните: ${(data.fields as RoomCategoryFieldKey[]).map((key) => `«${ROOM_FIELD_LABELS[key]}»`).join(", ")}.`;
  }
  return roomErrorText(data);
}
