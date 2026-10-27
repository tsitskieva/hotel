import { CopyButton } from "@/components/contacts/CopyButton";
import { BrandMark } from "@/components/layout/BrandMark";
import { CONTACT_LABELS, COPY_MESSAGES } from "@/lib/contactsLabels";
import type { RequisitesColumn, RequisitesView } from "@/lib/requisitesView";

/**
 * «Реквизиты»: один блок на /contacts и /guests (содержание — `buildRequisitesView`, lib/requisitesView.ts). Заголовок над карточкой,
 * справа в его строке компактная кнопка «Скопировать реквизиты» (на узком экране переносится ниже). В карточке три колонки по верхнему
 * краю: слева логотип отеля (BrandMark) и юридический адрес с подписью; в центре название юридического лица — заголовок, ниже ИНН,
 * ОГРН/ОГРНИП, КПП; справа название банка — заголовок, ниже расчётный и корреспондентский счета, БИК. Раскладка зависит от места в самой
 * карточке (container query), а не от окна: три колонки, когда они не тесны; иначе логотип с адресом сверху, а центр и банк рядом под ним;
 * на узкой — одна колонка по порядку. Только реально заполненные поля общего источника (lib/legal.ts): нет названия — колонка начинается
 * со строк, нет колонки — её места нет; ничего не придумывается. Числа — табличными цифрами, длинные значения переносятся, всё остаётся
 * обычным выделяемым текстом. Логотип без реквизитов блока не создаёт. Текст копирования — «Название: значение» по заполненным полям.
 *
 * Положение и размер заголовка задаёт страница: `className` — внешний отступ и якорный запас секции, `headingClassName` — шрифт
 * заголовка (на каждой странице он совпадает с остальными заголовками секций). `sectionId` — якорь секции, если на неё ссылаются.
 */
const COLUMNS: Record<number, string> = {
  1: "",
  2: "@[32rem]:grid-cols-2",
  3: "@[32rem]:grid-cols-2 @[48rem]:grid-cols-3",
};

function Column({ column }: { column: RequisitesColumn | null }) {
  if (!column) return null;
  return (
    <div className="min-w-0">
      {column.title && <p className="text-lg font-semibold leading-snug [overflow-wrap:anywhere] md:text-xl">{column.title}</p>}
      {column.rows.length > 0 && (
        <dl className={`space-y-3 ${column.title ? "mt-3" : ""}`}>
          {column.rows.map((row) => (
            <div key={row.label}>
              <dt className="text-sm text-foreground/60">{row.label}</dt>
              <dd className="mt-0.5 text-[0.95rem] font-medium leading-snug tabular-nums [overflow-wrap:anywhere] md:text-base">{row.value}</dd>
            </div>
          ))}
        </dl>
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
  const { address, entity, bank } = view;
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
                <dt className="text-sm text-foreground/60">{address.label}</dt>
                <dd className="mt-0.5 text-[0.95rem] font-medium leading-snug tabular-nums [overflow-wrap:anywhere] md:text-base">{address.value}</dd>
              </dl>
            )}
          </div>
          <Column column={entity} />
          <Column column={bank} />
        </div>
      </div>
    </section>
  );
}
