import Image from "next/image";
import type { NearbyPlace } from "@/types";

export function NearbyPlaceCard({ place }: { place: NearbyPlace }) {
  return (
    <div
      className="group flex flex-col lg:flex-row lg:h-72 h-full w-full rounded-2xl border
        border-accent/25 overflow-hidden bg-surface-warm hover:border-accent/45
        transition-colors"
    >
      <div className="relative h-48 lg:h-full lg:w-[40%] shrink-0 overflow-hidden">
        <Image
          src={place.image}
          alt={place.alt}
          fill
          unoptimized
          className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
        />
      </div>

      <div className="flex-1 min-w-0 p-7 flex flex-col lg:h-full">
        <div className="flex-1 flex flex-col justify-center">
          <p className="uppercase tracking-wide text-xs text-accent/90 mb-2">
            {place.category} · {place.travelTime}
          </p>
          <h3 className="text-xl font-semibold mb-2">{place.title}</h3>
          <p className="text-sm text-background/80">{place.description}</p>
        </div>
        {/* Ссылки нет — карточка обходится без неё: название и время в пути несут всё нужное.
            Подставлять сюда общий пин отеля нельзя — «Подробнее о кофейне» открывало карточку
            самого отеля. */}
        {place.href && (
          <a
            href={place.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Подробнее о месте «${place.title}» (откроется в новой вкладке)`}
            className="mt-4 shrink-0 inline-flex items-center gap-1.5 text-sm text-accent hover:text-accent/70 transition w-fit"
          >
            Подробнее
            <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
              →
            </span>
          </a>
        )}
      </div>
    </div>
  );
}
