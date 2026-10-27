import { siteConfig } from "@/config/site.config";

/**
 * Название отеля так, как оно стоит в шапке (HeaderLogoLink): короткое имя прописными и под ним тип объекта. Текст берётся
 * из `siteConfig.business`, как и в шапке, поэтому при смене отеля меняется там же; ссылки нет — это подпись, а не переход
 * на главную. Размер шапки, не больше.
 */
export function BrandMark({ className = "" }: { className?: string }) {
  const { shortName, type } = siteConfig.business;
  return (
    <p className={`flex min-w-0 flex-col leading-none ${className}`}>
      <span className="text-xl font-bold uppercase tracking-tight [overflow-wrap:anywhere] md:text-2xl">{shortName}</span>
      <span className="mt-1 text-[11px] font-normal tracking-wide opacity-60 [overflow-wrap:anywhere]">{type}</span>
    </p>
  );
}
