import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { HotelContacts } from "@/components/request/HotelContacts";

/**
 * Ответ на любую ссылку заявки, которая не открывается: неверный токен, чужой токен,
 * опечатка в адресе, просроченная ссылка — раздел 9 файла состояния.
 *
 * Экран один и тот же во всех случаях, и код ответа тоже один — 404. Разные ответы
 * («такой заявки нет» против «ссылка устарела») позволяли бы перебором выяснять, какие
 * заявки существуют, а на странице заявки видны имя, телефон и даты поездки гостя.
 *
 * Поэтому здесь нет ни номера заявки, ни дат, ни предложения «проверьте адрес»: всё это
 * рассказывало бы о существовании записи.
 */
export default function GuestRequestNotFound() {
  const { expired } = siteConfig.booking.guestPage;

  return (
    <>
      <main className="px-6 md:px-12 pt-10 md:pt-14 pb-20 md:pb-28">
        <div className="max-w-2xl mx-auto flex flex-col gap-4 md:gap-5">
          <section className="rounded-2xl bg-black/[0.04] border border-black/10 px-5 py-6 md:px-8 md:py-8">
            <h1 className="text-2xl md:text-3xl font-semibold leading-tight">{expired.heading}</h1>
            <p className="mt-3 text-base md:text-lg leading-relaxed">{expired.body}</p>
          </section>

          <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6">
            <h2 className="font-sans! text-sm font-medium opacity-65 mb-3">Отель</h2>
            <HotelContacts />
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
