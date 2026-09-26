import { Button } from "@/components/ui/Button";

/**
 * Экран «не найдено» в стиле сайта — общая страница и страница снятого или несуществующего
 * номера. Не тупик: причина одной фразой и куда пойти дальше. Тексты — siteConfig.notFound.
 */
export function NotFoundScreen({
  heading,
  body,
  actions,
}: {
  heading: string;
  body: string;
  /** Первое действие — главное */
  actions: { label: string; href: string }[];
}) {
  return (
    <main className="px-6 md:px-12 pt-16 md:pt-24 pb-20 md:pb-28">
      <div className="max-w-2xl mx-auto">
        <p className="text-sm font-medium tracking-wide text-accent-deep">404</p>
        <h1 className="mt-3 text-3xl md:text-4xl font-semibold leading-tight">{heading}</h1>
        <p className="mt-4 text-base md:text-lg leading-relaxed text-foreground/80">{body}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          {actions.map((action, index) => (
            <Button key={action.href} href={action.href} variant={index === 0 ? "accent" : "outline"}>
              {action.label}
            </Button>
          ))}
        </div>
      </div>
    </main>
  );
}
