import { GuestIcon } from "@/components/guests/GuestIcons";
import { MailIcon, PhoneIcon } from "@/components/layout/ContactIcons";
import { CONTACT_LABELS } from "@/lib/contactsLabels";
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
