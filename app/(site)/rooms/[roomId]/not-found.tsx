import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { NotFoundScreen } from "@/components/layout/NotFoundScreen";

// Заголовок вкладки задаёт эта страница: когда страница номера бросает notFound(), Next
// берёт метаданные отсюда, а не из generateMetadata страницы номера
export const metadata: Metadata = {
  title: `${siteConfig.notFound.room.title} — ${siteConfig.business.name}`,
};

/**
 * Номер снят с продажи или такого нет. Для гостя снятая категория не существует
 * (app/(site)/rooms/[roomId]/page.tsx), но адрес мог остаться в закладках и в поиске —
 * гость получает причину и путь в каталог, а не общую страницу. Шапка — из app/(site)/layout.tsx.
 */
export default function RoomNotFound() {
  const texts = siteConfig.notFound.room;
  return (
    <>
      <NotFoundScreen heading={texts.heading} body={texts.body} actions={[{ label: texts.roomsAction, href: "/rooms" }]} />
      <Footer />
    </>
  );
}
