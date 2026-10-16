import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { MenuManager } from "@/components/admin/restaurant/MenuManager";
import { HoursEditor } from "@/components/admin/restaurant/HoursEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { getRestaurantAdminState, isRestaurantAvailable } from "@/lib/restaurant";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ресторан" };

export default async function AdminRestaurantPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }
  // Студия выключила раздел «Ресторан» — страницы на сайте нет, править нечего
  if (!isRestaurantAvailable()) redirect("/admin");

  const state = getRestaurantAdminState();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-semibold">Ресторан</h1>
        <p className="mt-1 max-w-3xl text-sm opacity-60">
          Здесь можно заменить PDF-меню и изменить часы работы ресторана{state.breakfastEnabled ? " и завтрака" : ""}. Остальной контент страницы настраивает студия.
        </p>
      </div>

      {state.ctaHidden && (
        <p role="note" className="max-w-3xl rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Кнопка «Забронировать стол» на сайте скрыта: у отеля нет подходящего канала связи. Укажите телефон или мессенджер в разделе{" "}
          <Link href="/admin/contacts" className="underline">
            «Контакты и расположение»
          </Link>
          .
        </p>
      )}

      <MenuManager initial={state.menu} />
      <HoursEditor initial={state.hours} breakfastEnabled={state.breakfastEnabled} />
    </div>
  );
}
