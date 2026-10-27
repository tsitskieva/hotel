import { GuestIcon } from "@/components/guests/GuestIcons";
import { CopyButton } from "@/components/contacts/CopyButton";
import { BrandMark } from "@/components/layout/BrandMark";
import { MailIcon, PhoneIcon } from "@/components/layout/ContactIcons";
import { CONTACT_LABELS, COPY_MESSAGES } from "@/lib/contactsLabels";
import type { ContactsView } from "@/lib/contactsPage";

const wrap = "mt-10 scroll-mt-4 md:mt-14";
const sectionHeading = "text-2xl font-semibold leading-tight lg:text-4xl";

/**
 * «Связаться с отделом»: одна общая светлая карточка со строками и тонкими разделителями. Название отдела слева, часы работы
 * вторичным текстом в середине, телефон справа заметной ссылкой `tel:` с большой областью нажатия; на телефоне каждая запись —
 * название, часы, телефон друг под другом. Все капсулы телефона одинаковы (высота, отступы, шрифт и его насыщенность, значок,
 * табличные цифры — номера с единицами и нулями занимают одну ширину), на desktop стоят в колонке одной ширины. Часов нет —
 * середины нет (расписания не придумываем); почта, если есть, — компактная ссылка внутри той же записи. Без QR, копирования
 * и стрелок. Подзаголовка нет. Нет подходящих контактов — секции нет.
 */
export function ContactsDepartments({ view }: { view: NonNullable<ContactsView["departments"]> }) {
  return (
    <section aria-labelledby="contacts-departments-heading" className={wrap}>
      <h2 id="contacts-departments-heading" className={`mb-4 md:mb-5 ${sectionHeading}`}>
        {view.heading}
      </h2>
      <ul className="divide-y divide-foreground/10 rounded-2xl border border-foreground/10 bg-card px-5 shadow-sm md:px-6">
        {view.items.map((item) => (
          <li key={item.id} className="grid min-w-0 gap-2 py-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_13.5rem] md:items-center md:gap-6 md:py-4">
            <h3 className="text-lg font-semibold leading-snug [overflow-wrap:anywhere] md:text-xl">{item.name}</h3>
            {item.hours ? (
              <p className="flex items-center gap-2 text-sm text-foreground/70 md:text-base">
                <GuestIcon name="clock" className="h-5 w-5 shrink-0 text-accent-deep" />
                <span className="[overflow-wrap:anywhere]">{item.hours}</span>
              </p>
            ) : (
              <span aria-hidden className="hidden md:block" />
            )}
            <div className="flex min-w-0 flex-col items-stretch gap-0.5">
              {item.phone && (
                <a
                  href={item.phone.href}
                  data-department-phone
                  className="inline-flex min-h-11 w-full items-center gap-2.5 rounded-xl bg-accent-soft/60 px-4 text-base font-medium tabular-nums underline underline-offset-4 outline-none transition hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <PhoneIcon className="h-5 w-5 shrink-0 text-accent-deep" />
                  <span className="sr-only">{CONTACT_LABELS.call}: </span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{item.phone.value}</span>
                </a>
              )}
              {item.email && (
                <a
                  href={item.email.href}
                  className="inline-flex min-h-9 items-center gap-2 rounded-md text-sm underline underline-offset-4 outline-none hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <MailIcon className="h-4 w-4 shrink-0 text-accent-deep" />
                  <span className="sr-only">{CONTACT_LABELS.write}: </span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{item.email.value}</span>
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * «Реквизиты»: последняя содержательная секция перед подвалом. Заголовок над карточкой, справа в его строке компактная
 * кнопка «Скопировать реквизиты» (на узком экране переносится ниже). В карточке три колонки по верхнему краю: слева логотип
 * отеля (BrandMark) и юридический адрес с подписью; в центре название юридического лица — заголовок, ниже ИНН, ОГРН/ОГРНИП, КПП;
 * справа название банка — заголовок, ниже расчётный и корреспондентский счета, БИК. Раскладка зависит от места в самой карточке
 * (container query), а не от окна: три колонки, когда они не тесны; иначе логотип с адресом сверху, а центр и банк рядом под ним;
 * на узкой — одна колонка по порядку. Только реально заполненные поля того же источника, что у /guests (lib/legal.ts):
 * нет названия — колонка начинается со строк, нет колонки — её места нет; ничего не придумывается. Числа — табличными цифрами,
 * длинные значения переносятся, всё остаётся обычным выделяемым текстом. Логотип без реквизитов блока не создаёт. Текст копирования —
 * «Название: значение» по тем же полям, прежний.
 */
const REQUISITE_COLUMNS: Record<number, string> = {
  1: "",
  2: "@[32rem]:grid-cols-2",
  3: "@[32rem]:grid-cols-2 @[48rem]:grid-cols-3",
};

function RequisiteColumn({ column }: { column: NonNullable<ContactsView["requisites"]>["entity"] }) {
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

export function ContactsRequisites({ view }: { view: NonNullable<ContactsView["requisites"]> }) {
  const { address, entity, bank } = view;
  const columns = 1 + (entity ? 1 : 0) + (bank ? 1 : 0);
  return (
    <section aria-labelledby="contacts-requisites-heading" className={wrap}>
      <div className="mb-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between md:mb-5">
        <h2 id="contacts-requisites-heading" className={sectionHeading}>
          {CONTACT_LABELS.requisitesHeading}
        </h2>
        <CopyButton kind="text" text={view.copyText} successMessage={COPY_MESSAGES.requisites} label={CONTACT_LABELS.copyRequisites} />
      </div>
      <div className="@container rounded-2xl border border-foreground/10 bg-card p-5 shadow-sm md:p-6">
        <div className={`grid grid-cols-1 items-start gap-x-8 gap-y-6 ${REQUISITE_COLUMNS[columns]}`}>
          <div className={`min-w-0 ${columns === 3 ? "@[32rem]:col-span-2 @[48rem]:col-span-1" : ""}`}>
            <BrandMark />
            {address && (
              <dl className="mt-4">
                <dt className="text-sm text-foreground/60">{address.label}</dt>
                <dd className="mt-0.5 text-[0.95rem] font-medium leading-snug tabular-nums [overflow-wrap:anywhere] md:text-base">{address.value}</dd>
              </dl>
            )}
          </div>
          <RequisiteColumn column={entity} />
          <RequisiteColumn column={bank} />
        </div>
      </div>
    </section>
  );
}
