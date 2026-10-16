import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { DepartmentContactsSection } from "@/components/admin/contacts/DepartmentContactsSection";
import { HotelContactsEditor } from "@/components/admin/contacts/HotelContactsEditor";
import { SocialLinksEditor } from "@/components/admin/contacts/SocialLinksEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { getHotelContactsForAdmin } from "@/lib/hotelContacts";
import { getDepartmentContactsSnapshot } from "@/lib/hotelDepartmentContacts";
import { getHotelSocialLinksSnapshot } from "@/lib/hotelSocialLinks";
import { getYandexTilesApiKey } from "@/lib/mapTiles";
import { parseGuestPhone } from "@/lib/phone";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Контакты и расположение" };

export default async function AdminContactsPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const { contacts, updatedAt } = getHotelContactsForAdmin();
  const departments = getDepartmentContactsSnapshot();
  const socialLinks = getHotelSocialLinksSnapshot();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-semibold">Контакты и расположение</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Телефон, почта, мессенджеры, адрес и точка отеля на карте. Они показываются по всему сайту — в шапке,
          подвале, блоке «Расположение», на странице «Контакты», на странице заявки — и в письмах гостям. После
          сохранения новые данные сразу видны на сайте. Ниже — социальные сети отеля и дополнительные контакты отделов и служб.
        </p>
      </div>

      <HotelContactsEditor
        initial={{
          updatedAt,
          phone: contacts.phone,
          email: contacts.email,
          telegram: contacts.telegram ?? "",
          // В базе номер в E.164 («+79000000000») — владельцу показываем привычный вид
          whatsapp: contacts.whatsapp ? (parseGuestPhone(contacts.whatsapp)?.display ?? contacts.whatsapp) : "",
          // Район из админки убран: значение остаётся в базе и на сайте, форма его не показывает и не пишет
          address: { postalCode: contacts.address.postalCode, city: contacts.address.city, street: contacts.address.street },
          coordinates: contacts.coordinates,
          yandexPlaceUrl: contacts.yandexPlaceUrl ?? "",
        }}
        tilesApiKey={getYandexTilesApiKey()}
        markerLabel={siteConfig.business.shortName}
        phoneExample={siteConfig.business.guestPhone.example}
      />

      <SocialLinksEditor initial={socialLinks} />

      <DepartmentContactsSection initial={departments} phoneExample={siteConfig.business.guestPhone.example} />
    </div>
  );
}
