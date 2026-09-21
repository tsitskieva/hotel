import { Header } from "@/components/layout/Header";
import { RequestReminder } from "@/components/booking/RequestReminder";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header />
      {children}
      {/* Напоминание о заявке, запомненной в браузере (раздел 9). Нечего напоминать —
          компонент ничего не рисует, и сайт выглядит ровно как раньше. */}
      <RequestReminder />
    </>
  );
}
