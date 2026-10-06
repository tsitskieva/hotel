"use client";

import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import {
  BedIcon,
  CapacityIcon,
  CheckInIcon,
  CheckOutIcon,
  ExtraBedIcon,
} from "@/components/rooms/RoomIcons";
import type { ResolvedRoom } from "@/types";

/* Без scroll-reveal анимации намеренно: это компактная информационная полоска, а не "геройский"
   момент — незачем рисковать гонкой между whileInView и быстрым скроллом/автоматизацией. */
export function RoomConditions({ room }: { room: ResolvedRoom }) {
  const { stayPolicy } = siteConfig;
  // Спальные места — характеристика первого уровня, если владелец её выбрал; нет — строки нет
  const beds = room.cardSpecs.find((spec) => spec.key === "beds");
  const items = [
    { icon: CheckInIcon, label: "Заезд", value: stayPolicy.checkIn },
    { icon: CheckOutIcon, label: "Выезд", value: stayPolicy.checkOut },
    { icon: CapacityIcon, label: "Гости", value: `до ${room.capacity}` },
    ...(beds ? [{ icon: BedIcon, label: beds.label, value: beds.value }] : []),
    { icon: ExtraBedIcon, label: "Доп. место", value: stayPolicy.extraBed },
  ];

  return (
    <section className="mb-16 md:mb-24 rounded-2xl bg-card border border-black/8 px-6 py-6 md:px-10 md:py-7">
      <div className="flex flex-wrap gap-x-10 gap-y-5 justify-between">
        {items.map((item) => (
          <div key={item.label} className="flex items-center gap-2.5">
            <item.icon className="w-5 h-5 text-accent shrink-0" />
            <span>
              <span className="block text-xs opacity-60">{item.label}</span>
              <span className="block text-sm font-medium">{item.value}</span>
            </span>
          </div>
        ))}
      </div>

      <div className="mt-6 pt-5 border-t border-black/8">
        <Link
          href="/#contacts"
          className="text-sm text-accent font-medium hover:brightness-110 transition"
        >
          Есть вопросы? Связаться с отелем →
        </Link>
      </div>
    </section>
  );
}
