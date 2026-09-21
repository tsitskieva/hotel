import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";

/**
 * Правила приватности страниц заявок — раздел 9 файла состояния проекта. Они объявлены на
 * сегменте, а не на самой странице, чтобы накрывать и экран «Ссылка устарела»: он
 * отдаётся через notFound(), метаданные страницы при этом не считаются, и заявочный
 * адрес остался бы без защиты ровно в том случае, когда токен неверен.
 *
 * `robots` — страница показывает имя, телефон и даты поездки гостя, и попадание в
 * поисковую выдачу означало бы утечку персональных данных.
 *
 * `referrer` — без него адрес вместе с токеном уходил бы в заголовке Referer на любой
 * внешний сайт, куда гость перейдёт отсюда: карта в подвале, мессенджер, ссылка отеля.
 * Заголовок действует на весь документ, поэтому покрывает и ссылки общего каркаса.
 */
export const metadata: Metadata = {
  title: `Ваша заявка — ${siteConfig.business.name}`,
  referrer: "no-referrer",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false },
  },
};

export default function GuestRequestLayout({ children }: { children: React.ReactNode }) {
  return children;
}
