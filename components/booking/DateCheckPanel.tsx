"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { useBooking, type DateFocusTarget } from "@/components/booking/BookingProvider";
import { DateRangePicker } from "@/components/booking/DateRangePicker";
import { StaySummary } from "@/components/booking/StaySummary";
import { BookingFormNote } from "@/components/booking/BookingFormNote";
import { Button } from "@/components/ui/Button";
import { ArrowRightIcon, CalendarInIcon, CalendarOutIcon } from "@/components/landing/HeroIcons";
import { formatDateShort } from "@/components/booking/formatting";
import { FieldProblem } from "@/components/ui/FieldProblem";
import {
  firstInvalidField,
  validateCompletedRange,
  validateSearch,
  type SearchErrors,
  type SearchField,
} from "@/components/booking/searchValidation";

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** Ошибка поля даты — без видимого текста (красная линия поля + пояснение для скринридера), высота панели не меняется */
function FieldError({ id, message }: { id: string; message?: string }) {
  return <FieldProblem id={id} text={message} />;
}

interface Props {
  /** card — самостоятельная светлая полоса (hero и свёрнутое состояние секции);
   *  bar — та же полоса как верхняя строка раскрытого контейнера. */
  variant: "card" | "bar";
  /**
   * Оформление карточки: "hero" — форма на нижней границе фото главной (тёплая белая поверхность,
   * значки у полей, стрелка в кнопке). Меняется только внешний вид, логика и разметка полей те же.
   * У остальных форм — прежний вид.
   */
  appearance?: "default" | "hero";
  /** Адресат запросов фокуса: полос на главной две. */
  target: DateFocusTarget;
  submitLabel?: string;
  /** Что делает кнопка после успешной проверки. Без неё полоса только редактирует даты. */
  onSubmitSuccess?: () => void;
  /** «Изменить даты ⌃» в варианте bar. Без него кнопка не рисуется (страница номера). */
  onCollapse?: () => void;
  /**
   * Полоса стоит в узком контейнере (выезжающая панель бронирования — 420px), где
   * брейкпоинты по ширине окна врут: экран широкий, а места нет. Держим поля в столбик
   * независимо от размера окна.
   */
  dense?: boolean;
  /**
   * Та же раскладка столбиком (даты в две колонки, гости под ними), но с обычными отступами —
   * узкая колонка на странице номера. На широком экране колонка около 550 px, и три поля в ряд
   * переносили «Выберите дату» на две строки.
   */
  narrow?: boolean;
  /**
   * Полоса умеет сворачиваться в компактную строку «даты · ночи · гости · Изменить», когда обе
   * даты уже выбраны и гость сейчас с ней не работает (задача 15): "phone" — только уже 768px
   * (главная, страница номера — там же полная полоса нужна на широком экране), "always" — на
   * любой ширине (узкая выдвижная панель, 420px, где полная полоса и на компьютере тесная).
   * Без пропа — прежнее поведение, полоса не сворачивается (карточка поиска, каталог).
   */
  collapse?: "phone" | "always";
  /**
   * Меняется на каждый шаг, после которого полосу нужно принудительно свернуть заново (переход
   * к контактам, возврат к номеру по своей воле) — даже если гость перед этим её раскрывал.
   * Автовозврат с контактов из-за отказа сервера или ставшего негодным номера ключ не меняет:
   * гость только что редактировал полосу, и она должна остаться раскрытой.
   */
  collapseKey?: number;
  /**
   * Пояснение под карточкой (`BookingFormNote`) — единственное место, где оно выводится, чтобы все публичные формы дат
   * показывали одно и то же. По умолчанию "page" (светлый фон страницы); "photo" — форма лежит на фотографии; false — без
   * подписи (форма внутри оформления бронирования). В варианте bar подписи нет в любом случае.
   */
  note?: "page" | "photo" | false;
}

