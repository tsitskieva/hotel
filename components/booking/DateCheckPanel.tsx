"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking, type DateFocusTarget } from "@/components/booking/BookingProvider";
import { DateRangePicker } from "@/components/booking/DateRangePicker";
import { StaySummary } from "@/components/booking/StaySummary";
import { Button } from "@/components/ui/Button";
import { formatDateShort, guestsGenitiveLabel, guestsLabelFull } from "@/components/booking/formatting";
import { maxRoomCapacity, roomsOnSale } from "@/components/booking/roomReasons";
import {
  firstInvalidField,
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

function Stepper({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          className="w-8 h-8 rounded-full bg-accent-soft text-accent font-semibold hover:brightness-95
            disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label={`Уменьшить количество: ${label}`}
        >
          −
        </button>
        <span className="w-4 text-center">{value}</span>
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          className="w-8 h-8 rounded-full bg-accent-soft text-accent font-semibold hover:brightness-95"
          aria-label={`Увеличить количество: ${label}`}
        >
          +
        </button>
      </div>
    </div>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 text-sm text-red-600">
      {message}
    </p>
  );
}

interface Props {
  /** card — самостоятельная светлая полоса (hero и свёрнутое состояние секции);
   *  bar — та же полоса как верхняя строка раскрытого контейнера. */
  variant: "card" | "bar";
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
}

export function DateCheckPanel({
  variant,
  target,
  submitLabel,
  onSubmitSuccess,
  onCollapse,
  dense = false,
  narrow = false,
  collapse,
  collapseKey,
}: Props) {
  // Столбиком — везде, где форма узкая независимо от ширины окна: панель и колонка номера
  const stacked = dense || narrow;
  const {
    checkIn,
    checkOut,
    setDates,
    nights,
    adults,
    children,
    setAdults,
    setChildren,
    selectedRoomId,
    availability,
    dateFocus,
    pickDates,
  } = useBooking();
  const { rooms } = useCatalog();
  const onSaleCapacity = maxRoomCapacity(roomsOnSale(rooms, availability));
  // Не ошибка: поиск идёт, а о размещении группы говорит блок на месте результатов
  const guestsHint =
    onSaleCapacity > 0 && adults + children > onSaleCapacity
      ? siteConfig.booking.unavailable.group.guestsHint({ guestsLabel: guestsGenitiveLabel(onSaleCapacity) })
      : null;

  const [errors, setErrors] = useState<SearchErrors>({});
  const [guestsOpen, setGuestsOpen] = useState(false);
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

  const guestsRef = useRef<HTMLDivElement>(null);
  const datesRef = useRef<HTMLDivElement>(null);
  const datesPopupRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const fieldRefs = useRef<Record<SearchField, HTMLElement | null>>({
    checkIn: null,
    checkOut: null,
    guests: null,
  });

  const errorIdPrefix = useId();
  const isBar = variant === "bar";

  useEffect(() => {
    if (!guestsOpen) return;
    function onClickOutside(e: MouseEvent) {
      if (guestsRef.current && !guestsRef.current.contains(e.target as Node)) {
        setGuestsOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [guestsOpen]);

  useEffect(() => {
    if (!datesOpen) return;
    function onClickOutside(e: MouseEvent) {
      if (datesRef.current && !datesRef.current.contains(e.target as Node)) {
        setDatesOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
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
      const headerHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")) || 0;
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

  // Запрос фокуса извне: переход по «Проверить даты» в шапке, из карточки номера или
  // «Изменить гостей» — тогда фокус и раскрытие достаются выбору гостей, а не календарю.
  useEffect(() => {
    if (!dateFocus || dateFocus.target !== target) return;
    rootRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    const field = dateFocus.field === "guests" ? fieldRefs.current.guests : fieldRefs.current.checkIn;
    field?.focus({ preventScroll: true });
  }, [dateFocus, target]);

  // Раскрытие на тот же запрос — состояние, подстроенное под изменение пропа, а не побочный
  // эффект: без этого паттерна setState в эффекте выше раскрывал бы панель заново на каждый
  // ре-рендер, а не один раз на конкретный запрос фокуса.
  if (dateFocus && dateFocus.target === target && dateFocus.nonce !== handledFocusNonce) {
    setHandledFocusNonce(dateFocus.nonce);
    // Запрос пришёл на свёрнутую строку — без этого дропдауны открывались бы у полей,
    // которых в компактной строке нет вовсе.
    setManualExpand(true);
    if (dateFocus.field === "guests") {
      setGuestsOpen(true);
      setDatesOpen(false);
    } else {
      setDatesOpen(true);
      setGuestsOpen(false);
    }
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
    if (field === "guests") setGuestsOpen(true);
    fieldRefs.current[field]?.focus();
  }

  function handleSubmit() {
    const nextErrors = validateSearch({ checkIn, checkOut, adults, children });
    setErrors(nextErrors);

    const invalid = firstInvalidField(nextErrors);
    if (invalid) {
      focusField(invalid);
      return;
    }

    setPending(true);
    onSubmitSuccess?.();
  }

  function clearError(field: SearchField) {
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  }

  // Подпись и значение поля не переносятся: «Выберите дату» в две строки ломает ряд полей.
  // truncate — страховка для экранов уже 375 px, а не способ спрятать текст
  const labelClassName = `block mb-1 truncate ${isBar ? "text-xs" : "text-xs md:text-sm"} text-foreground/65`;
  const dateValueClassName = `block truncate font-medium ${isBar ? "text-base" : "text-base md:text-lg"}`;

  const errorId = (field: SearchField) => `${errorIdPrefix}-${field}`;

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
            adults={adults}
            childrenCount={children}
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
            : "rounded-xl bg-card shadow-lg p-5 md:p-8 lg:px-12 lg:py-8 flex flex-col gap-5 lg:flex-row lg:items-end lg:gap-10"
        }
      >
      {/* Горизонтальная раскладка включается с lg, а не с md: на планшете
          (768–1023) три поля + кнопка в строку не помещаются.
          Заезд/Выезд визуально — два поля, технически — один диапазонный выбор:
          клик по любому открывает один и тот же календарь (см. datesOpen ниже). */}
      <div
        ref={datesRef}
        className={`relative grid grid-cols-2 gap-4 ${
          stacked ? "" : "lg:flex lg:gap-6 lg:flex-[2] lg:min-w-0"
        }`}
      >
        <div className="min-w-0 lg:flex-1">
          <button
            ref={(node) => {
              fieldRefs.current.checkIn = node;
            }}
            type="button"
            onClick={() => setDatesOpen((v) => !v)}
            aria-expanded={datesOpen}
            aria-describedby={errors.checkIn ? errorId("checkIn") : undefined}
            className={`w-full text-left border-b pb-2 focus:outline-none focus:border-accent transition-colors
              ${errors.checkIn ? "border-red-500" : "border-black/15"}`}
          >
            <span className={labelClassName}>Заезд</span>
            <span className={dateValueClassName}>
              {checkIn ? formatDateShort(checkIn) : "Выберите дату"}
            </span>
          </button>
          <FieldError id={errorId("checkIn")} message={errors.checkIn} />
        </div>

        <div className="min-w-0 lg:flex-1">
          <button
            ref={(node) => {
              fieldRefs.current.checkOut = node;
            }}
            type="button"
            onClick={() => setDatesOpen((v) => !v)}
            aria-expanded={datesOpen}
            aria-describedby={errors.checkOut ? errorId("checkOut") : undefined}
            className={`w-full text-left border-b pb-2 focus:outline-none focus:border-accent transition-colors
              ${errors.checkOut ? "border-red-500" : "border-black/15"}`}
          >
            <span className={labelClassName}>Выезд</span>
            <span className={dateValueClassName}>
              {checkOut ? formatDateShort(checkOut) : "Выберите дату"}
            </span>
          </button>
          <FieldError id={errorId("checkOut")} message={errors.checkOut} />
        </div>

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
                clearError("checkIn");
                clearError("checkOut");
                // Календарь не закрывается сам после выбора диапазона — гость закрывает его
                // кликом снаружи (см. click-outside эффект выше для datesRef).
              }}
              onSuggestedPick={(nextCheckIn, nextCheckOut) => {
                // Предложенные даты — выбор готового диапазона: календарь закрывается, фокус
                // возвращается в поле, откуда он открывался
                pickDates(nextCheckIn, nextCheckOut);
                clearError("checkIn");
                clearError("checkOut");
                setDatesOpen(false);
                fieldRefs.current.checkIn?.focus();
              }}
            />
          </div>
        )}
      </div>

      {/* 230 px — чтобы «2 взрослых, 1 ребёнок» в ряду на 1024 px помещалось целиком */}
      <div ref={guestsRef} className={`relative ${stacked ? "" : "lg:flex-1 lg:min-w-[230px]"}`}>
        <button
          ref={(node) => {
            fieldRefs.current.guests = node;
          }}
          type="button"
          onClick={() => setGuestsOpen((v) => !v)}
          aria-expanded={guestsOpen}
          /* aria-invalid роль button не поддерживает — об ошибке сообщает
             aria-live на контейнере полосы плюс связанное описание. */
          aria-describedby={errors.guests ? errorId("guests") : undefined}
          className={`w-full text-left border-b pb-2 flex items-end justify-between gap-2
            focus:outline-none focus:border-accent transition-colors
            ${errors.guests ? "border-red-500" : "border-black/15"}`}
        >
          <span className="block min-w-0">
            <span className={labelClassName}>Гости</span>
            <span
              className={`block truncate font-medium ${isBar ? "text-base" : "text-base md:text-lg"}`}
            >
              {guestsLabelFull(adults, children)}
            </span>
          </span>
          <ChevronDownIcon
            className={`w-4 h-4 shrink-0 mb-1.5 text-foreground/40 transition-transform ${
              guestsOpen ? "rotate-180" : ""
            }`}
          />
        </button>
        <FieldError id={errorId("guests")} message={errors.guests} />

        {guestsOpen && (
          <div
            className={`absolute z-[35] left-0 w-64 rounded-2xl bg-card shadow-xl border border-black/5 p-4 space-y-4
              ${isBar ? "top-full mt-2" : "bottom-full mb-2"}`}
          >
            <Stepper
              label="Взрослые"
              value={adults}
              min={1}
              onChange={(value) => {
                setAdults(value);
                clearError("guests");
              }}
            />
            <Stepper
              label="Дети"
              value={children}
              min={0}
              onChange={(value) => {
                setChildren(value);
                clearError("guests");
              }}
            />
            {guestsHint && <p className="text-sm leading-snug text-foreground/75">{guestsHint}</p>}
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
    </div>
  );
}
