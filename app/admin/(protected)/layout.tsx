import { AdminNav } from "@/components/admin/AdminNav";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { listServices } from "@/lib/db/services";
import { getRooms } from "@/lib/rooms";

export default function ProtectedAdminLayout({ children }: { children: React.ReactNode }) {
  return (
    // В админке каталог полный, включая снятые с продажи номера и услуги: иначе в старых бронях
    // вместо названий остались бы идентификаторы.
    <CatalogProvider rooms={getRooms()} services={listServices()}>
      <div className="min-h-screen md:flex">
        <AdminNav />
        {/* min-w-0: без него flex-элемент растягивается до ширины широкой таблицы броней,
            и её собственный overflow-x-auto не срабатывает — прокручивается вся страница. */}
        <main className="flex-1 min-w-0 px-6 md:px-12 py-10 md:py-16 max-w-6xl mx-auto w-full">
          {children}
        </main>
      </div>
    </CatalogProvider>
  );
}
