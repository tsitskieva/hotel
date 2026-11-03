import { CopyButton } from "@/components/contacts/CopyButton";
import { BrandMark } from "@/components/layout/BrandMark";
import { CONTACT_LABELS, COPY_MESSAGES, copiedValueMessage, copyValueLabel } from "@/lib/contactsLabels";
import type { RequisiteValue, RequisitesColumn, RequisitesView } from "@/lib/requisitesView";

/**
 * «Реквизиты»: один блок на /contacts и /guests (содержание — `buildRequisitesView`, lib/requisitesView.ts). Заголовок над карточкой,
 * справа в его строке компактная кнопка «Скопировать реквизиты» (на узком экране переносится ниже). В карточке три колонки по верхнему
 * краю: слева логотип отеля (BrandMark) и юридический адрес с подписью; в центре название юридического лица — заголовок, ниже полное
 * наименование, ИНН, ОГРН/ОГРНИП, КПП; справа название банка — заголовок, ниже расчётный и корреспондентский счета, БИК. Под колонками —
 * строка «Категория: … · Запись в реестре № …», номер — ссылка, если адрес записи заполнен. Раскладка зависит от места в самой
 * карточке (container query), а не от окна: три колонки, когда они не тесны; иначе логотип с адресом сверху, а центр и банк рядом под ним;
 * на узкой — одна колонка по порядку. Только реально заполненные поля общего источника (lib/legal.ts): нет названия — колонка начинается
 * со строк, нет колонки — её места нет; ничего не придумывается. Числа — табличными цифрами, длинные значения переносятся, всё остаётся
 * обычным выделяемым текстом. Значок копирования — только у номеров (ИНН, КПП, ОГРН/ОГРНИП, счета, БИК). Логотип без реквизитов блока не создаёт. Текст общей кнопки —
 * «Название: значение» по заполненным полям.
 *
 * Положение и размер заголовка задаёт страница: `className` — внешний отступ и якорный запас секции, `headingClassName` — шрифт
 * заголовка (на каждой странице он совпадает с остальными заголовками секций). `sectionId` — якорь секции, если на неё ссылаются.
 */
const COLUMNS: Record<number, string> = {
  1: "",
  2: "@[32rem]:grid-cols-2",
  3: "@[32rem]:grid-cols-2 @[48rem]:grid-cols-3",
};

function CopyValue({ label, value }: RequisiteValue) {
  return <CopyButton kind="value" text={value} label={copyValueLabel(label)} successMessage={copiedValueMessage(label)} />;
}

/** Подпись и значение. Значок копирования — только у номеров (строки колонок); адрес копирует общая кнопка */
function Row({ row, copy = false }: { row: RequisiteValue; copy?: boolean }) {
  return (
    <div className={copy ? "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3" : undefined}>
      <dt className="col-start-1 text-sm text-foreground/60">{row.label}</dt>
      <dd className="col-start-1 mt-0.5 text-[0.95rem] font-medium leading-snug tabular-nums [overflow-wrap:anywhere] md:text-base">{row.value}</dd>
      {copy && (
        <dd className="col-start-2 row-span-2 row-start-1">
          <CopyValue {...row} />
        </dd>
      )}
    </div>
  );
}

function Column({ column }: { column: RequisitesColumn | null }) {
  if (!column) return null;
  return (
    <div className="min-w-0">
      {column.title && <p className="text-lg font-semibold leading-snug [overflow-wrap:anywhere] md:text-xl">{column.title.value}</p>}
      {column.subtitle && (
        <p className={`text-sm leading-snug text-foreground/70 [overflow-wrap:anywhere] ${column.title ? "mt-2" : ""}`}>{column.subtitle.value}</p>
      )}
      {column.rows.length > 0 && (
        <dl className={`space-y-3 ${column.title || column.subtitle ? "mt-3" : ""}`}>
          {column.rows.map((row) => (
            <Row key={row.label} row={row} copy />
          ))}
        </dl>
      )}
    </div>
  );
}

/** «Категория: Три звезды · Запись в реестре № 123». Без значков копирования (их копирует общая кнопка); на узкой карточке — две строки без точки */
function Accommodation({ accommodation }: { accommodation: NonNullable<RequisitesView["accommodation"]> }) {
  const { category, registry } = accommodation;
  return (
    <div className="mt-6 flex flex-col items-start gap-x-3 gap-y-2 text-[0.95rem] leading-snug @[32rem]:flex-row @[32rem]:flex-wrap @[32rem]:items-center md:text-base">
      {category && (
        <p className="min-w-0 max-w-full [overflow-wrap:anywhere]">
          <span className="text-foreground/70">Категория: </span>
          <span className="font-medium">{category}</span>
        </p>
      )}
      {category && registry && (
        <span aria-hidden className="hidden text-foreground/40 @[32rem]:inline">
          ·
        </span>
      )}
      {registry && (
        <p className="min-w-0 max-w-full [overflow-wrap:anywhere]">
          <span className="text-foreground/70">Запись в реестре № </span>
          {registry.href ? (
            <a
              href={registry.href}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-sm font-medium tabular-nums underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-deep"
            >
              {registry.number}
              <span className="sr-only"> (откроется в новой вкладке)</span>
            </a>
          ) : (
            <span className="font-medium tabular-nums">{registry.number}</span>
          )}
        </p>
      )}
    </div>
  );
}

export function RequisitesBlock({
  view,
  headingId,
  sectionId,
  className,
  headingClassName,
}: {
  view: RequisitesView;
  headingId: string;
  sectionId?: string;
  className: string;
  headingClassName: string;
}) {
  const { address, entity, bank, accommodation } = view;
  const columns = 1 + (entity ? 1 : 0) + (bank ? 1 : 0);
  return (
    <section id={sectionId} aria-labelledby={headingId} className={className}>
      <div className="mb-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between md:mb-5">
        <h2 id={headingId} className={headingClassName}>
          {CONTACT_LABELS.requisitesHeading}
        </h2>
        <CopyButton kind="text" text={view.copyText} successMessage={COPY_MESSAGES.requisites} label={CONTACT_LABELS.copyRequisites} />
      </div>
      <div className="@container rounded-2xl border border-foreground/10 bg-card p-5 shadow-sm md:p-6">
        <div className={`grid grid-cols-1 items-start gap-x-8 gap-y-6 ${COLUMNS[columns]}`}>
          <div className={`min-w-0 ${columns === 3 ? "@[32rem]:col-span-2 @[48rem]:col-span-1" : ""}`}>
            <BrandMark />
            {address && (
              <dl className="mt-4">
                <Row row={address} />
              </dl>
            )}
          </div>
          <Column column={entity} />
          <Column column={bank} />
        </div>
        {accommodation && <Accommodation accommodation={accommodation} />}
      </div>
    </section>
  );
}
