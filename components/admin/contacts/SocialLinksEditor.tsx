"use client";

import { useEffect, useId, useRef, useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { CounterChip, EmptyNote, MoveButtons, NETWORK_ERROR, SectionHeader, smallButton, useUnsavedGuard } from "@/components/admin/services/ui";
import { socialPlatformIcons } from "@/components/landing/SocialIcons";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { PrefixedLinkInput } from "@/components/ui/PrefixedLinkInput";
import { LINK_PREFIXES } from "@/lib/linkPrefix";
import { moveBy } from "@/lib/reorderList";
import { parseSocialUrl } from "@/lib/socialUrlRules";
import { useFieldValidation } from "@/lib/useFieldValidation";
import {
  SOCIAL_LINKS_MAX,
  SOCIAL_PLATFORMS,
  SOCIAL_URL_MAX,
  isSocialPlatform,
  socialPlatformLabel,
  type SocialLinkItem,
  type SocialPlatform,
} from "@/lib/socialPlatforms";

interface Snapshot {
  items: SocialLinkItem[];
  version: string;
}

type Notice = { kind: "ok" | "error"; text: string };

const normalize = (items: readonly SocialLinkItem[]) => JSON.stringify(items.map((item) => [item.platform, item.url.trim()]));

/**
 * Социальные сети отеля — общий упорядоченный список (hotel_social_links), а не настройка одной страницы. Платформу выбирают
 * из системных (название и значок задаёт система, произвольных названий и загрузки значков нет), одна запись на платформу;
 * повторно выбрать уже добавленную нельзя. Владелец вводит или меняет ссылку, удаляет запись, меняет порядок ручкой и ↑/↓.
 *
 * ОБЩИЙ ЧЕРНОВИК и явное сохранение: добавление, правка ссылок, удаление и перестановка меняют только черновик в браузере,
 * на сервер ничего не уходит, пока владелец не нажмёт «Сохранить соцсети»: сохраняется весь список одной записью (POST
 * /api/admin/hotel-social-links) с версией, с которой открыт экран. Отказ — ошибки по строкам или «устарело» — введённого не
 * стирает. При «устарело» владелец сам выбирает: показать сохранённый список (черновик заменится) или сохранить свой поверх
 * — конфликт не скрывается. Список сохраняется отдельно от формы контактов и её несохранённых полей не затрагивает.
 */
export function SocialLinksEditor({ initial }: { initial: Snapshot }) {
  const headingId = useId();
  const [saved, setSaved] = useState<Snapshot>(initial);
  const [draft, setDraft] = useState<SocialLinkItem[]>(initial.items);
  // Ответ сервера по строкам: показывается сразу и снимается правкой ссылки
  const [errors, setErrors] = useState<Partial<Record<SocialPlatform, string>>>({});
  const validation = useFieldValidation();
  const [listError, setListError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Актуальный список другой вкладки, когда наш экран устарел
  const [stale, setStale] = useState<Snapshot | null>(null);
  const [adding, setAdding] = useState<SocialPlatform | "">("");
  // Куда перевести фокус после появления строки: ссылка новой сети
  const pendingFocus = useRef<SocialPlatform | null>(null);
  const inputs = useRef(new Map<SocialPlatform, HTMLInputElement>());

  const dirty = normalize(draft) !== normalize(saved.items);
  useUnsavedGuard(dirty && !busy);

  // Правило ссылки — то же, что на сервере (lib/socialUrlRules.ts); пустая ссылка у добавленной сети — тоже ошибка.
  // Строка красная после ухода из поля или попытки сохранить; исправил — рамка снимается
  const ownProblems: Partial<Record<SocialPlatform, string>> = {};
  for (const item of draft) {
    const url = item.url.trim();
    if (!url) ownProblems[item.platform] = `Укажите ссылку на страницу в ${socialPlatformLabel(item.platform)} или удалите эту сеть`;
    else {
      const parsed = parseSocialUrl(item.platform, url);
      if (!parsed.ok) ownProblems[item.platform] = parsed.error;
    }
  }
  const problemOf = (platform: SocialPlatform) => errors[platform] ?? ownProblems[platform];

  const used = new Set(draft.map((item) => item.platform));
  const available = SOCIAL_PLATFORMS.filter((platform) => !used.has(platform.id));
  const ids = draft.map((item) => item.platform);
  // Выбранная в списке сеть; уже добавленная выбранной остаться не может — берётся первая из свободных
  const chosen: SocialPlatform | undefined = adding && !used.has(adding) ? adding : available[0]?.id;

  useEffect(() => {
    const platform = pendingFocus.current;
    if (!platform) return;
    pendingFocus.current = null;
    inputs.current.get(platform)?.focus();
  }, [draft]);

  function change(next: SocialLinkItem[]) {
    setDraft(next);
    setNotice(null);
  }

  function clearError(platform: SocialPlatform) {
    setErrors((current) => {
      if (!(platform in current)) return current;
      const next = { ...current };
      delete next[platform];
      return next;
    });
    setListError(null);
  }

  function addPlatform() {
    const platform = chosen;
    if (!platform) return;
    change([...draft, { platform, url: "" }]);
    setAdding("");
    pendingFocus.current = platform;
  }

  function setUrl(platform: SocialPlatform, url: string) {
    change(draft.map((item) => (item.platform === platform ? { ...item, url } : item)));
    clearError(platform);
  }

  function remove(platform: SocialPlatform) {
    change(draft.filter((item) => item.platform !== platform));
    clearError(platform);
  }

  function reorder(next: string[]) {
    const byPlatform = new Map(draft.map((item) => [item.platform, item]));
    change(next.flatMap((id) => (isSocialPlatform(id) && byPlatform.has(id) ? [byPlatform.get(id)!] : [])));
  }

  const drag = useDragReorder({ listId: "social-links", ids, disabled: busy, onReorder: reorder });

  async function save(version = saved.version) {
    // Замена списка другой вкладки: версия — та, что экран получил вместе с актуальным списком. Запись всё равно сверяет её
    // с базой, и если список изменили ещё раз, снова будет `stale` — без записи
    const replacing = version !== saved.version;
    // Своя проверка: красные строки и фокус на первой из них, запроса нет
    if (!validation.submit(ownProblems, ids, (platform) => `social-${platform}`)) return;
    setBusy(true);
    setNotice(null);
    setErrors({});
    setListError(null);
    try {
      const res = await sendJson("/api/admin/hotel-social-links", "POST", {
        version,
        items: draft.map((item) => ({ platform: item.platform, url: item.url.trim() })),
      });
      // null — сессия кончилась, браузер уходит на вход
      if (!res) return;
      const data = res.data as { items?: SocialLinkItem[]; version?: string; error?: string; fields?: Partial<Record<SocialPlatform, string>>; list?: string };
      if (res.status === 200 && data.items && data.version) {
        const next = { items: data.items, version: data.version };
        setSaved(next);
        setDraft(next.items);
        setStale(null);
        setNotice({ kind: "ok", text: "Социальные сети сохранены — они уже на сайте." });
        return;
      }
      if (res.status === 409 && data.error === "stale" && data.items && data.version) {
        // Черновик не трогается ни здесь, ни при повторном отказе: владелец ничего не теряет. Версия в ответе — актуальная
        // на этот момент; замена, запрошенная по прежней версии, не выполнена (`replacing`)
        setStale({ items: data.items, version: data.version });
        setNotice({
          kind: "error",
          text: replacing
            ? "Список соцсетей изменили ещё раз, пока вы выбирали, — замена не выполнена, сохранённый список не тронут. Ниже — его новое состояние; ваш черновик остался в окне."
            : "Список соцсетей уже изменили — в другой вкладке или другой администратор. Ваш список не сохранён и остался в окне. Выберите, что делать ниже.",
        });
        return;
      }
      if (res.status === 400 && data.error === "invalid_fields") {
        setErrors(data.fields ?? {});
        validation.reveal(...Object.keys(data.fields ?? {}));
        if (data.list) setListError(data.list);
        setNotice({ kind: "error", text: "Проверьте отмеченные строки. Ничего не сохранено." });
        return;
      }
      setNotice({
        kind: "error",
        text: res.data.error === "bad_origin" ? "Запрос отклонён: откройте админку по обычному адресу сайта и повторите. Ничего не сохранено." : "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.",
      });
    } catch {
      setNotice({ kind: "error", text: `${NETWORK_ERROR} Ничего не сохранено.` });
    } finally {
      setBusy(false);
    }
  }

  function showSaved() {
    if (!stale) return;
    setSaved(stale);
    setDraft(stale.items);
    setStale(null);
    setErrors({});
    validation.reset();
    setNotice({ kind: "ok", text: "Показан актуальный сохранённый список. Ваш прежний черновик заменён." });
  }

  return (
    <section aria-labelledby={headingId} className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
      <SectionHeader id={headingId} title="Социальные сети" counter={<CounterChip>{`${draft.length} из ${SOCIAL_LINKS_MAX}`}</CounterChip>}>
        Страницы отеля в соцсетях: показываются в подвале и в блоке «Мы в соцсетях» на странице «Контакты». Название и значок задаёт
        система — вы выбираете сеть и вставляете ссылку; у каждой сети одна запись. Изменения — в черновике, пока вы не нажмёте
        «Сохранить соцсети»; это отдельно от формы контактов выше, и её несохранённые правки не затрагивает.
      </SectionHeader>

      {draft.length === 0 ? (
        <EmptyNote>Социальных сетей нет — раздел «Мы в соцсетях» на странице «Контакты» не показывается.</EmptyNote>
      ) : (
        <ol className="flex flex-col gap-2">
          {draft.map((item, index) => {
            const Icon = socialPlatformIcons[item.platform];
            const label = socialPlatformLabel(item.platform);
            const meta = SOCIAL_PLATFORMS.find((platform) => platform.id === item.platform)!;
            return (
              <li
                key={item.platform}
                {...drag.rowProps(item.platform)}
                className={`flex flex-wrap items-start gap-x-2 gap-y-2 rounded-xl border border-black/10 bg-background px-2 py-2 text-sm sm:flex-nowrap ${drag.rowClass(item.platform)}`}
              >
                <DragHandle label={label} props={drag.handleProps(item.platform)} />
                <span className="w-5 shrink-0 pt-2.5 text-xs tabular-nums opacity-50">{index + 1}</span>
                <span className="flex w-36 shrink-0 items-center gap-2 pt-2 font-medium">
                  <Icon className="h-5 w-5 shrink-0 text-accent-deep" aria-hidden />
                  {label}
                </span>
                <span className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                  <label htmlFor={`social-${item.platform}`} className="sr-only">
                    Ссылка: {label}
                  </label>
                  <PrefixedLinkInput
                    id={`social-${item.platform}`}
                    ref={(node) => {
                      if (node) inputs.current.set(item.platform, node);
                      else inputs.current.delete(item.platform);
                    }}
                    service={LINK_PREFIXES[item.platform]}
                    value={item.url}
                    maxLength={SOCIAL_URL_MAX}
                    autoComplete="off"
                    placeholder={`https://${meta.example}`}
                    readOnly={busy}
                    onValueChange={(url) => setUrl(item.platform, url)}
                    onBlur={() => validation.touch(item.platform)}
                    aria-invalid={validation.invalid(item.platform, problemOf(item.platform))}
                    aria-describedby={`social-${item.platform}-error`}
                    className={fieldClass}
                  />
                  <FieldProblem id={`social-${item.platform}-error`} text={validation.checked(item.platform) ? problemOf(item.platform) : undefined} />
                </span>
                <span className="flex shrink-0 flex-wrap items-center gap-2 pt-0.5">
                  <MoveButtons
                    title={label}
                    index={index}
                    count={draft.length}
                    busy={busy}
                    onMove={(delta) => {
                      const next = moveBy(ids, index, delta);
                      if (next) reorder(next);
                    }}
                  />
                  <button type="button" disabled={busy} onClick={() => remove(item.platform)} className={smallButton}>
                    Удалить<span className="sr-only"> «{label}»</span>
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {listError && <p className="text-sm text-red-600">{listError}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {available.length > 0 ? (
          <>
            <label htmlFor="social-add" className="text-sm font-medium">
              Добавить сеть
            </label>
            <select
              id="social-add"
              value={chosen}
              disabled={busy}
              onChange={(event) => setAdding(event.target.value as SocialPlatform)}
              className={`${fieldClass} admin-select w-full sm:w-64`}
            >
              {available.map((platform) => (
                <option key={platform.id} value={platform.id}>
                  {platform.label}
                </option>
              ))}
            </select>
            <button type="button" disabled={busy} onClick={addPlatform} className={secondaryButton}>
              Добавить
            </button>
          </>
        ) : (
          <span className="text-sm opacity-70">Добавлены все доступные сети.</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-black/5 pt-3">
        <button type="button" disabled={busy || !dirty} onClick={() => void save()} className={primaryButton}>
          {busy ? "Сохраняем…" : "Сохранить соцсети"}
        </button>
        {dirty && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(saved.items);
              setErrors({});
              setListError(null);
              setNotice(null);
              validation.reset();
            }}
            className={secondaryButton}
          >
            Отменить изменения
          </button>
        )}
        {dirty && !busy && <span className="text-sm opacity-70">Есть несохранённые изменения списка.</span>}
      </div>

      {stale && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>
            Другая вкладка сохранила список:{" "}
            <strong>{stale.items.length > 0 ? stale.items.map((item) => socialPlatformLabel(item.platform)).join(", ") : "соцсетей нет"}</strong>.
          </p>
          <p>
            «Заменить сохранённый список моим» заменит его вашим черновиком:{" "}
            <strong>{draft.length > 0 ? draft.map((item) => socialPlatformLabel(item.platform)).join(", ") : "соцсетей не будет"}</strong>. Запись проверит, что
            с этого момента список никто не менял; если изменили — замены не будет, а черновик останется у вас.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={showSaved} className={secondaryButton}>
              Показать сохранённый список
            </button>
            <button type="button" disabled={busy} onClick={() => void save(stale.version)} className={secondaryButton}>
              Заменить сохранённый список моим
            </button>
          </div>
        </div>
      )}

      <div aria-live="polite">
        {notice && <p className={notice.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{notice.text}</p>}
      </div>
    </section>
  );
}