/** Высота, занятая шапкой (--header-height — выражение calc(), в число его переводит браузер) */
function readHeaderHeight(): number {
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;height:var(--header-height)";
  document.body.appendChild(probe);
  const height = probe.offsetHeight;
  probe.remove();
  return height;
}

export function DateCheckPanel({
  variant,
  appearance = "default",
  target,
  submitLabel,
  onSubmitSuccess,
  onCollapse,
  dense = false,
  narrow = false,
  collapse,
  collapseKey,
  note = "page",
}: Props) {
  // Столбиком — везде, где форма узкая независимо от ширины окна: панель и колонка номера
  const stacked = dense || narrow;
  const {
    checkIn,
    checkOut,
    setDates,
    nights,
    party,
    selectedRoomId,
    availability,
    dateFocus,
    pickDates,
  } = useBooking();
  const [errors, setErrors] = useState<SearchErrors>({});
  const [datesOpen, setDatesOpen] = useState(false);
  const [pending, setPending] = useState(false);
  // Какой nonce запроса фокуса уже обработан — без него открытие календаря на внешний
  // dateFocus повторялось бы на каждом ре-рендере, а не один раз на сам запрос.
  const [handledFocusNonce, setHandledFocusNonce] = useState<number | null>(null);
  // Гость сам раскрыл свёрнутую строку («Изменить» или запрос фокуса извне) — полоса не должна
  // схлопнуться обратно, пока он с ней работает (см. `compact` ниже).
  const [manualExpand, setManualExpand] = useState(false);
  // Свой счётчик «уже обработанного» collapseKey — тем же приёмом, что handledFocusNonce:
  // без него смена пропа схлопывала бы полосу на каждом ре-рендере, а не один раз на переход.
  const [handledCollapseKey, setHandledCollapseKey] = useState(collapseKey);

  const datesRef = useRef<HTMLDivElement>(null);
  const datesPopupRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const fieldRefs = useRef<Record<SearchField, HTMLElement | null>>({
    checkIn: null,
    checkOut: null,
  });

  const errorIdPrefix = useId();
  const isBar = variant === "bar";
  const isHero = appearance === "hero" && !isBar;

  useEffect(() => {
    if (!datesOpen) return;
    function onClickOutside(e: MouseEvent) {
      if (datesRef.current && !datesRef.current.contains(e.target as Node)) {
        setDatesOpen(false);
      }
    }
    // Escape закрывает календарь; если фокус был внутри него, он возвращается в поле «Заезд»
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const insidePopup = datesPopupRef.current?.contains(document.activeElement) ?? false;
      setDatesOpen(false);
      if (insidePopup) fieldRefs.current.checkIn?.focus();
    }
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [datesOpen]);

  // Календарь привязан к левому краю поля «Заезд», а поле стоит в разных местах разных форм
  // (панель каталога, форма заявки, шапка). На узком окне он выходил за правый край и давал
  // прокрутку вбок — сдвигаем влево ровно настолько, чтобы остаться в окне. Ширину календаря
  // ограничивает размер клетки (globals.css), поэтому при любой ширине окна он помещается.
  useLayoutEffect(() => {
    const popup = datesPopupRef.current;
    if (!datesOpen || !popup) return;
    const margin = 8;
    // Над полем календарь открывается вверх, но с полосой состояния он высокий: если сверху
    // не хватает места до шапки (она закреплена) — открываем вниз.
    const anchor = datesRef.current;
    const fit = () => {
      popup.style.left = "0px";
      const overflow = popup.getBoundingClientRect().right - (document.documentElement.clientWidth - margin);
      if (overflow > 0) popup.style.left = `${-overflow}px`;
      if (isBar || !anchor) return;
      const field = anchor.getBoundingClientRect();
      const height = popup.offsetHeight + margin;
      const headerHeight = readHeaderHeight();
      const roomAbove = field.top - headerHeight;
      // Вниз страница прокручивается, а вверх за шапку — нет: поэтому «не помещается сверху» — повод перевернуть
      const down = roomAbove < height;
      popup.style.top = down ? "100%" : "auto";
      popup.style.bottom = down ? "auto" : "100%";
      popup.style.marginTop = down ? "0.5rem" : "0";
      popup.style.marginBottom = down ? "0" : "0.5rem";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(popup);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [datesOpen, isBar]);

  /* Кнопка держит состояние загрузки ровно столько, сколько реально идёт проверка
     занятости: искусственной задержки нет, и как только проверка завершилась,
     подпись возвращается сама — сбрасывать флаг отдельно не нужно. */
  const checking = pending && availability.status === "loading";

  // Запрос фокуса извне: переход по «Проверить даты» в шапке или из карточки номера. В короткой
  // форме есть только даты, поэтому фокус и раскрытие достаются календарю (даже если просили гостей).
  useEffect(() => {
    if (!dateFocus || dateFocus.target !== target) return;
    rootRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    fieldRefs.current.checkIn?.focus({ preventScroll: true });
  }, [dateFocus, target]);

  // Раскрытие на тот же запрос — состояние, подстроенное под изменение пропа, а не побочный
  // эффект: без этого паттерна setState в эффекте выше раскрывал бы панель заново на каждый
  // ре-рендер, а не один раз на конкретный запрос фокуса.
  if (dateFocus && dateFocus.target === target && dateFocus.nonce !== handledFocusNonce) {
    setHandledFocusNonce(dateFocus.nonce);
    // Запрос пришёл на свёрнутую строку — без этого дропдауны открывались бы у полей,
    // которых в компактной строке нет вовсе.
    setManualExpand(true);
    setDatesOpen(true);
  }

  // Смена collapseKey — принудительно свернуть заново (см. описание пропа в Props):
  // тот же паттерн «состояние, подстроенное под проп», что и выше.
  if (collapseKey !== undefined && collapseKey !== handledCollapseKey) {
    setHandledCollapseKey(collapseKey);
    setManualExpand(false);
  }

  // Компактная строка вместо полной полосы: обе даты выбраны, гость сейчас с полосой не
  // работает. Без checkIn/checkOut схлопывать нечего — показывать «Изменить» не над чем.
  // Только для variant="bar" — card это раскрытая карточка поиска, к моменту, когда обе даты
  // готовы, форма уже перешла на шаг с вариантом bar (см. описание пропа `collapse`).
  const compact = isBar && Boolean(collapse) && Boolean(checkIn && checkOut) && !manualExpand;
  // Видимость компактной строки: "always" — на любой ширине, "phone" — только уже 768px
  // (на md+ полная полоса показана всегда, независимо от compact — см. её className ниже).
  const collapseWidthClassName = collapse === "always" ? "" : "md:hidden";

  function expandBar() {
    setManualExpand(true);
    requestAnimationFrame(() => fieldRefs.current.checkIn?.focus());
  }

  function collapseBar() {
    setManualExpand(false);
    requestAnimationFrame(() => editButtonRef.current?.focus());
  }

  function focusField(field: SearchField) {
    fieldRefs.current[field]?.focus();
  }

  function handleSubmit() {
    const nextErrors = validateSearch({ checkIn, checkOut });
    setErrors(nextErrors);

    const invalid = firstInvalidField(nextErrors);
    if (invalid) {
      focusField(invalid);
      return;
    }

    setPending(true);
    onSubmitSuccess?.();
  }

  // Подпись и значение поля не переносятся: «Выберите дату» в две строки ломает ряд полей.
  // truncate — страховка для экранов уже 375 px, а не способ спрятать текст
  const labelClassName = `block mb-1 truncate ${isBar ? "text-xs" : "text-xs md:text-sm"} ${
    isHero ? "text-foreground/75" : "text-foreground/65"
  }`;
  const dateValueClassName = (hasValue: boolean) =>
    `block truncate font-medium ${isBar ? "text-base" : "text-base md:text-lg"} ${
      isHero && !hasValue ? "text-foreground/65" : ""
    }`;

  const errorId = (field: SearchField) => `${errorIdPrefix}-${field}`;

  /* Поле «Заезд» / «Выезд»: технически кнопка, раскрывающая общий календарь. В Hero слева от подчёркивания
     стоит значок (вход / выход), подчёркивание идёт только под подписью и значением. */
  function renderDateField(field: SearchField, label: string, value: string | null) {
    const Icon = field === "checkIn" ? CalendarInIcon : CalendarOutIcon;
    const invalid = Boolean(errors[field]);
    const text = (
      <>
        <span className={labelClassName}>{label}</span>
        <span className={dateValueClassName(Boolean(value))}>{value ? formatDateShort(value) : "Выберите дату"}</span>
      </>
    );
    return (
      <div className="min-w-0 lg:flex-1">
        <button
          ref={(node) => {
            fieldRefs.current[field] = node;
          }}
          type="button"
          onClick={() => setDatesOpen((v) => !v)}
          aria-expanded={datesOpen}
          aria-describedby={errorId(field)}
          className={
            isHero
              ? "group flex w-full items-end gap-3 text-left focus:outline-none"
              : `w-full text-left border-b pb-2 focus:outline-none focus:border-accent transition-colors ${
                  invalid ? "border-red-500" : "border-black/15"
                }`
          }
        >
          {isHero ? (
            <>
              <Icon className="mb-2 h-7 w-7 shrink-0 text-foreground/80 transition-colors group-focus-visible:text-accent md:h-8 md:w-8" />
              <span
                className={`block min-w-0 flex-1 border-b pb-2 transition-[border-color,box-shadow] group-focus-visible:border-accent group-focus-visible:shadow-[0_1px_0_0_var(--accent)] ${
                  invalid ? "border-red-500" : "border-black/20"
                }`}
              >
                {text}
              </span>
            </>
          ) : (
            text
          )}
        </button>
        <FieldError id={errorId(field)} message={errors[field]} />
      </div>
    );
  }

  return (
    <div ref={rootRef} aria-live="polite">
      {/* Компактная строка вместо полной полосы (задача 15): обе даты выбраны, гость сейчас
          не редактирует. Полная полоса ниже остаётся в DOM и переключается чисто CSS-классами
          (см. collapseWidthClassName и её обратную пару в className полосы) — без JS-медиазапроса,
          и работает уже при первой отрисовке, до гидрации. */}
      {compact && (
        <div
          className={`flex items-center justify-between gap-4 px-5 py-5 md:px-8 ${collapseWidthClassName}`}
        >
          <StaySummary
            checkIn={checkIn as string}
            checkOut={checkOut as string}
            nights={nights}
            party={party}
            className="min-w-0 truncate text-sm"
          />
          <button
            ref={editButtonRef}
            type="button"
            onClick={expandBar}
            aria-expanded={false}
            className="shrink-0 rounded-xl border border-accent/40 text-accent px-4 py-2 text-sm font-medium
              hover:bg-accent-soft/60 transition"
          >
            {siteConfig.booking.cta.editSearch}
          </button>
        </div>
      )}

      <div
        className={
          isBar
            ? `flex flex-col gap-4 px-5 pt-5 pb-5 md:px-8 md:pt-7 md:pb-6 ${
                dense ? "md:px-5 md:pt-5" : stacked ? "" : "lg:flex-row lg:items-end lg:gap-8"
              } ${compact ? (collapse === "always" ? "hidden" : "max-md:hidden") : ""}`
            : isHero
              ? `hero-booking-card rounded-[1.25rem] p-5 md:px-8 md:py-6 flex flex-col gap-5 ${
                  stacked ? "" : "lg:px-10 lg:py-7 lg:flex-row lg:items-end lg:gap-10"
                }`
              : `rounded-xl bg-card shadow-lg p-5 md:p-8 flex flex-col gap-5 ${
                  stacked ? "" : "lg:px-12 lg:py-8 lg:flex-row lg:items-end lg:gap-10"
                }`
        }
      >
      {/* Горизонтальная раскладка включается с lg, а не с md: на планшете
          (768–1023) три поля + кнопка в строку не помещаются.
          Заезд/Выезд визуально — два поля, технически — один диапазонный выбор:
          клик по любому открывает один и тот же календарь (см. datesOpen ниже). */}
      <div
        ref={datesRef}
        className={`relative grid ${isHero ? "grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-4" : "grid-cols-2 gap-4"} ${
          stacked ? "" : "lg:flex lg:gap-6 lg:flex-[2] lg:min-w-0"
        }`}
      >
        {renderDateField("checkIn", "Заезд", checkIn)}
        {renderDateField("checkOut", "Выезд", checkOut)}

        {datesOpen && (
          <div
            ref={datesPopupRef}
            // z-[35]: над закреплённой нижней панелью подборки каталога (z-30), под строкой поиска и шапкой
            className={`absolute z-[35] left-0 rounded-2xl bg-card shadow-xl border border-black/5 p-2
              ${isBar ? "top-full mt-2" : "bottom-full mb-2"}`}
          >
            <DateRangePicker
              roomId={selectedRoomId}
              checkIn={checkIn}
              checkOut={checkOut}
              onChange={(nextCheckIn, nextCheckOut) => {
                setDates(nextCheckIn, nextCheckOut);
                // Промежуточный выбор (одна дата) ошибки не даёт и снимает прежнюю; целиком выбранный диапазон проверяется сразу
                setErrors(validateCompletedRange({ checkIn: nextCheckIn, checkOut: nextCheckOut }));
                // Календарь не закрывается сам после выбора диапазона — гость закрывает его
                // кликом снаружи (см. click-outside эффект выше для datesRef).
              }}
              onSuggestedPick={(nextCheckIn, nextCheckOut) => {
                // Предложенные даты — выбор готового диапазона: календарь закрывается, фокус
                // возвращается в поле, откуда он открывался
                pickDates(nextCheckIn, nextCheckOut);
                setErrors(validateCompletedRange({ checkIn: nextCheckIn, checkOut: nextCheckOut }));
                setDatesOpen(false);
                fieldRefs.current.checkIn?.focus();
              }}
            />
          </div>
        )}
      </div>

      {onSubmitSuccess && !isBar && (
        <Button
          emphasis="strong"
          onClick={handleSubmit}
          disabled={checking}
          className="w-full lg:w-auto shrink-0 lg:px-11 tracking-wide disabled:cursor-wait"
        >
          {checking ? "Проверяем…" : submitLabel}
          {isHero && !checking && <ArrowRightIcon className="h-4 w-4 shrink-0" />}
        </Button>
      )}

      {/* На телефоне при collapse="phone" её заменяет «Готово» ниже — сворачивает полосу в
          компактную строку на месте, а не всю форму обратно к карточке поиска */}
      {isBar && onCollapse && (
        <button
          type="button"
          onClick={onCollapse}
          className="hidden md:inline-flex shrink-0 self-start lg:self-end items-center gap-1.5 pb-2 text-sm
            text-accent font-medium hover:brightness-110 transition"
        >
          Изменить даты
          <ChevronDownIcon className="w-4 h-4 rotate-180" />
        </button>
      )}

      {isBar && collapse && checkIn && checkOut && manualExpand && (
        <button
          type="button"
          onClick={collapseBar}
          className={`shrink-0 self-start lg:self-end inline-flex items-center gap-1.5 pb-2 text-sm
            text-accent font-medium hover:brightness-110 transition ${collapseWidthClassName}`}
        >
          {siteConfig.booking.cta.doneEditing}
        </button>
      )}
      </div>
      {!isBar && note && <BookingFormNote tone={note} />}
    </div>
  );
}
