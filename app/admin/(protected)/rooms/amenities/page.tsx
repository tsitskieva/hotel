import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AmenityCatalog } from "@/components/admin/rooms/AmenityCatalog";
import { requireSession } from "@/lib/auth/requireSession";
import { listAmenityCatalog } from "@/lib/db/amenities";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Удобства номеров" };

export default async function AdminAmenitiesPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/rooms" className="text-sm underline underline-offset-2 hover:no-underline">
          ← Номера и цены
        </Link>
        <h1 className="mt-2 text-3xl font-semibold">Удобства номеров</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Общий список удобств отеля. Каждое заводится здесь один раз, а в категориях номеров его
          только выбирают. Название и группа общие: если их изменить, изменение сразу увидят все
          категории, где удобство выбрано, и их страницы на сайте. Порядок в группе тоже общий.
          Удалить можно только удобство, которое не выбрано ни в одной категории.
        </p>
      </div>

      <AmenityCatalog amenities={listAmenityCatalog()} />
    </div>
  );
}
