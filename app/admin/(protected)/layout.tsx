import { AdminNav } from "@/components/admin/AdminNav";
import { AdminLiveProvider } from "@/components/admin/live/AdminLiveProvider";
import { AdminMain } from "@/components/admin/live/AdminMain";
import { AdminTabTitle } from "@/components/admin/live/AdminTabTitle";
import { NewBookingToast } from "@/components/admin/live/NewBookingToast";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { latestPendingId } from "@/lib/db/bookings";
import { listServices } from "@/lib/db/services";
import { getRooms } from "@/lib/rooms";

// Шаблон заголовка вкладки — в app/admin/layout.tsx, не здесь: title.template из layout не
// действует на page.tsx того же сегмента, а дашборд (protected)/page.tsx лежит в этой же
// папке (задача 7 — см. комментарий в app/admin/layout.tsx).

export default function ProtectedAdminLayout({ children }: { children: React.ReactNode }) {
  return (
    // В админке каталог полный, включая снятые с продажи номера и услуги: иначе в старых бронях
    // вместо названий остались бы идентификаторы.
    <CatalogProvider rooms={getRooms()} services={listServices()}>
      {/* Отправная точка «уже показанного» для задачи 7 — из данных, с которыми отрисовался
          этот layout, а не из первого опроса (PANORAMA-FEEDBACK-PLAN.md, задача 7). */}
      <AdminLiveProvider initialNewestPendingId={latestPendingId()}>
        <AdminTabTitle />
        <div className="min-h-screen md:flex">
          <AdminNav />
          <AdminMain>{children}</AdminMain>
        </div>
        <NewBookingToast />
      </AdminLiveProvider>
    </CatalogProvider>
  );
}
