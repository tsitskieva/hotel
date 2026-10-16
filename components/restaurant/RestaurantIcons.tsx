import type { RestaurantFactIcon } from "@/lib/restaurantPage";

/**
 * Значки страницы «Ресторан»: закрытый набор линейных иконок в одном стиле (сетка 24, линия 1.5, скруглённые концы — как
 * значки /about и услуг). Декоративные: смысл всегда дублирует текст рядом, поэтому aria-hidden. Библиотек иконок нет.
 */
const PATHS: Record<RestaurantFactIcon | "file" | "download" | "arrow" | "external", string[]> = {
  clock: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M12 7.5V12l3 2"],
  cup: ["M5 9h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z", "M16 10h1.5a2 2 0 0 1 0 4H16", "M8 4.5c0 1 .8 1 .8 2M11.5 4.5c0 1 .8 1 .8 2"],
  pin: ["M12 20.5s-6-5-6-10a6 6 0 0 1 12 0c0 5-6 10-6 10z", "M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
  service: ["M4.5 16.5a7.5 7.5 0 0 1 15 0", "M12 9V7M10 7h4", "M3 16.5h18v2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-2z"],
  file: ["M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M14 3v4h4", "M9 12h6", "M9 16h6"],
  download: ["M12 4v11", "M7.5 11l4.5 4.5 4.5-4.5", "M5 20h14"],
  arrow: ["M5 12h14", "M13 6l6 6-6 6"],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
};

export function RestaurantIcon({ name, className = "h-6 w-6" }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
